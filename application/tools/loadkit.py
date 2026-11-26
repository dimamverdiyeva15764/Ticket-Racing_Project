"""Load-generation toolkit used by the experiments (tools/experiments/run.py).

* users and tokens: registers buyers once and caches tokens (< 25 min old) in /evidence/.cache
* Recorder: one row per request (start time, operation, HTTP status, latency) -> CSV + summary
* open_loop(): sends requests at a FIXED rate regardless of how slow the system is, so latency
  under load is measured honestly (no "coordinated omission").
"""
from __future__ import annotations

import asyncio
import csv
import json
import math
import os
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import httpx

BASE_URL = os.environ.get("TICKETRACE_URL", "http://nginx")
PASSWORD = "load-test-password"
CACHE = Path("/evidence/.cache")


def client(timeout: float = 15) -> httpx.AsyncClient:
    return httpx.AsyncClient(base_url=BASE_URL, timeout=timeout,
                             limits=httpx.Limits(max_connections=1200, max_keepalive_connections=400))


async def ensure_users(c: httpx.AsyncClient, prefix: str, n: int, role: str = "buyer") -> list[tuple[str, str]]:
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"tokens_{prefix}_{n}.json"
    if path.exists() and time.time() - path.stat().st_mtime < 25 * 60:
        return [tuple(x) for x in json.loads(path.read_text())]
    sem = asyncio.Semaphore(32)

    async def one(i: int):
        name = f"{prefix}_{i:05d}"
        async with sem:
            r = await c.post("/auth/register", json={"username": name, "password": PASSWORD, "role": role})
            assert r.status_code in (201, 409), r.text
            r = await c.post("/auth/login", json={"username": name, "password": PASSWORD})
            assert r.status_code == 200, r.text
            return name, r.json()["access_token"]
    users = await asyncio.gather(*(one(i) for i in range(n)))
    path.write_text(json.dumps(users))
    return users


async def publish_events(c, org_token: str, n_events: int, sections: int, seats: int, tag: str) -> list[tuple[str, list[str]]]:
    names = [f"S{i:02d}" for i in range(sections)]
    out = []
    for e in range(n_events):
        r = await c.post("/events", headers={"Authorization": f"Bearer {org_token}"}, json={
            "name": f"{tag} #{e}", "venue": "Load Hall", "starts_at": "2027-03-01T19:00:00Z",
            "sale_opens_at": "2026-11-01T00:00:00Z",
            "sections": [{"section": s, "seat_count": seats, "price_cents": 1000} for s in names]})
        assert r.status_code == 201, r.text
        out.append((r.json()["event_id"], names))
    return out


async def hold(c, token: str, event_id: str, section: str, seat_no: int | None = None) -> httpx.Response:
    body = {"event_id": event_id, "section": section}
    body.update({"seat_no": seat_no} if seat_no else {"best_available": True})
    return await c.post("/orders", json=body,
                        headers={"Authorization": f"Bearer {token}", "Idempotency-Key": str(uuid.uuid4())})


async def with_retries(send, *, attempts: int = 3, base_delay: float = 0.2, sleep=asyncio.sleep):
    """Client retry policy (FT-3): at most `attempts` tries, exponential backoff with jitter.
    `send()` must reuse the SAME Idempotency-Key on every try, so a retry can never create a second
    order. Retried: timeouts / connection errors, 503 (database unavailable) and 202 with no order
    (outcome unknown). Everything else is a final answer."""
    import random
    last = None
    for attempt in range(1, attempts + 1):
        try:
            r = await send()
            retry = r.status_code == 503 or (r.status_code == 202 and r.json().get("order_id") is None)
            if not retry:
                return r
            last = r
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last = exc
        if attempt < attempts:
            await sleep(base_delay * 2 ** (attempt - 1) * random.uniform(0.5, 1.5))
    if isinstance(last, Exception):
        raise last
    return last


def classify(op: str, status: int) -> str:
    """ok / business (a valid 'no', e.g. seat taken) / pending (202) / error (timeout, 5xx, other)."""
    if status in (200, 201):
        return "ok"
    if status == 409:
        return "business"
    if status == 202:
        return "pending"
    return "error"


@dataclass
class Recorder:
    t0: float = field(default_factory=time.perf_counter)
    rows: list = field(default_factory=list)

    async def timed(self, op: str, coro):
        start = time.perf_counter()
        status, detail = 0, ""
        try:
            r = await coro
            status = r.status_code
            if status >= 400 and status != 409:
                detail = r.text[:120]
            return r
        except Exception as exc:                   # timeout / connection error = technical error
            detail = type(exc).__name__
            return None
        finally:
            end = time.perf_counter()
            self.rows.append((round(start - self.t0, 4), op, status, round((end - start) * 1000, 2),
                              classify(op, status), detail))

    def write_csv(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["t_s", "op", "status", "latency_ms", "outcome", "detail"])
            w.writerows(self.rows)

    def summary(self, op: str | None = None, t_from: float = 0, t_to: float = math.inf) -> dict:
        rows = [r for r in self.rows if (op is None or r[1] == op) and t_from <= r[0] < t_to]
        lat = sorted(r[3] for r in rows)
        counts: dict[str, int] = {}
        for r in rows:
            counts[r[4]] = counts.get(r[4], 0) + 1
        n = len(rows)

        def pct(p):
            return lat[min(len(lat) - 1, max(0, math.ceil(p / 100 * len(lat)) - 1))] if lat else None
        return {"requests": n, "outcomes": counts,
                "error_rate": round(counts.get("error", 0) / n, 5) if n else None,
                "success_rate": round((n - counts.get("error", 0)) / n, 5) if n else None,
                "latency_ms": {"p50": pct(50), "p95": pct(95), "p99": pct(99), "max": lat[-1] if lat else None}}

    def timeline(self, op: str | None = None) -> list[dict]:
        buckets: dict[int, list] = {}
        for r in self.rows:
            if op is None or r[1] == op:
                buckets.setdefault(int(r[0]), []).append(r)
        out = []
        for sec in range(0, (max(buckets) + 1) if buckets else 0):
            rows = buckets.get(sec, [])
            lat = sorted(x[3] for x in rows)
            out.append({"t": sec, "requests": len(rows),
                        "ok": sum(x[4] in ("ok", "business") for x in rows),
                        "pending": sum(x[4] == "pending" for x in rows),
                        "errors": sum(x[4] == "error" for x in rows),
                        "p95_ms": lat[min(len(lat) - 1, math.ceil(0.95 * len(lat)) - 1)] if lat else None})
        return out


async def open_loop(rate: float, duration: float, make) -> None:
    """Start make(i) at a fixed rate for `duration` seconds and wait for all of them."""
    loop = asyncio.get_running_loop()
    start = loop.time()
    tasks = []
    total = int(rate * duration)
    for i in range(total):
        delay = start + i / rate - loop.time()
        if delay > 0:
            await asyncio.sleep(delay)
        tasks.append(asyncio.create_task(make(i)))
    await asyncio.gather(*tasks, return_exceptions=True)

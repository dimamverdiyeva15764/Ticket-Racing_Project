"""Event catalogue: publish events (FR-02) and browse availability (FR-03)."""
from __future__ import annotations

import logging
import re
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, field_validator

from trcommon.auth import User, require
from trcommon.db import Database
from trcommon.http import ApiError

log = logging.getLogger(__name__)
SECTION_RE = re.compile(r"^[A-Za-z0-9_-]{1,16}$")


class SectionIn(BaseModel):
    section: str
    seat_count: int = Field(ge=1, le=50)          # <= 50 seats -> one small range per section (SCL-2)
    price_cents: int = Field(ge=0)

    @field_validator("section")
    @classmethod
    def valid_section(cls, v: str) -> str:
        if not SECTION_RE.match(v):
            raise ValueError("section must match ^[A-Za-z0-9_-]{1,16}$")
        return v


class EventIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    venue: str | None = Field(default=None, max_length=200)
    starts_at: datetime
    sale_opens_at: datetime
    sections: list[SectionIn] = Field(min_length=1, max_length=20)

    @field_validator("sections")
    @classmethod
    def unique_sections(cls, v: list[SectionIn]) -> list[SectionIn]:
        if len({s.section for s in v}) != len(v):
            raise ValueError("section names must be unique")
        return v


def build_router(db: Database) -> APIRouter:
    router = APIRouter()

    @router.post("/events", status_code=201)
    async def publish_event(event: EventIn, user: User = Depends(require("organizer"))):
        event_id = uuid.uuid4()

        async def txn(conn):
            # Event, sections and every seat row are written in ONE transaction: all or nothing.
            await conn.execute(
                "INSERT INTO events (event_id, name, venue, starts_at, sale_opens_at, created_by) VALUES (%s, %s, %s, %s, %s, %s)",
                (event_id, event.name, event.venue, event.starts_at, event.sale_opens_at, user.username),
            )
            for s in event.sections:
                await conn.execute(
                    "INSERT INTO sections (event_id, section, price_cents, seat_count) VALUES (%s, %s, %s, %s)",
                    (event_id, s.section, s.price_cents, s.seat_count),
                )
                await conn.execute(
                    "INSERT INTO seats (event_id, section, seat_no) SELECT %s, %s, generate_series(1, %s)",
                    (event_id, s.section, s.seat_count),
                )

        await db.run_txn(txn, op="publish_event")
        split = await split_ranges(db, event_id, [s.section for s in event.sections])
        log.info("event published", extra={"event_id": str(event_id), "sections": len(event.sections), "ranges_split": split})
        return {"event_id": str(event_id), "ranges_split": split}

    @router.get("/events")
    async def list_events():
        async def q(conn):
            cur = await conn.execute(
                "SELECT e.event_id, e.name, e.venue, e.starts_at, e.sale_opens_at, s.section, s.seat_count, s.price_cents "
                "FROM events e JOIN sections s ON s.event_id = e.event_id "
                "ORDER BY e.starts_at, e.event_id, s.section LIMIT 2000")
            return await cur.fetchall()
        events: dict = {}
        for eid, name, venue, starts, opens, section, count, price in await db.run_txn(q, op="list_events"):
            e = events.setdefault(eid, {"event_id": str(eid), "name": name, "venue": venue,
                                        "starts_at": starts.isoformat(), "sale_opens_at": opens.isoformat(), "sections": []})
            e["sections"].append({"section": section, "seat_count": count, "price_cents": price})
        return list(events.values())

    @router.get("/events/{event_id}/seats")
    async def seat_map(event_id: uuid.UUID, section: str = Query(...)):
        async def q(conn):
            cur = await conn.execute(
                # PAYING is shown as HELD; a HELD seat whose hold expired is shown as AVAILABLE –
                # it really is free: the next hold statement treats it as available (AD-07).
                "SELECT seat_no, CASE WHEN status = 'PAYING' THEN 'HELD' "
                "                     WHEN status = 'HELD' AND hold_expires < now() THEN 'AVAILABLE' "
                "                     ELSE status END "
                "FROM seats WHERE event_id = %s AND section = %s ORDER BY seat_no",
                (event_id, section))
            return await cur.fetchall()
        rows = await db.run_txn(q, op="seat_map")
        if not rows:
            raise ApiError(404, "NOT_FOUND", "unknown event or section")
        return {"event_id": str(event_id), "section": section,
                "seats": [{"seat_no": n, "status": st} for n, st in rows]}

    return router


async def split_ranges(db: Database, event_id: uuid.UUID, sections: list[str]) -> int:
    """Give every (event, section) its own range – and therefore its own Raft group and leaseholder –
    so that contention on one section never slows another (MC-3, SCL-2, AD-08).
    SPLIT AT takes literal values; the inputs are a UUID object and sections validated by SECTION_RE."""
    done = 0
    for section in sections:
        if not SECTION_RE.match(section):
            continue
        async def q(conn, section=section):
            await conn.execute(f"ALTER TABLE seats SPLIT AT VALUES ('{uuid.UUID(str(event_id))}'::UUID, '{section}')")
        try:
            await db.run_txn(q, op="split_range")
            done += 1
        except Exception as exc:                       # a missing split never breaks correctness
            log.warning("range split failed", extra={"event_id": str(event_id), "section": section, "error": str(exc)})
    return done

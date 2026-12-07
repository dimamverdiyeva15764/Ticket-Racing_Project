"""Client for the external payment provider (here: payment_provider_mock), with a circuit breaker.

Only payment-service talks to the provider. The provider is idempotent by payment key (= order_id):
repeating an authorisation returns the first result, and a void is final (a later authorisation of a
voided key is DECLINED). That is what makes resending after a timeout safe (docs/design/SAGA.md §9).

Outcomes of authorise():
  "AUTHORISED" / "DECLINED"  – a definite answer from the provider
  None                       – unknown (timeout, connection error, 5xx, bad answer, circuit open); the
                               caller reports PaymentUnknown so the Saga retries later with the same key.
After a failed authorisation call we ask the provider for the key's status (it may have charged before
the answer was lost). That lookup does not count for the circuit breaker: one outcome per attempt.
"""
from __future__ import annotations

import logging
import os
import time
import uuid

import httpx

from trcommon.metrics import CIRCUIT_STATE, PAYMENTS

log = logging.getLogger(__name__)


class CircuitBreaker:
    """Opens after `threshold` consecutive failures; while open, calls fail fast for `cooldown_s`.
    After the cooldown exactly ONE trial call is let through (half-open); its outcome closes or re-opens
    the circuit. The service is a single asyncio event loop, so no lock is needed."""

    def __init__(self, threshold: int = 5, cooldown_s: float = 10.0):
        self.threshold = threshold
        self.cooldown_s = cooldown_s
        self.failures = 0
        self.opened_at: float | None = None
        self.trial_in_flight = False

    def allow(self) -> bool:
        if self.opened_at is None:
            return True
        if time.monotonic() - self.opened_at >= self.cooldown_s and not self.trial_in_flight:
            self.trial_in_flight = True          # half-open: this caller is the single trial
            return True
        return False

    def success(self) -> None:
        if self.opened_at is not None:
            log.info("payment provider circuit closed")
        self.failures = 0
        self.opened_at = None
        self.trial_in_flight = False
        CIRCUIT_STATE.set(0)

    def failure(self) -> None:
        self.failures += 1
        self.trial_in_flight = False
        if self.failures >= self.threshold:
            if self.opened_at is None:
                log.warning("payment provider circuit opened", extra={"failures": self.failures})
            self.opened_at = time.monotonic()
            CIRCUIT_STATE.set(1)


class ProviderUnavailable(Exception):
    pass


class PaymentProvider:
    def __init__(self, base_url: str | None = None, timeout_s: float | None = None):
        self.base_url = base_url or os.environ.get("PAYMENT_PROVIDER_URL", "http://payment-provider-mock:9000")
        self.timeout_s = timeout_s or float(os.environ.get("PAYMENT_PROVIDER_TIMEOUT_S", "3"))
        self.breaker = CircuitBreaker(int(os.environ.get("PAYMENT_CIRCUIT_THRESHOLD", "5")),
                                      float(os.environ.get("PAYMENT_CIRCUIT_COOLDOWN_S", "10")))
        self._client = self._new_client()

    def _new_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.base_url, timeout=self.timeout_s,
                                 limits=httpx.Limits(max_connections=64, max_keepalive_connections=16))

    async def open(self) -> None:
        if self._client.is_closed:
            self._client = self._new_client()

    async def close(self) -> None:
        await self._client.aclose()

    async def _request(self, method: str, path: str, json: dict | None = None, *, count: bool = True) -> dict:
        """One provider request. Any transport error, 4xx/5xx or non-JSON answer is ProviderUnavailable.
        count=False: the call does not affect the circuit breaker (status lookups)."""
        try:
            r = await self._client.request(method, path, json=json)
            r.raise_for_status()
            data = r.json()
            if not isinstance(data, dict):
                raise ValueError("answer is not a JSON object")
        except (httpx.HTTPError, ValueError) as exc:
            if count:
                self.breaker.failure()
            reason = f"HTTP {exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else type(exc).__name__
            raise ProviderUnavailable(reason) from exc
        if count:
            self.breaker.success()
        return data

    async def authorise(self, payment_key: str, amount_cents: int, payment_method: str | None) -> tuple[str | None, str | None]:
        """Returns (status, error). status is AUTHORISED, DECLINED or None (unknown)."""
        key = str(uuid.UUID(payment_key))                 # keys are order ids; never build URLs from free text
        if not self.breaker.allow():
            PAYMENTS.labels("authorise", "circuit_open").inc()
            return None, "CIRCUIT_OPEN"
        try:
            status = (await self._request("POST", "/payments/authorize", {
                "payment_key": key, "amount_cents": amount_cents, "payment_method": payment_method})).get("status")
        except ProviderUnavailable as exc:
            # The provider may have processed the call before failing to answer: ask for the key's status.
            status, err = await self._status(key), str(exc)
            if status not in ("AUTHORISED", "DECLINED", "VOIDED"):
                PAYMENTS.labels("authorise", "unknown").inc()
                return None, err
        if status == "VOIDED":
            status = "DECLINED"
        if status not in ("AUTHORISED", "DECLINED"):
            PAYMENTS.labels("authorise", "unknown").inc()
            return None, f"unexpected status {status}"
        PAYMENTS.labels("authorise", status.lower()).inc()
        return status, None

    async def void(self, payment_key: str) -> tuple[bool, str | None]:
        """Compensation: always attempted, even while the circuit is open (it must not be skipped)."""
        key = str(uuid.UUID(payment_key))
        try:
            res = await self._request("POST", f"/payments/{key}/void")
        except ProviderUnavailable as exc:
            PAYMENTS.labels("void", "failed").inc()
            return False, str(exc)
        ok = res.get("status") == "VOIDED"
        PAYMENTS.labels("void", "voided" if ok else "failed").inc()
        return ok, None if ok else f"unexpected status {res.get('status')}"

    async def _status(self, key: str) -> str | None:
        try:
            return (await self._request("GET", f"/payments/{key}", count=False)).get("status")
        except ProviderUnavailable:
            return None

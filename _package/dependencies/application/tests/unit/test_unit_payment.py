"""Unit tests of the payment-service building blocks (FR-05): circuit breaker and provider outcome mapping."""
import uuid

import httpx
import pytest

from payment_service.provider import CircuitBreaker, PaymentProvider

KEY = str(uuid.uuid4())


def test_circuit_opens_after_threshold_and_half_opens_with_one_trial(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr("payment_service.provider.time.monotonic", lambda: now[0])
    cb = CircuitBreaker(threshold=3, cooldown_s=10)
    for _ in range(2):
        cb.failure()
    assert cb.allow()                     # still closed below the threshold
    cb.failure()
    assert not cb.allow()                 # open: fail fast
    now[0] += 10
    assert cb.allow()                     # half-open: exactly one trial call ...
    assert not cb.allow()                 # ... concurrent callers still fail fast
    cb.failure()                          # trial failed: open again for a full cooldown
    assert not cb.allow()
    now[0] += 10
    assert cb.allow()
    cb.success()
    assert cb.allow() and cb.failures == 0


def provider_with(handler) -> PaymentProvider:
    p = PaymentProvider(base_url="http://provider", timeout_s=1)
    p._client = httpx.AsyncClient(base_url="http://provider", transport=httpx.MockTransport(handler))
    return p


@pytest.mark.parametrize("answer,expected", [("AUTHORISED", "AUTHORISED"), ("DECLINED", "DECLINED"),
                                             ("VOIDED", "DECLINED")])
async def test_definite_provider_answers(answer, expected):
    p = provider_with(lambda req: httpx.Response(200, json={"status": answer}))
    assert await p.authorise(KEY, 100, "pm_card_visa") == (expected, None)


async def test_failure_then_status_lookup_recovers_the_real_outcome():
    """The provider charged but the answer was lost (503): the status query returns the truth."""
    def handler(req):
        if req.method == "POST":
            return httpx.Response(503)
        return httpx.Response(200, json={"status": "AUTHORISED"})
    p = provider_with(handler)
    assert await p.authorise(KEY, 100, None) == ("AUTHORISED", None)
    assert p.breaker.failures == 1       # the successful status lookup does not reset the breaker


async def test_unknown_outcome_when_provider_unreachable():
    def handler(req):
        raise httpx.ConnectError("down")
    p = provider_with(handler)
    status, error = await p.authorise(KEY, 100, None)
    assert status is None and error == "ConnectError"
    assert p.breaker.failures == 1       # one attempt = one failure (the status lookup is not counted)


@pytest.mark.parametrize("response", [httpx.Response(400, json={"detail": "bad"}), httpx.Response(200, text="not json")])
async def test_client_errors_and_bad_answers_are_unknown_not_crashes(response):
    p = provider_with(lambda req: response if req.method == "POST" else httpx.Response(200, json={"status": "NOT_FOUND"}))
    status, error = await p.authorise(KEY, 100, None)
    assert status is None and error


async def test_open_circuit_fails_fast_without_calling_the_provider():
    calls = []
    p = provider_with(lambda req: calls.append(req) or httpx.Response(200, json={"status": "AUTHORISED"}))
    for _ in range(p.breaker.threshold):
        p.breaker.failure()
    assert await p.authorise(KEY, 100, None) == (None, "CIRCUIT_OPEN")
    assert calls == []


async def test_void_is_attempted_even_when_the_circuit_is_open():
    p = provider_with(lambda req: httpx.Response(200, json={"status": "VOIDED"}))
    for _ in range(p.breaker.threshold):
        p.breaker.failure()
    assert await p.void(KEY) == (True, None)

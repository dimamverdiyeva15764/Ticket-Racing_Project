"""FastAPI helpers shared by all services: error format (contracts/ERRORS.md), request IDs,
HTTP metrics and the /metrics endpoint."""
from __future__ import annotations

import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from prometheus_client import make_asgi_app

from .db import DatabaseUnavailable, OutcomeUnknown
from .log import request_id_var
from .metrics import HTTP_REQUESTS, HTTP_SECONDS

log = logging.getLogger(__name__)


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def error_body(code: str, message: str) -> dict:
    return {"error": code, "message": message, "request_id": request_id_var.get()}


def install(app: FastAPI) -> None:
    @app.middleware("http")
    async def request_context(request: Request, call_next):
        rid = request.headers.get("x-request-id") or str(uuid.uuid4())
        token = request_id_var.set(rid)
        started = time.perf_counter()
        status = 500
        try:
            response = await call_next(request)
            status = response.status_code
            response.headers["X-Request-ID"] = rid
            return response
        finally:
            route = request.scope.get("route")
            path = getattr(route, "path", "unmatched")
            if path not in ("/metrics", "/health"):
                HTTP_REQUESTS.labels(request.method, path, str(status)).inc()
                HTTP_SECONDS.labels(request.method, path).observe(time.perf_counter() - started)
            request_id_var.reset(token)

    @app.exception_handler(ApiError)
    async def api_error(_: Request, exc: ApiError):
        return JSONResponse(status_code=exc.status, content=error_body(exc.code, exc.message))

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        details = "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())
        return JSONResponse(status_code=422, content=error_body("VALIDATION_ERROR", details))

    @app.exception_handler(DatabaseUnavailable)
    async def db_unavailable(_: Request, exc: DatabaseUnavailable):
        log.warning("database unavailable", extra={"error": str(exc)})
        return JSONResponse(status_code=503, content=error_body("SALES_PAUSED", "database unavailable – nothing was changed, try again"))

    @app.exception_handler(OutcomeUnknown)
    async def outcome_unknown(_: Request, exc: OutcomeUnknown):
        return JSONResponse(status_code=503, content=error_body("SALES_PAUSED", "outcome unknown – retry with the same Idempotency-Key"))

    @app.exception_handler(Exception)
    async def unexpected(_: Request, exc: Exception):
        log.exception("unhandled error")
        return JSONResponse(status_code=500, content=error_body("INTERNAL_ERROR", "unexpected error"))

    app.mount("/metrics", make_asgi_app())

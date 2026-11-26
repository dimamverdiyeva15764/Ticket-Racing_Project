"""inventory-service entry point (uvicorn inventory_service.main:app)."""
from contextlib import asynccontextmanager

from fastapi import FastAPI

from trcommon import http
from trcommon.runtime import Runtime

from . import catalog, seats, sweeper

rt = Runtime()


@asynccontextmanager
async def lifespan(_: FastAPI):
    await rt.start(
        consumers=[("inventory.commands", seats.handle_command)],
        loops=[("hold-sweeper", lambda: sweeper.run_sweeper(rt.db, rt.relay, rt.settings.sweep_interval_s))],
    )
    yield
    await rt.stop()


app = FastAPI(title="inventory-service", version="0.2.0", lifespan=lifespan)
http.install(app)
app.include_router(rt.health_router())
app.include_router(catalog.build_router(rt.db))

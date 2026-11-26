"""Registration and login (FR-01, SAF-4, SEC-1)."""
from __future__ import annotations

from typing import Literal

import anyio
import bcrypt
from fastapi import APIRouter
from psycopg import errors as pgerr
from pydantic import BaseModel, Field

from trcommon.auth import create_token
from trcommon.config import settings
from trcommon.db import Database
from trcommon.http import ApiError


class Credentials(BaseModel):
    username: str = Field(pattern=r"^[a-z0-9_]{3,32}$")
    password: str = Field(min_length=8, max_length=128)


class Registration(Credentials):
    role: Literal["buyer", "organizer"]


def build_router(db: Database) -> APIRouter:
    router = APIRouter(prefix="/auth")

    @router.post("/register", status_code=201)
    async def register(req: Registration):
        # bcrypt is slow on purpose (cost 12 ≈ 0.2 s); run it in a thread so the event loop stays free.
        pw_hash = await anyio.to_thread.run_sync(
            lambda: bcrypt.hashpw(req.password.encode(), bcrypt.gensalt(settings().bcrypt_cost)).decode())

        async def txn(conn):
            await conn.execute("INSERT INTO users (username, password_hash, role) VALUES (%s, %s, %s)",
                               (req.username, pw_hash, req.role))
        try:
            # The PRIMARY KEY on username is what makes concurrent registrations of one name safe:
            # exactly one INSERT can commit, the others fail with a unique violation (SAF-4).
            await db.run_txn(txn, op="register")
        except pgerr.UniqueViolation as exc:
            raise ApiError(409, "USERNAME_TAKEN", "username already exists") from exc
        return {"username": req.username, "role": req.role}

    @router.post("/login")
    async def login(req: Credentials):
        async def q(conn):
            cur = await conn.execute("SELECT password_hash, role FROM users WHERE username = %s", (req.username,))
            return await cur.fetchone()
        row = await db.run_txn(q, op="login")
        ok = row is not None and await anyio.to_thread.run_sync(
            lambda: bcrypt.checkpw(req.password.encode(), row[0].encode()))
        if not ok:
            raise ApiError(401, "INVALID_CREDENTIALS", "wrong username or password")
        token, ttl = create_token(req.username, row[1])
        return {"access_token": token, "token_type": "bearer", "expires_in": ttl}

    return router

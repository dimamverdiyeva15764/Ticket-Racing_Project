"""JWT authentication (SEC-1) and role checks (SEC-2).

order-service issues HS256 tokens at login. Every service verifies them itself with the shared
JWT_SECRET, so no extra network call is needed per request."""
from __future__ import annotations

import time
from dataclasses import dataclass

import jwt
from fastapi import Header

from .config import settings
from .http import ApiError


@dataclass(frozen=True)
class User:
    username: str
    role: str


def create_token(username: str, role: str) -> tuple[str, int]:
    s = settings()
    now = int(time.time())
    token = jwt.encode({"sub": username, "role": role, "iat": now, "exp": now + s.jwt_ttl_seconds},
                       s.jwt_secret, algorithm="HS256")
    return token, s.jwt_ttl_seconds


def decode_token(token: str) -> User:
    try:
        claims = jwt.decode(token, settings().jwt_secret, algorithms=["HS256"], options={"require": ["exp", "sub"]})
    except jwt.ExpiredSignatureError as exc:
        raise ApiError(401, "TOKEN_EXPIRED", "token has expired") from exc
    except jwt.InvalidTokenError as exc:
        raise ApiError(401, "UNAUTHENTICATED", "invalid token") from exc
    return User(claims["sub"], claims.get("role", ""))


def require(*roles: str):
    """FastAPI dependency: `user: User = Depends(require("buyer"))`."""
    async def dependency(authorization: str | None = Header(default=None)) -> User:
        if not authorization or not authorization.lower().startswith("bearer "):
            raise ApiError(401, "UNAUTHENTICATED", "missing bearer token")
        user = decode_token(authorization.split(" ", 1)[1].strip())
        if roles and user.role not in roles:
            raise ApiError(403, "FORBIDDEN", f"requires role {' or '.join(roles)}")
        return user
    return dependency

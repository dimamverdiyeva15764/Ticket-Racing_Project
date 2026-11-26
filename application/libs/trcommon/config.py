"""Settings read from environment variables. The full list is in contracts/CONFIG.md."""
from __future__ import annotations

import os
import socket
from dataclasses import dataclass
from functools import lru_cache


def _str(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    return default if value is None or value == "" else value


def _int(name: str, default: int) -> int:
    return int(_str(name, str(default)))


@dataclass(frozen=True)
class Settings:
    service_name: str
    instance: str
    log_level: str
    # database
    db_hosts: tuple[str, ...]
    db_name: str
    db_user: str
    statement_timeout_ms: int
    connect_timeout_s: int
    pool_min: int
    pool_max: int
    txn_max_retries: int
    # messaging
    amqp_url: str
    outbox_poll_ms: int
    consumer_prefetch: int
    # security
    jwt_secret: str
    jwt_ttl_seconds: int
    bcrypt_cost: int
    # business / saga
    hold_seconds: int
    order_wait_seconds: float
    saga_step_timeout_s: int
    saga_max_attempts: int
    saga_recovery_interval_s: float
    sweep_interval_s: float
    # testing
    crash_at: str

    @property
    def dsn(self) -> str:
        """libpq connection string listing every CockroachDB node.

        load_balance_hosts=random spreads connections over the nodes; if a node is down the driver
        tries the next one after connect_timeout (FT-2)."""
        ports = ",".join("26257" for _ in self.db_hosts)
        return (
            f"host={','.join(self.db_hosts)} port={ports} dbname={self.db_name} user={self.db_user} "
            f"sslmode=disable connect_timeout={self.connect_timeout_s} load_balance_hosts=random "
            f"application_name={self.service_name}"
        )


@lru_cache(maxsize=1)
def settings() -> Settings:
    user = _str("RABBITMQ_USER", "ticketrace")
    password = _str("RABBITMQ_PASS", "")
    host = _str("RABBITMQ_HOST", "rabbitmq")
    return Settings(
        service_name=_str("SERVICE_NAME", "unknown-service"),
        instance=_str("HOSTNAME", socket.gethostname()),
        log_level=_str("LOG_LEVEL", "INFO"),
        db_hosts=tuple(h.strip() for h in _str("DB_HOSTS", "crdb1,crdb2,crdb3").split(",") if h.strip()),
        db_name=_str("DB_NAME", "defaultdb"),
        db_user=_str("DB_USER", "root"),
        statement_timeout_ms=_int("DB_STATEMENT_TIMEOUT_MS", 2000),
        connect_timeout_s=_int("DB_CONNECT_TIMEOUT_S", 2),
        pool_min=_int("DB_POOL_MIN", 2),
        pool_max=_int("DB_POOL_MAX", 40),
        txn_max_retries=_int("TXN_MAX_RETRIES", 5),
        amqp_url=f"amqp://{user}:{password}@{host}:5672/",
        outbox_poll_ms=_int("OUTBOX_POLL_MS", 500),
        consumer_prefetch=_int("CONSUMER_PREFETCH", 10),
        jwt_secret=_str("JWT_SECRET", ""),
        jwt_ttl_seconds=_int("JWT_TTL_SECONDS", 1800),
        bcrypt_cost=_int("BCRYPT_COST", 12),
        hold_seconds=_int("HOLD_SECONDS", 120),
        order_wait_seconds=float(_str("ORDER_WAIT_SECONDS", "5")),
        saga_step_timeout_s=_int("SAGA_STEP_TIMEOUT_S", 5),
        saga_max_attempts=_int("SAGA_MAX_ATTEMPTS", 5),
        saga_recovery_interval_s=float(_str("SAGA_RECOVERY_INTERVAL_S", "1")),
        sweep_interval_s=float(_str("SWEEP_INTERVAL_S", "5")),
        crash_at=_str("CRASH_AT", ""),
    )

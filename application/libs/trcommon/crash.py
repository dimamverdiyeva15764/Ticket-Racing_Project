"""Test-only crash points used by the failure experiments.

Setting CRASH_AT=<name> makes the process exit immediately when it reaches that point, e.g.
    after_commit_before_publish  – outbox relay claimed rows but has not published them (F-07)
    after_commit_before_ack      – consumer committed its transaction but has not acked (F-09)
With CRASH_AT empty (the default) the calls do nothing."""
import logging
import os

from .config import settings

log = logging.getLogger(__name__)


def crash_point(name: str) -> None:
    if settings().crash_at == name:
        log.critical("crash point reached – exiting", extra={"crash_point": name})
        os._exit(137)

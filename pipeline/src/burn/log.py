"""Structured run log for the `burn` CLI.

Each command appends JSON lines to `.data/logs/burn.jsonl` (git-ignored with the rest of
.data), one per event, all sharing the invocation's `run_id`:

    {"ts": "...", "run_id": "...", "event": "ingest_finished", "series_ok": 745, ...}

The console output stays human-readable; the log is for `jq` and for comparing runs.
Logging never breaks a command: if the file can't be written, the event is dropped.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

RUN_ID = uuid.uuid4().hex[:12]
_REDACT = ("password", "secret", "token", "authorization", "cookie")


class RunLog:
    def __init__(self, path: Path | None) -> None:
        self.path = path

    def event(self, name: str, **fields: Any) -> dict[str, Any]:
        record: dict[str, Any] = {
            "ts": datetime.now(UTC).isoformat(timespec="milliseconds"),
            "run_id": RUN_ID,
            "event": name,
        }
        for key, value in fields.items():
            record[key] = "[redacted]" if any(r in key.lower() for r in _REDACT) else value
        if self.path is not None:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with self.path.open("a", encoding="utf-8") as fh:
                    fh.write(json.dumps(record, default=str) + "\n")
            except OSError:
                # Deliberate: a full disk or read-only .data must not fail ingest/doctor.
                # The console output still reports the result.
                return record
        return record


def for_dir(out_dir: Path) -> RunLog:
    return RunLog(out_dir / "logs" / "burn.jsonl")

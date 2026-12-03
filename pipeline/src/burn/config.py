"""Runtime configuration, read from the environment and the repo-root .env file.

Every path is validated up front so a missing data clone fails with one clear message
instead of a stack trace halfway through an ingest.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DATA_DIR = REPO_ROOT.parent / "stl-hackathon-2026-grid-starter"
DEFAULT_OUT_DIR = REPO_ROOT / ".data"
DEFAULT_OUR_TEAM_ID = "47351"  # Cloud9 Kia in the GRID data


class ConfigError(Exception):
    """Raised when required configuration is missing or invalid."""


def read_dotenv(path: Path) -> dict[str, str]:
    """Parse a minimal KEY=VALUE .env file. Lines starting with # are ignored."""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    out_dir: Path
    our_team_id: str

    @property
    def grid_db(self) -> Path:
        return self.out_dir / "grid.sqlite"

    @property
    def cache_dir(self) -> Path:
        return self.out_dir / "cache" / "extract"


def load_settings(*, require_data: bool = True) -> Settings:
    env = {**read_dotenv(REPO_ROOT / ".env"), **os.environ}

    data_dir = Path(env.get("STL_DATA_DIR") or DEFAULT_DATA_DIR).expanduser()
    if not data_dir.is_absolute():
        data_dir = (REPO_ROOT / data_dir).resolve()
    out_dir = Path(env.get("BURN_DATA_DIR") or DEFAULT_OUT_DIR).expanduser()
    if not out_dir.is_absolute():
        out_dir = (REPO_ROOT / out_dir).resolve()
    our_team_id = (env.get("OUR_TEAM_ID") or DEFAULT_OUR_TEAM_ID).strip()
    if not our_team_id.isdigit():
        raise ConfigError(f"OUR_TEAM_ID must be a GRID team id (digits), got {our_team_id!r}")

    settings = Settings(data_dir=data_dir, out_dir=out_dir, our_team_id=our_team_id)
    if require_data:
        check_data_dir(settings.data_dir)
    return settings


def check_data_dir(data_dir: Path) -> None:
    needed = [data_dir / "lol" / "series.csv", data_dir / "meta" / "games.csv"]
    missing = [p for p in needed if not p.is_file()]
    if missing:
        raise ConfigError(
            "GRID data not found.\n"
            f"  STL_DATA_DIR = {data_dir}\n"
            f"  missing: {', '.join(str(p) for p in missing)}\n"
            "Clone https://github.com/cloud9esports/stl-hackathon-2026-grid-starter next to this "
            "repo (or set STL_DATA_DIR in .env). Sparse checkout of `lol meta` is enough."
        )

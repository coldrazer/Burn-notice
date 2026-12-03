"""Keep the licensed GRID data (and anything built from it) out of git.

The data license forbids redistribution, and committing a file to a repo that is shared
for judging counts. This checks every tracked and staged path against the patterns from
the data repo's README.
"""

from __future__ import annotations

import fnmatch
import subprocess
from pathlib import Path

FORBIDDEN_GLOBS = (
    "*.zst",
    "*.jsonl",
    "*.sqlite",
    "*.sqlite-*",
    "*.sqlite.tmp",
    "*.db",
    "*.duckdb",
    "*.parquet",
)
FORBIDDEN_PARTS = (
    ".data",
    "stl-hackathon-2026-grid-starter",
    "val-ability-supplements",
)
FORBIDDEN_NAMES = (
    "series.csv",
    "games.csv",
    "rosters.csv",
    "players.csv",
    "teams.csv",
    "characters.csv",
    "tournaments.csv",
)


def is_forbidden(path: str) -> bool:
    parts = Path(path).parts
    name = parts[-1] if parts else path
    if any(fnmatch.fnmatch(name, pattern) for pattern in FORBIDDEN_GLOBS):
        return True
    if any(part in FORBIDDEN_PARTS for part in parts):
        return True
    return name in FORBIDDEN_NAMES


def _git_lines(repo: Path, *args: str) -> list[str]:
    out = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        check=True,
        timeout=60,
    )
    return [line for line in out.stdout.splitlines() if line]


def check(repo: Path) -> list[str]:
    tracked = _git_lines(repo, "ls-files")
    staged = _git_lines(repo, "diff", "--cached", "--name-only", "--diff-filter=ACMR")
    return sorted({p for p in [*tracked, *staged] if is_forbidden(p)})

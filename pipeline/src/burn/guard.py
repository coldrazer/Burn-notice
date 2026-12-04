"""Keep the licensed GRID data (and anything built from it) out of git.

The data license forbids redistribution, and committing a file to a repo that is shared for
judging counts. Three layers:

- paths: every tracked and staged path is checked against the data repo's patterns;
- contents: staged and tracked files are sniffed for zstd / SQLite headers and GRID feed
  JSON, so data renamed to something innocent is still caught;
- history (`--history`): every path ever committed on any branch.

`burn guard --install-hook` writes a pre-commit hook that runs the first two.
"""

from __future__ import annotations

import fnmatch
import stat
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
# File signatures and text that only the licensed data (or databases built from it) contain.
MAGIC = (b"\x28\xb5\x2f\xfd", b"SQLite format 3\x00")
FEED_MARKERS = (b'"seriesStateDelta"', b'"includesFullState"', b'"draftActions"')
# Our own sources legitimately mention the feed field names; they are code, not data.
CODE_SUFFIXES = (".py", ".ts", ".tsx", ".md", ".mjs", ".js", ".json", ".toml", ".sh")
SNIFF_BYTES = 64 * 1024

HOOK = """#!/bin/sh
# Installed by `burn guard --install-hook`: block licensed GRID data from being committed.
cd "$(git rev-parse --show-toplevel)/pipeline" && exec uv run --quiet burn guard
"""


def is_forbidden(path: str) -> bool:
    parts = Path(path).parts
    name = parts[-1] if parts else path
    if any(fnmatch.fnmatch(name, pattern) for pattern in FORBIDDEN_GLOBS):
        return True
    if any(part in FORBIDDEN_PARTS for part in parts):
        return True
    return name in FORBIDDEN_NAMES


def looks_like_data(head: bytes, path: str) -> bool:
    """True if the first bytes of a file look like a feed, a zstd archive or a database."""
    if any(head.startswith(m) for m in MAGIC):
        return True
    if path.endswith(CODE_SUFFIXES):
        return False
    return sum(marker in head for marker in FEED_MARKERS) >= 2


def _git(repo: Path, *args: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, check=True, timeout=120
    )


def _git_lines(repo: Path, *args: str) -> list[str]:
    return [line for line in _git(repo, *args).stdout.decode().splitlines() if line]


def _staged_head(repo: Path, path: str) -> bytes:
    try:
        return _git(repo, "show", f":{path}").stdout[:SNIFF_BYTES]
    except subprocess.CalledProcessError:
        return b""


def _worktree_head(repo: Path, path: str) -> bytes:
    try:
        with (repo / path).open("rb") as fh:
            return fh.read(SNIFF_BYTES)
    except OSError:
        return b""


def check(repo: Path) -> list[str]:
    """Problems in tracked and staged files: bad paths, or data-like contents."""
    tracked = _git_lines(repo, "ls-files")
    staged = _git_lines(repo, "diff", "--cached", "--name-only", "--diff-filter=ACMR")
    problems = {p for p in [*tracked, *staged] if is_forbidden(p)}
    for path in staged:
        if path not in problems and looks_like_data(_staged_head(repo, path), path):
            problems.add(f"{path} (contents look like GRID data)")
    for path in tracked:
        if path not in problems and looks_like_data(_worktree_head(repo, path), path):
            problems.add(f"{path} (contents look like GRID data)")
    return sorted(problems)


def check_history(repo: Path) -> list[str]:
    """Every path ever committed, on every branch, that matches a forbidden pattern."""
    paths = set(_git_lines(repo, "log", "--all", "--name-only", "--pretty=format:"))
    return sorted(p for p in paths if is_forbidden(p))


def install_hook(repo: Path) -> Path:
    hooks = Path(_git_lines(repo, "rev-parse", "--git-path", "hooks")[0])
    if not hooks.is_absolute():
        hooks = repo / hooks
    hooks.mkdir(parents=True, exist_ok=True)
    hook = hooks / "pre-commit"
    hook.write_text(HOOK, encoding="utf-8")
    hook.chmod(hook.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return hook

"""`burn icons`: cache Riot Data Dragon champion squares in .data/icons.

Runs once, online; the app then serves the icons locally and stays offline. Champions are
matched to Data Dragon by name (normalised), never by guessing file names, because several
differ (Wukong is `MonkeyKing`, Nunu & Willump is `Nunu`). The cache is git-ignored with the
rest of .data. Without it the app shows monogram tiles.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

DDRAGON = "https://ddragon.leagueoflegends.com"
TIMEOUT_S = 10
RETRIES = 2


@dataclass
class IconReport:
    version: str = ""
    downloaded: int = 0
    cached: int = 0
    unmatched: list[str] = field(default_factory=list)
    failed: list[str] = field(default_factory=list)


def normalise(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


def fetch(url: str) -> bytes:
    last: Exception | None = None
    for attempt in range(RETRIES + 1):
        try:
            with urllib.request.urlopen(url, timeout=TIMEOUT_S) as resp:
                body: bytes = resp.read()
                return body
        except (urllib.error.URLError, TimeoutError) as exc:
            last = exc
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(f"failed to fetch {url}: {last}")


def match(
    champions: list[tuple[str, str]], ddragon: dict[str, Any]
) -> tuple[dict[str, str], list[str]]:
    """Map grid champion id -> Data Dragon image file. Returns (mapping, unmatched names)."""
    by_name: dict[str, str] = {}
    for key, entry in ddragon.items():
        image = str(entry.get("image", {}).get("full") or f"{key}.png")
        by_name[normalise(str(entry.get("name", key)))] = image
        by_name.setdefault(normalise(key), image)
    mapping: dict[str, str] = {}
    unmatched: list[str] = []
    for champ_id, name in champions:
        found = by_name.get(normalise(name))
        if found:
            mapping[champ_id] = found
        else:
            unmatched.append(name)
    return mapping, unmatched


def download_icons(
    grid_db: Path,
    icons_dir: Path,
    *,
    getter: Callable[[str], bytes] = fetch,
    progress: Callable[[str], None] = print,
) -> IconReport:
    report = IconReport()
    conn = sqlite3.connect(f"file:{grid_db}?mode=ro", uri=True)
    try:
        champions = [(str(r[0]), str(r[1])) for r in conn.execute("SELECT id, name FROM champion")]
    finally:
        conn.close()

    versions = json.loads(getter(f"{DDRAGON}/api/versions.json"))
    report.version = str(versions[0])
    data = json.loads(getter(f"{DDRAGON}/cdn/{report.version}/data/en_US/champion.json"))
    mapping, report.unmatched = match(champions, data["data"])

    icons_dir.mkdir(parents=True, exist_ok=True)
    index: dict[str, str] = {}
    for champ_id, image in sorted(mapping.items()):
        target = icons_dir / f"{champ_id}.png"
        if target.is_file() and target.stat().st_size > 0:
            report.cached += 1
            index[champ_id] = target.name
            continue
        try:
            png = getter(f"{DDRAGON}/cdn/{report.version}/img/champion/{image}")
        except RuntimeError as exc:
            report.failed.append(f"{champ_id}: {exc}")
            continue
        tmp = target.with_suffix(".tmp")
        tmp.write_bytes(png)
        tmp.replace(target)
        index[champ_id] = target.name
        report.downloaded += 1
        if report.downloaded % 25 == 0:
            progress(f"  downloaded {report.downloaded} icons")
    (icons_dir / "index.json").write_text(
        json.dumps({"version": report.version, "icons": index}, indent=1), encoding="utf-8"
    )
    return report

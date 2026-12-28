"""Build .data/grid.sqlite from the GRID starter repo.

Inputs: lol/series.csv (index), meta/*.csv (names, patches), and one feed per series for
the drafts and per-game rosters. Each feed's extract is cached in .data/cache/extract,
keyed by the feed's size and mtime, so a second ingest takes seconds.

The database is written to a temp file and moved into place in one step, so the web app
never sees half a build.
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import sqlite3
import subprocess
import time
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

from burn.config import Settings
from burn.extract import ROLE_BY_SLOT, ExtractError, XSeries, extract_series
from burn.roles import infer_roles, majority_roles
from burn.schema import CHECKSUM_TABLES, SCHEMA, SCHEMA_VERSION
from burn.synth import MARKER as SYNTHETIC_MARKER

CACHE_VERSION = 2


@dataclass
class IngestReport:
    series_total: int = 0
    series_ok: int = 0
    cache_hits: int = 0
    failures: list[tuple[str, str]] = field(default_factory=list)
    skipped_games: list[tuple[str, str]] = field(default_factory=list)
    counts: dict[str, int] = field(default_factory=dict)
    seconds: float = 0.0


@dataclass(frozen=True)
class SeriesRow:
    series_id: str
    event: str
    stage: str
    scheduled_start: str
    file: str


def _read_csv(path: Path, title: str | None = None) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    if title is not None:
        rows = [r for r in rows if r.get("title") == title]
    return rows


def read_series_index(data_dir: Path) -> list[SeriesRow]:
    return [
        SeriesRow(
            series_id=r["series_id"],
            event=r["event"],
            stage=r["stage"],
            scheduled_start=r["scheduled_start"],
            file=r["file"],
        )
        for r in _read_csv(data_dir / "lol" / "series.csv")
    ]


def _cache_key(path: Path) -> str:
    stat = path.stat()
    return f"v{CACHE_VERSION}:{stat.st_size}:{stat.st_mtime_ns}"


def _extract_one(args: tuple[str, str, str, bool]) -> tuple[str, XSeries | None, str, bool]:
    """Worker: returns (series_id, extract or None, error message, cache_hit)."""
    feed_path, series_id, cache_dir, use_cache = args
    feed = Path(feed_path)
    cache_file = Path(cache_dir) / f"{series_id}.json"
    try:
        key = _cache_key(feed)
        if use_cache and cache_file.is_file():
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if cached.get("key") == key:
                return series_id, cast(XSeries, cached["series"]), "", True
        series = extract_series(feed, series_id)
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        tmp = cache_file.with_suffix(".tmp")
        tmp.write_text(json.dumps({"key": key, "series": series}), encoding="utf-8")
        os.replace(tmp, cache_file)
        return series_id, series, "", False
    except (OSError, ValueError, KeyError, ExtractError) as exc:
        return series_id, None, f"{type(exc).__name__}: {exc}", False


def _source_commit(data_dir: Path) -> str:
    if (data_dir / SYNTHETIC_MARKER).is_file():
        return "synthetic"
    try:
        out = subprocess.run(
            ["git", "-C", str(data_dir), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=10,
            check=True,
        )
        return out.stdout.strip() or "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def _fallback_best_of(game_count: int) -> int:
    for best_of in (1, 3, 5, 7):
        if game_count <= best_of:
            return best_of
    return 7


def extract_all(
    settings: Settings,
    rows: Iterable[SeriesRow],
    *,
    jobs: int,
    use_cache: bool,
    report: IngestReport,
    progress: Callable[[str], None],
) -> dict[str, XSeries]:
    tasks = [
        (str(settings.data_dir / row.file), row.series_id, str(settings.cache_dir), use_cache)
        for row in rows
    ]
    results: dict[str, XSeries] = {}
    done = 0
    workers = max(1, jobs)
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for series_id, series, error, hit in pool.map(_extract_one, tasks, chunksize=4):
            done += 1
            if hit:
                report.cache_hits += 1
            if series is None:
                report.failures.append((series_id, error))
            else:
                results[series_id] = series
            if done % 50 == 0 or done == len(tasks):
                progress(f"  extracted {done}/{len(tasks)} series")
    return results


def ingest(
    settings: Settings,
    *,
    jobs: int,
    use_cache: bool = True,
    limit: int | None = None,
    progress: Callable[[str], None] = print,
) -> IngestReport:
    started = time.monotonic()
    report = IngestReport()
    data = settings.data_dir

    rows = read_series_index(data)
    if limit is not None:
        rows = rows[:limit]
    report.series_total = len(rows)
    progress(f"Reading {len(rows)} LoL series from {data}")

    meta_games = {r["game_id"]: r for r in _read_csv(data / "meta" / "games.csv", "lol")}
    meta_teams = {r["team_id"]: r for r in _read_csv(data / "meta" / "teams.csv", "lol")}
    meta_players = {r["player_id"]: r for r in _read_csv(data / "meta" / "players.csv", "lol")}
    meta_champs = {
        r["character_id"]: r["name"] for r in _read_csv(data / "meta" / "characters.csv", "lol")
    }
    roster_champ = {
        (r["game_id"], r["player_id"]): r["character_id"]
        for r in _read_csv(data / "meta" / "rosters.csv", "lol")
        if r.get("character_id")
    }

    extracted = extract_all(
        settings, rows, jobs=jobs, use_cache=use_cache, report=report, progress=progress
    )
    report.series_ok = len(extracted)

    settings.out_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = settings.grid_db.with_suffix(".sqlite.tmp")
    if tmp_path.exists():
        tmp_path.unlink()
    conn = sqlite3.connect(tmp_path)
    try:
        conn.executescript(SCHEMA)
        _write(
            conn,
            rows,
            extracted,
            meta_games,
            meta_teams,
            meta_players,
            meta_champs,
            roster_champ,
            report,
        )
        info = {
            "schema_version": SCHEMA_VERSION,
            "built_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "source_commit": _source_commit(data),
            "source_dir": str(data),
            "our_team_id": settings.our_team_id,
            "synthetic": "1" if (data / SYNTHETIC_MARKER).is_file() else "0",
            "series_failed": json.dumps(report.failures),
            "games_skipped": json.dumps(report.skipped_games),
        }
        as_of = conn.execute("SELECT MAX(started_at) FROM game").fetchone()[0]
        info["data_as_of"] = as_of or ""
        for table in (
            "team",
            "player",
            "champion",
            "series",
            "game",
            "draft_action",
            "player_game",
            "player_pool",
        ):
            count = int(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])
            report.counts[table] = count
            info[f"count_{table}"] = str(count)
        for table, digest in table_checksums(conn).items():
            info[f"checksum_{table}"] = digest
        conn.executemany("INSERT INTO build_info(key, value) VALUES (?, ?)", info.items())
        conn.commit()
        fk_errors = conn.execute("PRAGMA foreign_key_check").fetchall()
        if fk_errors:
            raise RuntimeError(f"foreign key check failed: {fk_errors[:5]}")
    finally:
        conn.close()
    os.replace(tmp_path, settings.grid_db)
    report.seconds = time.monotonic() - started
    return report


def table_checksums(conn: sqlite3.Connection) -> dict[str, str]:
    """SHA-256 over each table's rows in primary-key order: equal data gives equal digests."""
    out: dict[str, str] = {}
    for table in CHECKSUM_TABLES:
        digest = hashlib.sha256()
        cols = [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]
        order = ", ".join(cols)
        for row in conn.execute(f"SELECT {order} FROM {table} ORDER BY {order}"):
            digest.update(json.dumps(row, separators=(",", ":")).encode())
        out[table] = digest.hexdigest()
    return out


def _write(
    conn: sqlite3.Connection,
    rows: list[SeriesRow],
    extracted: dict[str, XSeries],
    meta_games: dict[str, dict[str, str]],
    meta_teams: dict[str, dict[str, str]],
    meta_players: dict[str, dict[str, str]],
    meta_champs: dict[str, str],
    roster_champ: dict[tuple[str, str], str],
    report: IngestReport,
) -> None:
    teams: dict[str, tuple[str, str]] = {
        tid: (r["name"].strip(), r.get("other_names", "").strip()) for tid, r in meta_teams.items()
    }
    champs: dict[str, str] = dict(meta_champs)
    players: dict[str, str] = {pid: r["name"].strip() for pid, r in meta_players.items()}
    player_latest: dict[str, tuple[str, str]] = {}  # player -> (started_at, team)
    role_votes: dict[str, Counter[str]] = defaultdict(Counter)

    series_rows: list[tuple[object, ...]] = []
    game_rows: list[tuple[object, ...]] = []
    draft_rows: list[tuple[object, ...]] = []
    pg_rows: list[tuple[object, ...]] = []

    for row in rows:
        series = extracted.get(row.series_id)
        if series is None:
            continue
        team_ids: list[str] = []
        for game in series["games"]:
            for team in game["teams"]:
                if team["id"] not in teams:
                    teams[team["id"]] = (team["name"], "")
                if team["id"] not in team_ids:
                    team_ids.append(team["id"])
        best_of = series["best_of"] or _fallback_best_of(len(series["games"]))
        series_rows.append(
            (
                row.series_id,
                row.event,
                row.stage,
                row.scheduled_start,
                best_of,
                1 if series["valid"] else 0,
                team_ids[0] if team_ids else None,
                team_ids[1] if len(team_ids) > 1 else None,
            )
        )

        for game in series["games"]:
            sides = {t["side"]: t for t in game["teams"]}
            if "blue" not in sides or "red" not in sides:
                report.skipped_games.append((game["id"], "missing blue/red side"))
                continue
            meta = meta_games.get(game["id"], {})
            started_at = game["started_at"] or meta.get("started_at") or None
            winner = next((t["id"] for t in game["teams"] if t["won"]), None)
            first_pick = next((d["team_id"] for d in game["draft"] if d["kind"] == "pick"), None)
            game_rows.append(
                (
                    game["id"],
                    row.series_id,
                    game["number"],
                    meta.get("patch") or None,
                    started_at,
                    1 if game["finished"] else 0,
                    sides["blue"]["id"],
                    sides["red"]["id"],
                    first_pick,
                    winner if game["finished"] else None,
                )
            )
            for d in game["draft"]:
                if d["champion_id"] not in champs:
                    champs[d["champion_id"]] = d["champion_name"] or d["champion_id"]
                if d["kind"] in ("ban", "pick") and 1 <= d["seq"] <= 20:
                    draft_rows.append(
                        (game["id"], d["seq"], d["kind"], d["team_id"], d["champion_id"])
                    )
            for team in game["teams"]:
                for p in team["players"]:
                    role = ROLE_BY_SLOT[p["slot"]] if p["slot"] < len(ROLE_BY_SLOT) else "sub"
                    champ = p["champion_id"] or roster_champ.get((game["id"], p["id"]))
                    if champ and champ not in champs:
                        champs[champ] = p["champion_name"] or champ
                    if p["id"] not in players:
                        players[p["id"]] = p["name"] or p["id"]
                    role_votes[p["id"]][role] += 1
                    stamp = started_at or ""
                    if p["id"] not in player_latest or stamp >= player_latest[p["id"]][0]:
                        player_latest[p["id"]] = (stamp, team["id"])
                    pg_rows.append(
                        (
                            game["id"],
                            p["id"],
                            team["id"],
                            role,
                            champ,
                            1 if (team["won"] and game["finished"]) else 0,
                        )
                    )

    # Roster order is not role order for every team, so roles come from the champions.
    assigned = infer_roles(
        (str(r[0]), str(r[2]), str(r[1]), str(r[3]), cast("str | None", r[4])) for r in pg_rows
    )
    pg_rows = [
        (r[0], r[1], r[2], assigned.get((str(r[0]), str(r[1])), r[3]), r[4], r[5]) for r in pg_rows
    ]
    player_role = majority_roles(assigned)

    conn.executemany(
        "INSERT INTO team(id, name, other_names) VALUES (?, ?, ?)",
        [(tid, name, other) for tid, (name, other) in teams.items()],
    )
    conn.executemany("INSERT INTO champion(id, name) VALUES (?, ?)", list(champs.items()))
    conn.executemany(
        "INSERT INTO player(id, name, latest_team_id, role) VALUES (?, ?, ?, ?)",
        [
            (
                pid,
                name,
                player_latest[pid][1] if pid in player_latest else None,
                player_role.get(pid)
                or (role_votes[pid].most_common(1)[0][0] if role_votes[pid] else None),
            )
            for pid, name in players.items()
            if pid in player_latest
        ],
    )
    conn.executemany("INSERT INTO series VALUES (?, ?, ?, ?, ?, ?, ?, ?)", series_rows)
    conn.executemany(
        "INSERT INTO game(id, series_id, game_number, patch, started_at, finished, "
        "blue_team_id, red_team_id, first_pick_team_id, winner_team_id) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        game_rows,
    )
    conn.executemany("INSERT INTO draft_action VALUES (?, ?, ?, ?, ?)", draft_rows)
    conn.executemany("INSERT INTO player_game VALUES (?, ?, ?, ?, ?, ?)", pg_rows)
    conn.execute(
        """
        INSERT INTO player_pool(player_id, champion_id, games, wins, last_played)
        SELECT pg.player_id, pg.champion_id, COUNT(*), SUM(pg.won), MAX(g.started_at)
        FROM player_game pg JOIN game g ON g.id = pg.game_id
        WHERE pg.champion_id IS NOT NULL AND g.finished = 1
        GROUP BY pg.player_id, pg.champion_id
        """
    )

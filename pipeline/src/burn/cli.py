"""`burn` command line: the offline jobs behind Burn Notice.

burn ingest            rebuild .data/grid.sqlite from the GRID clone
burn doctor            check the built database for gaps and rule violations
burn scout TEAM        print a Markdown scouting report for one team
burn guard             refuse to let licensed data reach git
"""

from __future__ import annotations

import os
import sqlite3
import sys
from pathlib import Path
from typing import Annotated

import typer

from burn import doctor as doctor_mod
from burn import guard as guard_mod
from burn import icons as icons_mod
from burn import log as log_mod
from burn import scout as scout_mod
from burn import synth as synth_mod
from burn.config import REPO_ROOT, ConfigError, Settings, load_settings
from burn.extract import extract_series
from burn.ingest import ingest as run_ingest

app = typer.Typer(add_completion=False, no_args_is_help=True, help=__doc__)


def _settings(require_data: bool = True) -> Settings:
    try:
        return load_settings(require_data=require_data)
    except ConfigError as exc:
        typer.echo(f"error: {exc}", err=True)
        raise typer.Exit(2) from exc


def _open_grid(settings: Settings) -> sqlite3.Connection:
    if not settings.grid_db.is_file():
        typer.echo(f"error: {settings.grid_db} not found. Run `make ingest` first.", err=True)
        raise typer.Exit(2)
    conn = sqlite3.connect(f"file:{settings.grid_db}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


@app.command()
def ingest(
    jobs: Annotated[int, typer.Option(min=1, max=64, help="Parallel workers")] = max(
        1, os.cpu_count() or 1
    ),
    no_cache: Annotated[bool, typer.Option("--no-cache", help="Re-read every feed")] = False,
    limit: Annotated[int | None, typer.Option(min=1, help="Only the first N series")] = None,
) -> None:
    """Rebuild .data/grid.sqlite from the GRID starter clone."""
    settings = _settings()
    log = log_mod.for_dir(settings.out_dir)
    log.event(
        "ingest_started",
        jobs=jobs,
        cache=not no_cache,
        limit=limit,
        data_dir=str(settings.data_dir),
    )
    report = run_ingest(settings, jobs=jobs, use_cache=not no_cache, limit=limit)
    for series_id, error in report.failures:
        log.event("series_failed", series_id=series_id, error=error)
    log.event(
        "ingest_finished",
        seconds=round(report.seconds, 2),
        series_ok=report.series_ok,
        series_total=report.series_total,
        cache_hits=report.cache_hits,
        games_skipped=len(report.skipped_games),
        **{f"count_{k}": v for k, v in report.counts.items()},
    )
    typer.echo(
        f"Built {settings.grid_db} in {report.seconds:.1f}s "
        f"({report.series_ok}/{report.series_total} series, {report.cache_hits} from cache)"
    )
    for table, count in report.counts.items():
        typer.echo(f"  {table:<13} {count:>7}")
    for series_id, error in report.failures:
        typer.echo(f"  ! series {series_id}: {error}", err=True)
    if report.skipped_games:
        typer.echo(f"  ! {len(report.skipped_games)} games skipped (see burn doctor)", err=True)


@app.command()
def synth(
    out: Annotated[Path, typer.Argument(help="Folder to write (lol/ and meta/ go inside)")],
    series: Annotated[int, typer.Option(min=12, max=5000, help="Number of series")] = (
        synth_mod.DEFAULT_SERIES
    ),
    seed: Annotated[int, typer.Option(help="Same seed and size, same season")] = (
        synth_mod.DEFAULT_SEED
    ),
) -> None:
    """Write a synthetic season (invented teams and results) to try the app without GRID data."""
    if (out / "lol" / "series.csv").is_file() and not (out / synth_mod.MARKER).is_file():
        typer.echo(f"error: {out} holds other match data; choose an empty folder.", err=True)
        raise typer.Exit(2)
    report = synth_mod.generate(out, series=series, seed=seed)
    typer.echo(
        f"Synthetic season in {report.root}: {report.series} series, {report.games} games, "
        f"{report.draft_actions} draft actions (seed {seed})"
    )


@app.command()
def doctor() -> None:
    """Report data gaps, draft-order and Fearless violations in grid.sqlite."""
    settings = _settings(require_data=False)
    with _open_grid(settings) as conn:
        result = doctor_mod.run(conn)
    log_mod.for_dir(settings.out_dir).event(
        "doctor_finished",
        ok=not result.has_errors,
        fearless_violations=len(result.fearless_violations),
        order_anomalies=len(result.order_violations),
        incomplete_drafts=len(result.games_incomplete_draft),
    )
    typer.echo(doctor_mod.render(result))
    if result.has_errors:
        raise typer.Exit(1)


@app.command()
def scout(
    team: Annotated[str, typer.Argument(help="Team name, earlier name, or GRID team id")],
    last: Annotated[int | None, typer.Option(min=1, help="Only the team's last N games")] = None,
    event: Annotated[str | None, typer.Option(help="Only events containing this text")] = None,
) -> None:
    """Print a Markdown scouting report for one team."""
    if not 1 <= len(team.strip()) <= 80 or (event is not None and len(event) > 80):
        typer.echo("error: team and --event must be 1-80 characters", err=True)
        raise typer.Exit(2)
    settings = _settings(require_data=False)
    with _open_grid(settings) as conn:
        try:
            report = scout_mod.build(conn, team, last=last, event=event)
        except scout_mod.ScoutError as exc:
            typer.echo(f"error: {exc}", err=True)
            raise typer.Exit(1) from exc
    typer.echo(scout_mod.render(report))


@app.command()
def guard(
    repo: Annotated[Path, typer.Option(help="Repository to check")] = REPO_ROOT,
    history: Annotated[bool, typer.Option("--history", help="Also scan every commit")] = False,
    install_hook: Annotated[
        bool, typer.Option("--install-hook", help="Install as the git pre-commit hook")
    ] = False,
) -> None:
    """Fail if any tracked or staged file is, or looks like, licensed GRID data."""
    if install_hook:
        hook = guard_mod.install_hook(repo)
        typer.echo(f"burn guard: pre-commit hook installed at {hook}")
        return
    problems = guard_mod.check(repo)
    if history:
        problems += [f"{p} (in git history)" for p in guard_mod.check_history(repo)]
    log_mod.for_dir(load_settings(require_data=False).out_dir).event(
        "guard_finished", ok=not problems, history=history, problems=len(problems)
    )
    if problems:
        typer.echo("burn guard: licensed data must not be committed:", err=True)
        for path in problems:
            typer.echo(f"  {path}", err=True)
        if history:
            typer.echo("  History needs rewriting (git filter-repo) before sharing.", err=True)
        raise typer.Exit(1)
    typer.echo("burn guard: clean" + (" (including history)" if history else ""))


@app.command()
def verify(
    series: Annotated[str, typer.Argument(help="GRID series id, e.g. 2953533")],
) -> None:
    """Re-read one series feed (no cache) and compare every draft action with grid.sqlite."""
    settings = _settings()
    feed = settings.data_dir / "lol" / f"events_{series}_grid.jsonl.zst"
    if not series.isdigit() or not feed.is_file():
        typer.echo(f"error: no feed for series {series!r}", err=True)
        raise typer.Exit(2)
    raw = extract_series(feed, series)
    with _open_grid(settings) as conn:
        mismatches = 0
        for game in raw["games"]:
            stored = conn.execute(
                "SELECT d.seq, d.kind, d.team_id, d.champion_id FROM draft_action d "
                "JOIN game g ON g.id = d.game_id WHERE g.id = ? ORDER BY d.seq",
                (game["id"],),
            ).fetchall()
            expected = [
                (d["seq"], d["kind"], d["team_id"], d["champion_id"]) for d in game["draft"]
            ]
            same = [tuple(r) for r in stored] == expected
            mismatches += 0 if same else 1
            typer.echo(
                f"  game {game['number']}: feed {len(expected)} actions, db {len(stored)}: "
                + ("match" if same else "MISMATCH")
            )
    log_mod.for_dir(settings.out_dir).event(
        "verify_finished", series_id=series, games=len(raw["games"]), mismatches=mismatches
    )
    typer.echo("Result: OK" if mismatches == 0 else f"Result: {mismatches} game(s) differ")
    if mismatches:
        raise typer.Exit(1)


@app.command()
def icons() -> None:
    """Cache champion squares from Riot Data Dragon in .data/icons (needs network once)."""
    settings = _settings(require_data=False)
    if not settings.grid_db.is_file():
        typer.echo("error: run `make ingest` first.", err=True)
        raise typer.Exit(2)
    try:
        report = icons_mod.download_icons(settings.grid_db, settings.out_dir / "icons")
    except (RuntimeError, ValueError, KeyError) as exc:
        typer.echo(f"error: {exc}. The app keeps working with monogram tiles.", err=True)
        raise typer.Exit(1) from exc
    log_mod.for_dir(settings.out_dir).event(
        "icons_finished",
        version=report.version,
        downloaded=report.downloaded,
        cached=report.cached,
        unmatched=len(report.unmatched),
        failed=len(report.failed),
    )
    typer.echo(
        f"Data Dragon {report.version}: {report.downloaded} downloaded, {report.cached} cached, "
        f"{len(report.unmatched)} unmatched, {len(report.failed)} failed"
    )
    for name in report.unmatched:
        typer.echo(f"  ! no Data Dragon match for {name} (monogram tile)", err=True)


def main() -> None:  # pragma: no cover - console entry
    sys.exit(app())

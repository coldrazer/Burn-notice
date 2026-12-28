"""The synthetic season must obey the rules the app enforces and never replace real data."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest
from typer.testing import CliRunner

from burn import doctor
from burn.cli import app
from burn.config import Settings
from burn.ingest import ingest, table_checksums
from burn.synth import CHAMPIONS, HANDLES, MARKER, OUR_TEAM_ID, ROLES, TEAMS, generate

from .synth import build_data_dir


@pytest.fixture
def opened() -> Iterator[list[sqlite3.Connection]]:
    """Connections the test opened; closed afterwards so none leak."""
    conns: list[sqlite3.Connection] = []
    yield conns
    for conn in conns:
        conn.close()


def _open(path: Path, opened: list[sqlite3.Connection]) -> sqlite3.Connection:
    opened.append(sqlite3.connect(path))
    return opened[-1]


def _build(root: Path, opened: list[sqlite3.Connection], seed: int = 7) -> sqlite3.Connection:
    generate(root / "source", series=36, seed=seed)
    settings = Settings(root / "source", root / "out", OUR_TEAM_ID)
    report = ingest(settings, jobs=1, progress=lambda _: None)
    assert report.failures == [] and report.skipped_games == []
    return _open(settings.grid_db, opened)


def test_season_obeys_draft_order_fearless_and_roles(
    tmp_path: Path, opened: list[sqlite3.Connection]
) -> None:
    conn = _build(tmp_path, opened)
    result = doctor.run(conn)
    assert not result.has_errors
    assert result.fearless_violations == [] and result.order_violations == []
    assert result.games_incomplete_draft == []
    # Every team-game fields one player per role.
    uneven = conn.execute(
        "SELECT COUNT(*) FROM (SELECT COUNT(DISTINCT role) r, COUNT(*) n FROM player_game "
        "GROUP BY game_id, team_id) WHERE r != 5 OR n != 5"
    ).fetchone()
    assert uneven == (0,)


def test_database_is_marked_synthetic_and_real_data_is_not(
    tmp_path: Path, opened: list[sqlite3.Connection]
) -> None:
    query = "SELECT value FROM build_info WHERE key = 'synthetic'"
    assert _build(tmp_path / "a", opened).execute(query).fetchone() == ("1",)
    real = Settings(build_data_dir(tmp_path / "b" / "data"), tmp_path / "b" / "out", "100")
    ingest(real, jobs=1, progress=lambda _: None)
    assert _open(real.grid_db, opened).execute(query).fetchone() == ("0",)


def test_same_seed_same_season(tmp_path: Path, opened: list[sqlite3.Connection]) -> None:
    first = table_checksums(_build(tmp_path / "a", opened))
    assert first == table_checksums(_build(tmp_path / "b", opened))
    assert first != table_checksums(_build(tmp_path / "c", opened, seed=8))


def test_names_are_unique_and_enough_for_a_long_series() -> None:
    assert len(set(HANDLES)) == len(HANDLES) >= len(TEAMS) * len(ROLES)
    # A best-of-five uses ten champions per role, plus bans.
    assert all(len(CHAMPIONS[r]) >= 20 for r in ROLES)


def test_cli_writes_a_season_but_never_over_other_data(tmp_path: Path) -> None:
    runner = CliRunner()
    out = tmp_path / "season"
    r = runner.invoke(app, ["synth", str(out), "--series", "12"])
    assert r.exit_code == 0 and "12 series" in r.output
    assert (out / MARKER).is_file()
    assert runner.invoke(app, ["synth", str(out), "--series", "12"]).exit_code == 0

    real = build_data_dir(tmp_path / "real")
    before = (real / "lol" / "series.csv").read_bytes()
    r = runner.invoke(app, ["synth", str(real)])
    assert r.exit_code == 2 and "other match data" in r.output
    assert (real / "lol" / "series.csv").read_bytes() == before

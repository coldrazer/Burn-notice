from __future__ import annotations

import json
import os
import sqlite3
import subprocess
from pathlib import Path

import pytest

from burn import doctor, scout
from burn.config import ConfigError, Settings, check_data_dir, read_dotenv
from burn.extract import extract_series
from burn.guard import check, check_history, install_hook, is_forbidden, looks_like_data
from burn.icons import download_icons, match, normalise
from burn.ingest import ingest
from burn.roles import best_assignment, infer_roles

from .synth import ALPHA, BRAVO, build_data_dir, game_state, write_feed


def _settings(tmp_path: Path, data: Path) -> Settings:
    return Settings(data_dir=data, out_dir=tmp_path / "out", our_team_id="100")


def _quiet(_: str) -> None:
    return None


def test_extract_uses_last_full_state_with_games(tmp_path: Path) -> None:
    data = build_data_dir(tmp_path / "data")
    series = extract_series(data / "lol" / "events_9001_grid.jsonl.zst", "9001")
    assert [g["number"] for g in series["games"]] == [1, 2]
    assert all(len(g["draft"]) == 20 for g in series["games"])
    assert series["best_of"] == 3
    assert series["games"][0]["teams"][0]["players"][0]["name"] == "Atop"


def test_extract_prefers_session_with_more_finished_games(tmp_path: Path) -> None:
    g1 = game_state(1, "g-1", ALPHA, BRAVO, ALPHA[0], ALPHA[0], 1)
    g2 = game_state(2, "g-2", BRAVO, ALPHA, ALPHA[0], BRAVO[0], 21)
    stub = game_state(1, "g-x", ALPHA, BRAVO, ALPHA[0], ALPHA[0], 41, finished=False)
    path = tmp_path / "two.jsonl.zst"
    write_feed(path, [[[g1, g2]], [[stub]]])
    series = extract_series(path, "9001")
    assert series["sessions"] == 2
    assert series["session_used"] == 1
    assert [g["id"] for g in series["games"]] == ["g-1", "g-2"]


def test_ingest_builds_database(tmp_path: Path) -> None:
    data = build_data_dir(tmp_path / "data")
    settings = _settings(tmp_path, data)
    report = ingest(settings, jobs=1, progress=_quiet)
    assert report.failures == []
    assert report.counts["game"] == 2
    assert report.counts["draft_action"] == 40
    conn = sqlite3.connect(settings.grid_db)
    rows = conn.execute(
        "SELECT game_number, blue_team_id, first_pick_team_id, winner_team_id FROM game "
        "ORDER BY game_number"
    ).fetchall()
    # Game 2: Alpha on red side but with first pick.
    assert rows == [(1, "100", "100", "100"), (2, "200", "100", "200")]
    names = {r[0] for r in conn.execute("SELECT name FROM player")}
    assert "Atop" in names and "Atop " not in names
    assert not settings.grid_db.with_suffix(".sqlite.tmp").exists()


def _checksums(db: Path) -> dict[str, str]:
    conn = sqlite3.connect(db)
    try:
        return {
            k: v
            for k, v in conn.execute("SELECT key, value FROM build_info")
            if k.startswith("checksum_")
        }
    finally:
        conn.close()


def test_ingest_is_idempotent_and_uses_cache(tmp_path: Path) -> None:
    data = build_data_dir(tmp_path / "data")
    settings = _settings(tmp_path, data)
    first = ingest(settings, jobs=1, progress=_quiet)
    sums_first = _checksums(settings.grid_db)
    second = ingest(settings, jobs=1, use_cache=False, progress=_quiet)
    assert first.counts == second.counts
    assert _checksums(settings.grid_db) == sums_first
    assert len(sums_first) == 8
    third = ingest(settings, jobs=1, progress=_quiet)
    assert third.cache_hits == 1


def test_schema_rejects_bad_rows(tmp_path: Path) -> None:
    data = build_data_dir(tmp_path / "data")
    settings = _settings(tmp_path, data)
    ingest(settings, jobs=1, progress=_quiet)
    conn = sqlite3.connect(settings.grid_db)
    conn.execute("PRAGMA foreign_keys = ON")
    bad = [
        "INSERT INTO draft_action VALUES ('g-1', 21, 'ban', '100', 'c001')",
        "INSERT INTO draft_action VALUES ('g-1', 1, 'ban', '100', 'c001')",
        "INSERT INTO draft_action VALUES ('g-1', 0, 'swap', '100', 'c001')",
        "INSERT INTO draft_action VALUES ('nope', 5, 'ban', '100', 'c001')",
        "UPDATE game SET winner_team_id = '999' WHERE id = 'g-1'",
        "UPDATE game SET red_team_id = blue_team_id WHERE id = 'g-1'",
        "UPDATE player_pool SET wins = games + 1",
        "UPDATE player_game SET role = 'carry'",
    ]
    for sql in bad:
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(sql)
    conn.close()


def test_doctor_clean_and_fearless_violation(tmp_path: Path) -> None:
    good = build_data_dir(tmp_path / "good")
    settings = _settings(tmp_path / "a", good)
    ingest(settings, jobs=1, progress=_quiet)
    result = doctor.run(sqlite3.connect(settings.grid_db))
    assert not result.has_errors
    assert result.first_pick_on_red == 1

    bad = build_data_dir(tmp_path / "bad", repeat_pick=True)
    settings_bad = _settings(tmp_path / "b", bad)
    ingest(settings_bad, jobs=1, progress=_quiet)
    result_bad = doctor.run(sqlite3.connect(settings_bad.grid_db))
    assert result_bad.has_errors
    assert len(result_bad.fearless_violations) == 1


def test_scout_report(tmp_path: Path) -> None:
    data = build_data_dir(tmp_path / "data")
    settings = _settings(tmp_path, data)
    ingest(settings, jobs=1, progress=_quiet)
    conn = sqlite3.connect(settings.grid_db)
    assert scout.resolve_team(conn, "alpha old") == ("100", "Alpha")
    report = scout.build(conn, "Bravo")
    assert report.games == 2 and report.wins == 1
    assert report.first_pick_games == 0
    assert all(c.of == 2 for c in report.bans_by)
    text = scout.render(report)
    assert "# Scouting: Bravo" in text and "of 2 games" in text
    with pytest.raises(scout.ScoutError):
        scout.build(conn, "Nobody")


def test_best_assignment_follows_champion_priors() -> None:
    probs = {
        "sup": {"top": 0.01, "jungle": 0.01, "mid": 0.01, "bot": 0.01, "support": 0.96},
        "top": {"top": 0.96, "jungle": 0.01, "mid": 0.01, "bot": 0.01, "support": 0.01},
    }
    roles = best_assignment(["sup", "x", "y", "z", "top"], probs)
    assert roles[0] == "support" and roles[4] == "top"


def test_infer_roles_fixes_shuffled_roster() -> None:
    rows: list[tuple[str, str, str, str, str | None]] = []
    order = ["top", "jungle", "mid", "bot", "support"]
    for g in range(20):  # canonical games teach the champion priors
        for i, role in enumerate(order):
            rows.append((f"g{g}", "t", f"p{g}{i}", role, f"{role}-champ"))
    # One game lists the support first and the top laner last.
    shuffled = ["support", "jungle", "mid", "bot", "top"]
    for i, role in enumerate(order):
        rows.append(("odd", "t", f"q{i}", role, f"{shuffled[i]}-champ"))
    assigned = infer_roles(rows)
    assert assigned[("odd", "q0")] == "support"
    assert assigned[("odd", "q4")] == "top"


@pytest.mark.parametrize(
    ("path", "forbidden"),
    [
        ("lol/events_1_grid.jsonl.zst", True),
        (".data/grid.sqlite", True),
        ("web/app.sqlite", True),
        ("meta/rosters.csv", True),
        ("x/stl-hackathon-2026-grid-starter/README.md", True),
        ("pipeline/src/burn/ingest.py", False),
        ("web/src/domain/fearless.ts", False),
    ],
)
def test_guard_patterns(path: str, forbidden: bool) -> None:
    assert is_forbidden(path) is forbidden


def test_config_errors(tmp_path: Path) -> None:
    with pytest.raises(ConfigError):
        check_data_dir(tmp_path)
    env = tmp_path / ".env"
    env.write_text('# comment\nSTL_DATA_DIR="/x/y"\nBAD LINE\n', encoding="utf-8")
    assert read_dotenv(env) == {"STL_DATA_DIR": "/x/y"}
    assert BRAVO[0] == "200"


def test_icon_matching_uses_names_not_file_guesses() -> None:
    ddragon = {
        "MonkeyKing": {"name": "Wukong", "image": {"full": "MonkeyKing.png"}},
        "Nunu": {"name": "Nunu & Willump", "image": {"full": "Nunu.png"}},
        "KSante": {"name": "K'Sante", "image": {"full": "KSante.png"}},
    }
    mapping, unmatched = match(
        [("1", "Wukong"), ("2", "Nunu & Willump"), ("3", "K'Sante"), ("4", "Newchamp")], ddragon
    )
    assert mapping == {"1": "MonkeyKing.png", "2": "Nunu.png", "3": "KSante.png"}
    assert unmatched == ["Newchamp"]
    assert normalise("Kai'Sa") == "kaisa"


def test_download_icons_offline_with_fake_getter(tmp_path: Path) -> None:
    import json as _json

    data = build_data_dir(tmp_path / "data")
    settings = _settings(tmp_path, data)
    ingest(settings, jobs=1, progress=_quiet)
    payload = {
        f"Champ{n:03d}": {"name": f"Champ{n:03d}", "image": {"full": f"C{n}.png"}}
        for n in range(1, 41)
    }

    def getter(url: str) -> bytes:
        if url.endswith("versions.json"):
            return b'["99.1.1"]'
        if url.endswith("champion.json"):
            return _json.dumps({"data": payload}).encode()
        return b"PNG"

    report = download_icons(settings.grid_db, tmp_path / "icons", getter=getter, progress=_quiet)
    assert report.version == "99.1.1"
    assert report.downloaded == 40 and report.unmatched == []
    again = download_icons(settings.grid_db, tmp_path / "icons", getter=getter, progress=_quiet)
    assert again.cached == 40 and again.downloaded == 0


def _git(repo: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True)


def _repo(tmp_path: Path) -> Path:
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q")
    _git(repo, "config", "user.email", "t@example.com")
    _git(repo, "config", "user.name", "t")
    (repo / "ok.py").write_text("print('ok')\n")
    _git(repo, "add", "ok.py")
    _git(repo, "commit", "-q", "-m", "init")
    return repo


def test_guard_sniffs_renamed_data() -> None:
    assert looks_like_data(b"SQLite format 3\x00...", "notes.txt")
    assert looks_like_data(b"\x28\xb5\x2f\xfd....", "backup.bin")
    feed = b'{"events":[{"seriesStateDelta":{},"includesFullState":false}]}'
    assert looks_like_data(feed, "dump.txt")
    assert not looks_like_data(feed, "src/extract.py")  # our code names the fields


def test_guard_blocks_staged_data_and_scans_history(tmp_path: Path) -> None:
    repo = _repo(tmp_path)
    (repo / "copy.txt").write_bytes(b"SQLite format 3\x00" + bytes(100))
    _git(repo, "add", "copy.txt")
    assert check(repo) == ["copy.txt (contents look like GRID data)"]
    _git(repo, "reset", "-q")
    (repo / "copy.txt").unlink()
    assert check(repo) == []
    (repo / "x.zst").write_bytes(b"x")
    _git(repo, "add", "x.zst")
    _git(repo, "commit", "-q", "--no-verify", "-m", "oops")
    _git(repo, "rm", "-q", "x.zst")
    _git(repo, "commit", "-q", "-m", "remove")
    assert check(repo) == []
    assert check_history(repo) == ["x.zst"]


def test_pre_commit_hook_blocks_zst_and_sqlite(tmp_path: Path) -> None:
    repo = _repo(tmp_path)
    hook = install_hook(repo)
    assert hook.is_file() and os.access(hook, os.X_OK)
    # Point the hook at this checkout's pipeline so it runs the real `burn guard`.
    hook.write_text(
        "#!/bin/sh\n"
        f'cd "{Path(__file__).resolve().parents[1]}" && '
        f'exec uv run --quiet burn guard --repo "{repo}"\n'
    )
    for name in ("feed.zst", "grid.sqlite"):
        (repo / name).write_bytes(b"data")
        _git(repo, "add", name)
        result = _git(repo, "commit", "-m", f"add {name}")
        assert result.returncode != 0, result.stdout + result.stderr
        assert name in result.stderr
        _git(repo, "reset", "-q")
        (repo / name).unlink()


def test_blank_champion_names_and_invalid_series(tmp_path: Path) -> None:
    data = build_data_dir(tmp_path / "data", blank_name=True, invalid=True)
    settings = _settings(tmp_path, data)
    report = ingest(settings, jobs=1, progress=_quiet)
    assert report.failures == []
    conn = sqlite3.connect(settings.grid_db)
    assert conn.execute("SELECT valid FROM series").fetchone() == (0,)
    # The blank-named draftable falls back to the champion list's name.
    assert conn.execute("SELECT name FROM champion WHERE id = 'c001'").fetchone() == ("Champ001",)
    missing = conn.execute("SELECT COUNT(*) FROM player_game WHERE champion_id IS NULL").fetchone()
    assert missing == (1,)
    result = doctor.run(conn)
    assert result.unknown_player_champions == 1 and not result.has_errors


class TestCli:
    """The `burn` commands end to end on synthetic data, including exit codes and run logs."""

    def _env(self, tmp_path: Path, data: Path) -> dict[str, str]:
        return {
            "STL_DATA_DIR": str(data),
            "BURN_DATA_DIR": str(tmp_path / "out"),
            "OUR_TEAM_ID": "100",
        }

    def test_ingest_doctor_scout_verify_and_log(self, tmp_path: Path) -> None:
        from typer.testing import CliRunner

        from burn.cli import app

        data = build_data_dir(tmp_path / "data")
        env = self._env(tmp_path, data)
        runner = CliRunner()
        r = runner.invoke(app, ["ingest", "--jobs", "1"], env=env)
        assert r.exit_code == 0, r.output
        assert "Built" in r.output and "draft_action" in r.output
        r = runner.invoke(app, ["doctor"], env=env)
        assert r.exit_code == 0 and "Result: OK" in r.output
        r = runner.invoke(app, ["scout", "Alpha"], env=env)
        assert r.exit_code == 0 and "# Scouting: Alpha" in r.output
        r = runner.invoke(app, ["scout", "Nobody"], env=env)
        assert r.exit_code == 1
        r = runner.invoke(app, ["scout", "x" * 81], env=env)
        assert r.exit_code == 2
        r = runner.invoke(app, ["verify", "9001"], env=env)
        assert r.exit_code == 0 and "Result: OK" in r.output
        r = runner.invoke(app, ["verify", "../etc"], env=env)
        assert r.exit_code == 2
        log_lines = (tmp_path / "out" / "logs" / "burn.jsonl").read_text().splitlines()
        events = [json.loads(line)["event"] for line in log_lines]
        assert events[:2] == ["ingest_started", "ingest_finished"]
        assert "doctor_finished" in events and "verify_finished" in events
        assert len({json.loads(line)["run_id"] for line in log_lines}) == 1

    def test_doctor_fails_on_fearless_violation(self, tmp_path: Path) -> None:
        from typer.testing import CliRunner

        from burn.cli import app

        data = build_data_dir(tmp_path / "data", repeat_pick=True)
        env = self._env(tmp_path, data)
        runner = CliRunner()
        assert runner.invoke(app, ["ingest", "--jobs", "1"], env=env).exit_code == 0
        r = runner.invoke(app, ["doctor"], env=env)
        assert r.exit_code == 1 and "picked in games" in r.output

    def test_missing_data_and_database_give_clear_errors(self, tmp_path: Path) -> None:
        from typer.testing import CliRunner

        from burn.cli import app

        env = {"STL_DATA_DIR": str(tmp_path / "missing"), "BURN_DATA_DIR": str(tmp_path / "out")}
        runner = CliRunner()
        r = runner.invoke(app, ["ingest"], env=env)
        assert r.exit_code == 2 and "GRID data not found" in r.output
        r = runner.invoke(app, ["doctor"], env=env)
        assert r.exit_code == 2 and "make ingest" in r.output
        r = runner.invoke(app, ["ingest"], env={**env, "OUR_TEAM_ID": "abc"})
        assert r.exit_code == 2 and "OUR_TEAM_ID" in r.output

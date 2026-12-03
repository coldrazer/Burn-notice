"""Audit grid.sqlite: data gaps, the pro draft order and hard Fearless.

The draft order is checked relative to the *first-pick team* (the team that makes the
first pick), not blue side: since 2025 the team with side choice can take first pick on
red side, so side and draft order are independent.
"""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from dataclasses import dataclass, field

# F = first-pick team, S = the other team. Index i is draft seq i + 1.
ORDER = "FSFSFS" + "FSSFFS" + "SFSF" + "SFFS"
KINDS = ("ban",) * 6 + ("pick",) * 6 + ("ban",) * 4 + ("pick",) * 4


@dataclass
class DoctorResult:
    info: dict[str, str] = field(default_factory=dict)
    invalid_series: int = 0
    games: int = 0
    games_incomplete_draft: list[tuple[str, str, int]] = field(default_factory=list)
    order_checked: int = 0
    order_violations: list[tuple[str, int, str]] = field(default_factory=list)
    multi_game_series: int = 0
    fearless_violations: list[tuple[str, str, list[int]]] = field(default_factory=list)
    first_pick_on_blue: int = 0
    first_pick_on_red: int = 0
    unknown_player_champions: int = 0
    series_failed: list[list[str]] = field(default_factory=list)

    @property
    def order_error(self) -> bool:
        # GRID records a handful of drafts with two actions swapped. More than 1% of games
        # out of order would mean our side/first-pick mapping is wrong, not the data.
        return self.order_checked > 0 and len(self.order_violations) > 0.01 * self.order_checked

    @property
    def has_errors(self) -> bool:
        return bool(self.fearless_violations) or self.order_error


def run(conn: sqlite3.Connection) -> DoctorResult:
    r = DoctorResult()
    r.info = {row[0]: row[1] for row in conn.execute("SELECT key, value FROM build_info")}
    r.series_failed = json.loads(r.info.get("series_failed", "[]"))
    r.invalid_series = int(
        conn.execute("SELECT COUNT(*) FROM series WHERE valid = 0").fetchone()[0]
    )
    r.games = int(conn.execute("SELECT COUNT(*) FROM game").fetchone()[0])

    actions: dict[str, list[tuple[int, str, str, str]]] = defaultdict(list)
    for game_id, seq, kind, team_id, champ in conn.execute(
        "SELECT game_id, seq, kind, team_id, champion_id FROM draft_action ORDER BY game_id, seq"
    ):
        actions[game_id].append((seq, kind, team_id, champ))

    games = conn.execute(
        "SELECT g.id, g.series_id, g.game_number, g.blue_team_id, g.first_pick_team_id "
        "FROM game g ORDER BY g.series_id, g.game_number"
    ).fetchall()
    series_picks: dict[str, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    series_games: dict[str, int] = defaultdict(int)
    for game_id, series_id, number, blue, first_pick in games:
        acts = actions.get(game_id, [])
        series_games[series_id] += 1
        if len(acts) != 20:
            r.games_incomplete_draft.append((series_id, game_id, len(acts)))
        if first_pick is not None:
            if first_pick == blue:
                r.first_pick_on_blue += 1
            else:
                r.first_pick_on_red += 1
        if len(acts) == 20 and first_pick is not None:
            r.order_checked += 1
            for seq, kind, team_id, _ in acts:
                expected_first = ORDER[seq - 1] == "F"
                if (team_id == first_pick) != expected_first or kind != KINDS[seq - 1]:
                    r.order_violations.append((game_id, seq, f"{kind} by {team_id}"))
                    break
        for _, kind, _, champ in acts:
            if kind == "pick":
                series_picks[series_id][champ].append(number)

    names = dict(conn.execute("SELECT id, name FROM champion").fetchall())
    for series_id, count in series_games.items():
        if count < 2:
            continue
        r.multi_game_series += 1
        for champ, numbers in series_picks[series_id].items():
            if len(set(numbers)) > 1:
                r.fearless_violations.append((series_id, names.get(champ, champ), numbers))

    r.unknown_player_champions = int(
        conn.execute("SELECT COUNT(*) FROM player_game WHERE champion_id IS NULL").fetchone()[0]
    )
    return r


def render(r: DoctorResult) -> str:
    lines = [
        "# burn doctor",
        "",
        f"Built {r.info.get('built_at', '?')} from data commit "
        f"{r.info.get('source_commit', '?')[:12]}; data as of {r.info.get('data_as_of', '?')}.",
        "",
        f"- series: {r.info.get('count_series', '?')} ({r.invalid_series} marked invalid by GRID)",
        f"- games: {r.games}; draft actions: {r.info.get('count_draft_action', '?')}",
        f"- feeds that failed to extract: {len(r.series_failed)}",
        f"- games without exactly 20 draft actions: {len(r.games_incomplete_draft)}",
        f"- player-games with no champion: {r.unknown_player_champions}",
        f"- first pick taken on blue side: {r.first_pick_on_blue}, on red side: "
        f"{r.first_pick_on_red}",
        f"- draft order (relative to first-pick team): {r.order_checked} games checked, "
        f"{len(r.order_violations)} out of order (recording anomalies; error above 1%)",
        f"- hard Fearless: {r.multi_game_series} multi-game series checked, "
        f"{len(r.fearless_violations)} with a champion picked twice",
    ]
    for series_id, error in r.series_failed[:10]:
        lines.append(f"  ! failed series {series_id}: {error}")
    for series_id, game_id, count in r.games_incomplete_draft[:10]:
        lines.append(f"  ! series {series_id} game {game_id[:8]} has {count} draft actions")
    for game_id, seq, what in r.order_violations[:10]:
        lines.append(f"  ! order: game {game_id[:8]} seq {seq}: {what}")
    for series_id, champ, numbers in r.fearless_violations[:10]:
        lines.append(f"  ! fearless: series {series_id}: {champ} picked in games {numbers}")
    lines.append("")
    lines.append("Result: " + ("ERRORS FOUND" if r.has_errors else "OK"))
    return "\n".join(lines)

"""`burn scout TEAM`: a Markdown scouting report straight from grid.sqlite.

Every rate carries its sample ("banned in 23 of 31 games") so a coach can judge it.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from dataclasses import dataclass, field


class ScoutError(Exception):
    pass


@dataclass
class Count:
    name: str
    hits: int
    of: int


@dataclass
class BucketBan:
    name: str
    early_hits: int
    early_of: int
    late_hits: int
    late_of: int


@dataclass
class RosterEntry:
    role: str
    name: str
    top: list[tuple[str, int, int]]  # champion, games, wins


@dataclass
class ScoutReport:
    team_id: str
    team_name: str
    games: int
    wins: int
    first_game: str
    last_game: str
    events: list[str]
    bans_by: list[Count] = field(default_factory=list)
    bans_against: list[Count] = field(default_factory=list)
    first_picks: list[Count] = field(default_factory=list)
    first_pick_games: int = 0
    bucket_bans: list[BucketBan] = field(default_factory=list)
    roster: list[RosterEntry] = field(default_factory=list)


def resolve_team(conn: sqlite3.Connection, query: str) -> tuple[str, str]:
    q = query.strip()
    row = conn.execute("SELECT id, name FROM team WHERE id = ?", (q,)).fetchone()
    if row:
        return str(row[0]), str(row[1])
    rows = conn.execute(
        "SELECT t.id, t.name, t.other_names, COUNT(g.id) AS n FROM team t "
        "JOIN game g ON t.id IN (g.blue_team_id, g.red_team_id) GROUP BY t.id"
    ).fetchall()
    low = q.lower()
    exact = [
        r
        for r in rows
        if r[1].lower() == low or low in [n.strip().lower() for n in r[2].split(";") if n.strip()]
    ]
    if exact:
        best = max(exact, key=lambda r: r[3])
        return str(best[0]), str(best[1])
    partial = [r for r in rows if low in r[1].lower() or low in r[2].lower()]
    if len(partial) == 1:
        return str(partial[0][0]), str(partial[0][1])
    if partial:
        options = ", ".join(sorted(r[1] for r in partial)[:8])
        raise ScoutError(f"'{query}' matches several teams: {options}")
    raise ScoutError(f"no team matches '{query}'")


def build(
    conn: sqlite3.Connection, query: str, *, last: int | None = None, event: str | None = None
) -> ScoutReport:
    team_id, team_name = resolve_team(conn, query)
    sql = (
        "SELECT g.id, g.game_number, g.started_at, g.first_pick_team_id, g.winner_team_id, "
        "s.event FROM game g JOIN series s ON s.id = g.series_id "
        "WHERE g.finished = 1 AND ? IN (g.blue_team_id, g.red_team_id)"
    )
    params: list[object] = [team_id]
    if event:
        sql += " AND s.event LIKE ?"
        params.append(f"%{event}%")
    sql += " ORDER BY g.started_at DESC"
    if last:
        sql += " LIMIT ?"
        params.append(last)
    games = conn.execute(sql, params).fetchall()
    if not games:
        raise ScoutError(f"{team_name} has no finished games for these filters")

    game_ids = [g[0] for g in games]
    number = {g[0]: int(g[1]) for g in games}
    names = dict(conn.execute("SELECT id, name FROM champion").fetchall())
    marks = ",".join("?" * len(game_ids))
    actions = conn.execute(
        f"SELECT game_id, seq, kind, team_id, champion_id FROM draft_action "
        f"WHERE game_id IN ({marks})",
        game_ids,
    ).fetchall()

    n = len(games)
    early_games = sum(1 for g in game_ids if number[g] <= 2)
    late_games = n - early_games
    bans_by: Counter[str] = Counter()
    bans_against: Counter[str] = Counter()
    early: Counter[str] = Counter()
    late: Counter[str] = Counter()
    first_picks: Counter[str] = Counter()
    fp_games = {g[0] for g in games if g[3] == team_id}
    # The first pick is the earliest pick of the game: seq 7 in a complete draft, but GRID
    # dropped an action in a few drafts, shifting every later seq.
    first_pick_of: dict[str, tuple[int, str, str]] = {}
    for game_id, seq, kind, drafter, champ in actions:
        if kind == "ban":
            if drafter == team_id:
                bans_by[champ] += 1
                (early if number[game_id] <= 2 else late)[champ] += 1
            else:
                bans_against[champ] += 1
        else:
            seen = first_pick_of.get(game_id)
            if seen is None or seq < seen[0]:
                first_pick_of[game_id] = (seq, drafter, champ)
    for game_id, (_, drafter, champ) in first_pick_of.items():
        if drafter == team_id and game_id in fp_games:
            first_picks[champ] += 1

    report = ScoutReport(
        team_id=team_id,
        team_name=team_name,
        games=n,
        wins=sum(1 for g in games if g[4] == team_id),
        first_game=str(games[-1][2] or "")[:10],
        last_game=str(games[0][2] or "")[:10],
        events=sorted({str(g[5]) for g in games}),
        first_pick_games=len(fp_games),
    )
    report.bans_by = [Count(names.get(c, c), k, n) for c, k in bans_by.most_common(10)]
    report.bans_against = [Count(names.get(c, c), k, n) for c, k in bans_against.most_common(5)]
    report.first_picks = [
        Count(names.get(c, c), k, len(fp_games)) for c, k in first_picks.most_common(5)
    ]
    for champ, _ in bans_by.most_common(8):
        report.bucket_bans.append(
            BucketBan(names.get(champ, champ), early[champ], early_games, late[champ], late_games)
        )

    latest = games[0][0]
    roster = conn.execute(
        "SELECT pg.player_id, p.name, pg.role FROM player_game pg JOIN player p "
        "ON p.id = pg.player_id WHERE pg.game_id = ? AND pg.team_id = ?",
        (latest, team_id),
    ).fetchall()
    order = {"top": 0, "jungle": 1, "mid": 2, "bot": 3, "support": 4}
    for player_id, player_name, role in sorted(roster, key=lambda r: order.get(r[2], 9)):
        top = conn.execute(
            "SELECT c.name, pp.games, pp.wins FROM player_pool pp JOIN champion c "
            "ON c.id = pp.champion_id WHERE pp.player_id = ? "
            "ORDER BY pp.games DESC, pp.wins DESC LIMIT 5",
            (player_id,),
        ).fetchall()
        report.roster.append(
            RosterEntry(role, str(player_name), [(str(a), int(b), int(c)) for a, b, c in top])
        )
    return report


def _pct(hits: int, of: int) -> str:
    return f"{round(100 * hits / of)}%" if of else "-"


def render(r: ScoutReport) -> str:
    out = [
        f"# Scouting: {r.team_name}",
        "",
        f"{r.games} games ({r.wins}-{r.games - r.wins}), {r.first_game} to {r.last_game}. "
        f"Events: {'; '.join(r.events)}.",
        "",
        "## Bans they make",
        "",
        "| Champion | Banned | Rate |",
        "| --- | --- | --- |",
    ]
    out += [f"| {c.name} | {c.hits} of {c.of} games | {_pct(c.hits, c.of)} |" for c in r.bans_by]
    out += ["", "## Bans against them", "", "| Champion | Banned | Rate |", "| --- | --- | --- |"]
    out += [
        f"| {c.name} | {c.hits} of {c.of} games | {_pct(c.hits, c.of)} |" for c in r.bans_against
    ]
    out += [
        "",
        f"## First picks (they had first pick in {r.first_pick_games} games)",
        "",
        "| Champion | Picked first | Rate |",
        "| --- | --- | --- |",
    ]
    out += [f"| {c.name} | {c.hits} of {c.of} | {_pct(c.hits, c.of)} |" for c in r.first_picks]
    out += [
        "",
        "## How their bans shift late in a series",
        "",
        "| Champion | Games 1-2 | Games 3-5 |",
        "| --- | --- | --- |",
    ]
    out += [
        f"| {b.name} | {b.early_hits} of {b.early_of} ({_pct(b.early_hits, b.early_of)}) | "
        f"{b.late_hits} of {b.late_of} ({_pct(b.late_hits, b.late_of)}) |"
        for b in r.bucket_bans
    ]
    out += ["", "## Current roster and most-played champions", ""]
    for p in r.roster:
        pool = ", ".join(f"{c} ({g} games, {w} wins)" for c, g, w in p.top) or "no data"
        out.append(f"- **{p.role}** {p.name}: {pool}")
    return "\n".join(out) + "\n"

"""Generate a synthetic season in the GRID starter repo's file layout.

The licensed match data can't be published, so the public demo, screenshots and benchmarks
run on this instead. Teams, players, tournaments and every result are invented; champion
names are real, but which player likes which champion, who won and what got banned comes
from a seeded random generator and says nothing about real play.

The output goes through the same `burn ingest` as the real data. A `SYNTHETIC` marker file
makes ingest record `synthetic = 1` in `build_info`, and the web app shows a notice on every
page, so a screenshot of synthetic data can't be mistaken for the real thing.

The generator respects the rules the app enforces: the 20-step pro draft order relative to
the first-pick team, hard Fearless across a series, and one player per role.
"""

from __future__ import annotations

import csv
import json
import random
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import zstandard

MARKER = "SYNTHETIC"
OUR_TEAM_ID = "900001"
DEFAULT_SEED = 7
DEFAULT_SERIES = 240
ROLES = ("top", "jungle", "mid", "bot", "support")
FIRST_PICK_ORDER = "FSFSFS" + "FSSFFS" + "SFSF" + "SFFS"
KINDS = ("ban",) * 6 + ("pick",) * 6 + ("ban",) * 4 + ("pick",) * 4
NAMESPACE = uuid.UUID("6f1d1a52-7c0e-4b7c-9d55-0b0a5c1e7a11")

CHAMPIONS: dict[str, tuple[str, ...]] = {
    "top": (
        "Aatrox", "Ambessa", "Camille", "Gnar", "Gragas", "Gwen", "Jax", "Jayce", "K'Sante",
        "Kennen", "Kled", "Malphite", "Mordekaiser", "Olaf", "Ornn", "Renekton", "Rumble",
        "Shen", "Sion", "Urgot", "Volibear", "Yorick",
    ),
    "jungle": (
        "Amumu", "Bel'Veth", "Brand", "Diana", "Elise", "Graves", "Hecarim", "Ivern",
        "Jarvan IV", "Kindred", "Lee Sin", "Lillia", "Maokai", "Naafiri", "Nidalee",
        "Nocturne", "Pantheon", "Sejuani", "Skarner", "Vi", "Viego", "Wukong", "Xin Zhao",
        "Zac",
    ),
    "mid": (
        "Ahri", "Akali", "Anivia", "Annie", "Aurelion Sol", "Aurora", "Azir", "Cassiopeia",
        "Corki", "Galio", "Hwei", "LeBlanc", "Lissandra", "Mel", "Orianna", "Ryze", "Swain",
        "Sylas", "Syndra", "Taliyah", "Twisted Fate", "Viktor", "Yone", "Zoe",
    ),
    "bot": (
        "Aphelios", "Ashe", "Caitlyn", "Draven", "Ezreal", "Jhin", "Jinx", "Kai'Sa",
        "Kalista", "Kog'Maw", "Lucian", "Miss Fortune", "Samira", "Senna", "Sivir",
        "Smolder", "Tristana", "Varus", "Xayah", "Yunara", "Zeri", "Ziggs",
    ),
    "support": (
        "Alistar", "Bard", "Blitzcrank", "Braum", "Janna", "Karma", "Leona", "Lulu", "Milio",
        "Morgana", "Nami", "Nautilus", "Neeko", "Poppy", "Pyke", "Rakan", "Rell", "Renata Glasc",
        "Seraphine", "Soraka", "Tahm Kench", "Taric", "Thresh", "Zilean",
    ),
}  # fmt: skip

TEAMS: tuple[tuple[str, str, float], ...] = (
    # id, name, strength (used only to tilt the coin)
    (OUR_TEAM_ID, "Harbor Lanterns", 0.62),
    ("900002", "Quartz Union", 0.66),
    ("900003", "Saltmarsh Kites", 0.55),
    ("900004", "Ironwood Assembly", 0.58),
    ("900005", "Tinplate Seven", 0.47),
    ("900006", "Low Tide Society", 0.50),
    ("900007", "Granite Choir", 0.44),
    ("900008", "Copperline Nine", 0.52),
    ("900009", "Fernhollow", 0.41),
    ("900010", "Midwinter Post", 0.48),
)

HANDLES = (
    "Brambly", "Tinderfox", "Marrowbit", "Quillon", "Osprey9", "Dovetail", "Lintrap", "Cobbler",
    "Hexnut", "Saffrin", "Moorhen", "Gristmill", "Wickett", "Palisade", "Tamarisk", "Ledgerline",
    "Fogbank", "Ratchety", "Pumice", "Windrow", "Thimblerig", "Sorrelle", "Bulkhead", "Mothwing",
    "Kettleby", "Driftless", "Spindrel", "Ploverine", "Candlewax", "Oxbowl", "Farthing", "Ninepins",
    "Trellisk", "Gantry", "Bellweather", "Sandpipe", "Umberly", "Cogsworthy", "Lanyard", "Hickoree",
    "Marlinspike", "Peatmoss", "Rookery", "Sallowtail", "Tidewrack", "Vellumist", "Whinstone",
    "Yarrowby", "Zincotype", "Dormouse7",
)  # fmt: skip

EVENTS: tuple[tuple[str, str, int, int], ...] = (
    # event, first day, number of days, best-of
    ("Demo League - Spring 2025", "2025-02-01", 75, 3),
    ("Demo League - Summer 2025", "2025-06-05", 80, 3),
    ("Demo Cup - Autumn 2025", "2025-10-03", 35, 5),
    ("Demo League - Spring 2026", "2026-01-24", 80, 3),
    ("Demo League - Summer 2026", "2026-05-28", 80, 3),
    ("Demo Cup - Autumn 2026", "2026-09-18", 45, 5),
)


@dataclass
class Player:
    id: str
    name: str
    role: str
    pool: dict[str, float] = field(default_factory=dict)  # champion name -> appetite


@dataclass
class Team:
    id: str
    name: str
    strength: float
    players: list[Player]


@dataclass(frozen=True)
class SynthReport:
    root: Path
    series: int
    games: int
    draft_actions: int


def champion_id(name: str) -> str:
    return str(uuid.uuid5(NAMESPACE, name))


def _teams(rng: random.Random) -> list[Team]:
    handles = list(HANDLES)
    rng.shuffle(handles)
    # A shared "meta": every role has champions most players like, so pools overlap across
    # teams the way they do in a real league, and a pick can cost both sides something.
    meta = {c: rng.lognormvariate(0, 0.9) for role in ROLES for c in CHAMPIONS[role]}
    out: list[Team] = []
    for t, (tid, name, strength) in enumerate(TEAMS):
        players: list[Player] = []
        for slot, role in enumerate(ROLES):
            liking = {c: meta[c] * rng.lognormvariate(0, 0.8) for c in CHAMPIONS[role]}
            ranked = sorted(liking, key=lambda c: -liking[c])[: rng.randint(9, 15)]
            # Some players lean on two or three champions, others spread their games: that
            # difference is what Pool Pressure and the Burn List are there to show.
            steepness = rng.uniform(0.5, 1.4)
            pool = {c: 1 / (i + 1) ** steepness for i, c in enumerate(ranked)}
            players.append(Player(f"{910000 + t * 10 + slot}", handles[t * 5 + slot], role, pool))
        out.append(Team(tid, name, strength, players))
    return out


def _weighted(rng: random.Random, options: Sequence[tuple[str, float]]) -> str:
    names = [o[0] for o in options]
    return rng.choices(names, weights=[o[1] for o in options], k=1)[0]


def _draft(
    rng: random.Random, first: Team, second: Team, locked: set[str]
) -> tuple[list[tuple[int, str, str, str]], dict[str, str], float]:
    """One legal 20-step draft. Returns (seq, kind, team id, champion), each player's champion,
    and how much more comfortable `first` ended up."""
    gone: set[str] = set(locked)
    actions: list[tuple[int, str, str, str]] = []
    champion_of: dict[str, str] = {}
    comfort = {first.id: 0.0, second.id: 0.0}
    open_players = {t.id: list(t.players) for t in (first, second)}
    for i, who in enumerate(FIRST_PICK_ORDER):
        team, other = (first, second) if who == "F" else (second, first)
        if KINDS[i] == "ban":
            targets = [
                (c, w) for p in open_players[other.id] for c, w in p.pool.items() if c not in gone
            ]
            champ = _weighted(rng, targets)
        else:
            choices: list[tuple[Player, str, float]] = []
            for p in open_players[team.id]:
                known = [(c, w) for c, w in p.pool.items() if c not in gone]
                spare = [(c, 0.02) for c in CHAMPIONS[p.role] if c not in gone and c not in p.pool]
                choices += [(p, c, w) for c, w in (known or spare)]
            index = rng.choices(range(len(choices)), weights=[c[2] for c in choices], k=1)[0]
            player, champ, weight = choices[index]
            open_players[team.id].remove(player)
            champion_of[player.id] = champ
            comfort[team.id] += weight
        gone.add(champ)
        actions.append((i + 1, KINDS[i], team.id, champ))
    return actions, champion_of, comfort[first.id] - comfort[second.id]


def _game_state(
    game_id: str,
    number: int,
    started: datetime,
    blue: Team,
    red: Team,
    winner: Team,
    actions: list[tuple[int, str, str, str]],
    champion_of: dict[str, str],
) -> dict[str, Any]:
    return {
        "id": game_id,
        "sequenceNumber": number,
        "finished": True,
        "startedAt": _iso(started, millis=True),
        "teams": [
            {
                "id": team.id,
                "name": team.name,
                "side": side,
                "won": team is winner,
                "players": [
                    {
                        "id": p.id,
                        "name": p.name,
                        "roles": [],
                        "character": {
                            "id": champion_id(champion_of[p.id]),
                            "name": champion_of[p.id],
                        },
                    }
                    for p in team.players
                ],
            }
            for team, side in ((blue, "blue"), (red, "red"))
        ],
        "draftActions": [
            {
                "id": f"draft-action-{seq}",
                "sequenceNumber": seq,
                "type": kind,
                "drafter": {"id": team_id, "type": "team"},
                "draftable": {"id": champion_id(champ), "type": "character", "name": champ},
            }
            for seq, kind, team_id, champ in actions
        ],
    }


def _iso(at: datetime, *, millis: bool = False) -> str:
    return at.strftime("%Y-%m-%dT%H:%M:%S") + (".000Z" if millis else "Z")


def _feed(series_id: str, best_of: int, games: list[dict[str, Any]]) -> bytes:
    def line(seq: int, events: list[dict[str, Any]]) -> bytes:
        envelope = {
            "id": f"{series_id}-{seq}",
            "seriesId": series_id,
            "sequenceNumber": seq,
            "events": events,
        }
        return json.dumps(envelope, separators=(",", ":")).encode() + b"\n"

    lines = [line(1, [{"id": "s", "type": "grid-started-feed", "includesFullState": False}])]
    for n in range(1, len(games) + 1):
        state = {
            "id": series_id,
            "format": f"best-of-{best_of}",
            "valid": True,
            "games": games[:n],
        }
        event = {
            "id": f"end-{n}",
            "type": "series-ended-game",
            "seriesState": state,
            "includesFullState": True,
        }
        lines.append(line(n + 1, [event]))
    return zstandard.ZstdCompressor().compress(b"".join(lines))


def _write_csv(path: Path, header: list[str], rows: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(header)
        writer.writerows(rows)


def generate(root: Path, *, series: int = DEFAULT_SERIES, seed: int = DEFAULT_SEED) -> SynthReport:
    """Write a synthetic data directory. The same seed and size give the same season."""
    rng = random.Random(seed)
    teams = _teams(rng)
    (root / "lol").mkdir(parents=True, exist_ok=True)
    for old in (root / "lol").glob("events_*_grid.jsonl.zst"):
        old.unlink()

    series_rows: list[list[str]] = []
    game_rows: list[list[str]] = []
    n_games = n_actions = 0
    for index in range(series):
        # Spread the series evenly over the events, and over the days of each event.
        position = index * len(EVENTS) / series
        event, first_day, days, best_of = EVENTS[int(position)]
        day = days * (position - int(position))
        start = datetime.fromisoformat(first_day).replace(tzinfo=UTC) + timedelta(
            days=int(day), hours=17 + 3 * (index % 2)
        )
        # Our team plays more often than the rest, so its pages have something to show.
        if index % 4 == 0:
            a, b = teams[0], rng.choice(teams[1:])
        else:
            a, b = rng.sample(teams, 2)
        series_id = str(9_000_001 + index)
        need = best_of // 2 + 1
        wins = {a.id: 0, b.id: 0}
        locked: set[str] = set()
        games: list[dict[str, Any]] = []
        loser: Team | None = None
        while max(wins.values()) < need:
            number = len(games) + 1
            chooser = loser or rng.choice((a, b))  # the loser picks side or first pick
            other = b if chooser is a else a
            blue, red = (chooser, other) if rng.random() < 0.8 else (other, chooser)
            first, second = (blue, red) if rng.random() < 0.85 else (red, blue)
            actions, champion_of, edge = _draft(rng, first, second, locked)
            locked |= {champ for _, kind, _, champ in actions if kind == "pick"}
            odds = 0.5 + (first.strength - second.strength) + 0.05 * edge
            winner = first if rng.random() < min(0.9, max(0.1, odds)) else second
            loser = second if winner is first else first
            wins[winner.id] += 1
            game_id = str(uuid.uuid5(NAMESPACE, f"{seed}:{series_id}:{number}"))
            at = start + timedelta(minutes=50 * (number - 1))
            games.append(_game_state(game_id, number, at, blue, red, winner, actions, champion_of))
            patch = f"{at.year - 2010}.{(at.timetuple().tm_yday - 1) // 15 + 1}"
            game_rows.append(["lol", series_id, game_id, str(number), "Demo Rift", patch, _iso(at)])
            n_actions += len(actions)
        n_games += len(games)
        name = f"events_{series_id}_grid.jsonl.zst"
        (root / "lol" / name).write_bytes(_feed(series_id, best_of, games))
        series_rows.append(
            [series_id, event, "Main", _iso(start), f"{a.name} vs {b.name}", f"lol/{name}"]
        )

    _write_csv(
        root / "lol" / "series.csv",
        ["series_id", "event", "stage", "scheduled_start", "teams", "file"],
        series_rows,
    )
    meta = root / "meta"
    _write_csv(
        meta / "games.csv",
        ["title", "series_id", "game_id", "game_number", "map", "patch", "started_at"],
        game_rows,
    )
    _write_csv(
        meta / "teams.csv",
        ["title", "team_id", "name", "other_names"],
        [["lol", t.id, t.name, ""] for t in teams],
    )
    _write_csv(
        meta / "players.csv",
        ["title", "player_id", "name"],
        [["lol", p.id, p.name] for t in teams for p in t.players],
    )
    _write_csv(
        meta / "characters.csv",
        ["title", "character_id", "name"],
        [["lol", champion_id(c), c] for c in sorted({c for r in CHAMPIONS.values() for c in r})],
    )
    _write_csv(
        meta / "rosters.csv",
        ["title", "series_id", "game_id", "player_id", "character_id"],
        [],
    )
    (root / MARKER).write_text(
        "Synthetic data from `burn synth`. Invented teams, players and results.\n",
        encoding="utf-8",
    )
    return SynthReport(root=root, series=series, games=n_games, draft_actions=n_actions)

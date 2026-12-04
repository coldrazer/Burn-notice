"""Build a tiny synthetic GRID data directory for tests.

Nothing here comes from the licensed data: names, ids and champions are invented, and
everything is written to a pytest temp dir.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

import zstandard

ORDER = "FSFSFS" + "FSSFFS" + "SFSF" + "SFFS"
KINDS = ("ban",) * 6 + ("pick",) * 6 + ("ban",) * 4 + ("pick",) * 4

ALPHA = ("100", "Alpha")
BRAVO = ("200", "Bravo")
ALPHA_PLAYERS = [("a1", "Atop"), ("a2", "Ajg"), ("a3", "Amid"), ("a4", "Abot"), ("a5", "Asup")]
BRAVO_PLAYERS = [("b1", "Btop"), ("b2", "Bjg"), ("b3", "Bmid"), ("b4", "Bbot"), ("b5", "Bsup")]


def champ(n: int) -> tuple[str, str]:
    return (f"c{n:03d}", f"Champ{n:03d}")


def draft(first_id: str, second_id: str, offset: int) -> list[dict[str, Any]]:
    actions = []
    for i in range(20):
        cid, name = champ(offset + i)
        team = first_id if ORDER[i] == "F" else second_id
        actions.append(
            {
                "id": f"draft-action-{i + 1}",
                "sequenceNumber": i + 1,
                "type": KINDS[i],
                "drafter": {"id": team, "type": "team"},
                "draftable": {"id": cid, "type": "character", "name": name},
            }
        )
    return actions


def picks_for(actions: list[dict[str, Any]], team_id: str) -> list[dict[str, str]]:
    return [
        a["draftable"] for a in actions if a["type"] == "pick" and a["drafter"]["id"] == team_id
    ]


def game_state(
    number: int,
    game_id: str,
    blue: tuple[str, str],
    red: tuple[str, str],
    first: str,
    winner: str,
    offset: int,
    *,
    finished: bool = True,
) -> dict[str, Any]:
    second = red[0] if first == blue[0] else blue[0]
    actions = draft(first, second, offset)
    teams = []
    for (tid, tname), side, roster in (
        (blue, "blue", ALPHA_PLAYERS if blue == ALPHA else BRAVO_PLAYERS),
        (red, "red", ALPHA_PLAYERS if red == ALPHA else BRAVO_PLAYERS),
    ):
        champs = picks_for(actions, tid)
        teams.append(
            {
                "id": tid,
                "name": tname,
                "side": side,
                "won": finished and tid == winner,
                "players": [
                    {
                        "id": pid,
                        "name": pname + " ",
                        "roles": [],
                        "character": {"id": champs[i]["id"], "name": champs[i]["name"]},
                    }
                    for i, (pid, pname) in enumerate(roster)
                ],
            }
        )
    return {
        "id": game_id,
        "sequenceNumber": number,
        "finished": finished,
        "startedAt": f"2026-03-0{number}T10:00:00.000Z",
        "teams": teams,
        "draftActions": actions,
    }


def envelope(seq: int, events: list[dict[str, Any]]) -> bytes:
    env = {
        "id": f"env-{seq}",
        "correlationId": "x",
        "occurredAt": "2026-03-01T10:00:00.000Z",
        "seriesId": "9001",
        "sequenceNumber": seq,
        "events": events,
    }
    return json.dumps(env, separators=(",", ":")).encode() + b"\n"


def full_event(event_type: str, games: list[dict[str, Any]], valid: bool = True) -> dict[str, Any]:
    return {
        "id": event_type,
        "type": event_type,
        "actor": {"type": "series", "id": "9001"},
        "action": "x",
        "target": {"type": "series", "id": "9001"},
        "seriesState": {"id": "9001", "format": "best-of-3", "valid": valid, "games": games},
        "seriesStateDelta": {},
        "includesFullState": True,
    }


def write_feed(path: Path, sessions: list[list[list[dict[str, Any]]]], valid: bool = True) -> None:
    """Each session is a list of full states to emit in order; each full state is the
    list of games it holds."""
    lines: list[bytes] = []
    seq = 0
    for full_states in sessions:
        seq += 1
        lines.append(
            envelope(seq, [{"id": "s", "type": "grid-started-feed", "includesFullState": False}])
        )
        seq += 1
        lines.append(
            envelope(
                seq,
                [
                    {
                        "id": "u",
                        "type": "team-!banned-character",
                        "includesFullState": False,
                        "seriesState": {"id": "9001"},
                    }
                ],
            )
        )
        for games in full_states:
            seq += 1
            lines.append(envelope(seq, [full_event("series-ended-game", games, valid)]))
        seq += 1
        lines.append(
            envelope(seq, [{"id": "e", "type": "grid-ended-feed", "includesFullState": True}])
        )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(zstandard.ZstdCompressor().compress(b"".join(lines)))


def _write_csv(path: Path, header: list[str], rows: list[list[str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(header)
        writer.writerows(rows)


def build_data_dir(
    root: Path, *, repeat_pick: bool = False, blank_name: bool = False, invalid: bool = False
) -> Path:
    """Two-game series 9001: Alpha wins G1 (blue, first pick), Bravo wins G2 (Alpha red
    side with first pick). With repeat_pick, G2 reuses a G1 pick (breaks Fearless)."""
    g1 = game_state(1, "g-1", ALPHA, BRAVO, ALPHA[0], ALPHA[0], 1)
    g2 = game_state(2, "g-2", BRAVO, ALPHA, ALPHA[0], BRAVO[0], 21)
    if repeat_pick:
        g2["draftActions"][6]["draftable"] = dict(g1["draftActions"][6]["draftable"])
    if blank_name:
        # GRID sometimes leaves a player's character empty; the draft still names it.
        g1["teams"][0]["players"][0]["character"] = {}
        g1["draftActions"][0]["draftable"]["name"] = ""
    write_feed(root / "lol" / "events_9001_grid.jsonl.zst", [[[g1], [g1, g2]]], valid=not invalid)

    _write_csv(
        root / "lol" / "series.csv",
        ["series_id", "event", "stage", "scheduled_start", "teams", "file"],
        [
            [
                "9001",
                "Test League - Split 1 2026",
                "Playoffs",
                "2026-03-01T10:00:00Z",
                "Alpha vs Bravo",
                "lol/events_9001_grid.jsonl.zst",
            ]
        ],
    )
    _write_csv(
        root / "meta" / "games.csv",
        ["title", "series_id", "game_id", "game_number", "map", "patch", "started_at"],
        [
            ["lol", "9001", "g-1", "1", "Summoner's Rift", "26.5", "2026-03-01T10:00:00Z"],
            ["lol", "9001", "g-2", "2", "Summoner's Rift", "26.5", "2026-03-02T10:00:00Z"],
        ],
    )
    _write_csv(
        root / "meta" / "teams.csv",
        ["title", "team_id", "name", "other_names"],
        [["lol", "100", "Alpha", "Alpha Old"], ["lol", "200", "Bravo", ""]],
    )
    _write_csv(
        root / "meta" / "players.csv",
        ["title", "player_id", "name"],
        [["lol", pid, name] for pid, name in ALPHA_PLAYERS + BRAVO_PLAYERS],
    )
    _write_csv(
        root / "meta" / "characters.csv",
        ["title", "character_id", "name"],
        [["lol", *champ(n)] for n in range(1, 41)],
    )
    _write_csv(
        root / "meta" / "rosters.csv",
        ["title", "series_id", "game_id", "player_id", "character_id"],
        [],
    )
    return root

"""Pull the draft and roster of every game out of one GRID series feed.

A feed is a zstd-compressed JSON Lines file that can be 50-150x larger once decompressed,
so we never parse it whole. We stream lines as bytes, keep only the last few lines that
carry a full series state (`includesFullState: true`) per feed session, and parse just
those. The final full state of a session holds every game actually played, including each
game's 20 `draftActions` and the champion each player ended up on. Games that were
started and rolled back (`series-!started-game`) are absent from that final state.
"""

from __future__ import annotations

import io
import json
from collections import deque
from pathlib import Path
from typing import Any, TypedDict

import zstandard

FULL_STATE_MARKER = b'"includesFullState":true'
SESSION_START_MARKER = b'"grid-started-feed"'
KEEP_LAST_FULL = 4
ROLE_BY_SLOT = ("top", "jungle", "mid", "bot", "support")


class ExtractError(Exception):
    """Raised when a feed has no usable final state."""


class XPlayer(TypedDict):
    id: str
    name: str
    champion_id: str | None
    champion_name: str | None
    slot: int


class XTeam(TypedDict):
    id: str
    name: str
    side: str
    won: bool
    players: list[XPlayer]


class XDraft(TypedDict):
    seq: int
    kind: str
    team_id: str
    champion_id: str
    champion_name: str


class XGame(TypedDict):
    id: str
    number: int
    finished: bool
    started_at: str | None
    teams: list[XTeam]
    draft: list[XDraft]


class XSeries(TypedDict):
    series_id: str
    sessions: int
    session_used: int
    valid: bool
    best_of: int | None
    games: list[XGame]


def _parse_best_of(fmt: Any) -> int | None:
    if isinstance(fmt, str) and fmt.startswith("best-of-"):
        tail = fmt.removeprefix("best-of-")
        if tail.isdigit():
            return int(tail)
    if isinstance(fmt, dict):
        return _parse_best_of(fmt.get("id") or fmt.get("nameShortened") or fmt.get("name"))
    return None


def _full_state_with_games(line: bytes) -> dict[str, Any] | None:
    envelope = json.loads(line)
    found: dict[str, Any] | None = None
    for event in envelope.get("events", []):
        state = event.get("seriesState")
        if event.get("includesFullState") and isinstance(state, dict) and state.get("games"):
            found = state
    return found


def _to_game(raw: dict[str, Any]) -> XGame:
    teams: list[XTeam] = []
    for team in raw.get("teams", []):
        players: list[XPlayer] = []
        for slot, player in enumerate(team.get("players", [])):
            character = player.get("character") or {}
            players.append(
                XPlayer(
                    id=str(player["id"]),
                    name=str(player.get("name") or "").strip(),
                    champion_id=str(character["id"]) if character.get("id") else None,
                    champion_name=str(character["name"]) if character.get("name") else None,
                    slot=slot,
                )
            )
        teams.append(
            XTeam(
                id=str(team["id"]),
                name=str(team.get("name") or "").strip(),
                side=str(team.get("side") or ""),
                won=bool(team.get("won")),
                players=players,
            )
        )
    draft: list[XDraft] = []
    for action in raw.get("draftActions") or []:
        draftable = action.get("draftable") or {}
        drafter = action.get("drafter") or {}
        if not draftable.get("id") or not drafter.get("id"):
            continue
        draft.append(
            XDraft(
                seq=int(action["sequenceNumber"]),
                kind=str(action.get("type")),
                team_id=str(drafter["id"]),
                champion_id=str(draftable["id"]),
                champion_name=str(draftable.get("name") or ""),
            )
        )
    draft.sort(key=lambda d: d["seq"])
    return XGame(
        id=str(raw["id"]),
        number=int(raw["sequenceNumber"]),
        finished=bool(raw.get("finished")),
        started_at=raw.get("startedAt"),
        teams=teams,
        draft=draft,
    )


def extract_series(path: Path, series_id: str) -> XSeries:
    """Return the games of the best feed session in `path`.

    When a file holds two feed sessions (one LoL series does), we keep the session whose
    final state has the most finished games; ties go to the earlier session.
    """
    sessions: list[deque[bytes]] = []
    with path.open("rb") as fh:
        reader = io.BufferedReader(zstandard.ZstdDecompressor().stream_reader(fh), 1 << 20)
        for line in reader:
            if SESSION_START_MARKER in line:
                sessions.append(deque(maxlen=KEEP_LAST_FULL))
            if FULL_STATE_MARKER in line:
                if not sessions:
                    sessions.append(deque(maxlen=KEEP_LAST_FULL))
                sessions[-1].append(line)

    best: tuple[int, int, dict[str, Any]] | None = None  # (finished games, -index, state)
    for index, tail in enumerate(sessions):
        state: dict[str, Any] | None = None
        for line in reversed(tail):
            state = _full_state_with_games(line)
            if state is not None:
                break
        if state is None:
            continue
        finished = sum(1 for g in state["games"] if g.get("finished"))
        candidate = (finished, -index, state)
        if best is None or candidate[:2] > best[:2]:
            best = candidate

    if best is None:
        raise ExtractError(f"{path.name}: no full series state with games")
    _, neg_index, state = best
    games = sorted((_to_game(g) for g in state["games"]), key=lambda g: g["number"])
    return XSeries(
        series_id=series_id,
        sessions=len(sessions),
        session_used=-neg_index + 1,
        valid=bool(state.get("valid", True)),
        best_of=_parse_best_of(state.get("format")),
        games=games,
    )

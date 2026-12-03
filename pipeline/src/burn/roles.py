"""Infer each player's role per game from the champions the team played.

The feed lists a team's five players in an order that is not always top, jungle, mid,
bot, support (Cloud9 Kia's 2026 games list the support first). So we learn
P(role | champion) from all games, starting from roster order as a weak prior, and give
each team-game the assignment of roles to its five players that is most likely under
those probabilities (5! = 120 options). Two rounds are enough: on the 2025-2026 data the
average player keeps one role in 98% of their games.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from itertools import permutations

ROLES = ("top", "jungle", "mid", "bot", "support")
SMOOTHING = 0.5
ROUNDS = 2

TeamGameKey = tuple[str, str]  # (game_id, team_id)


def _probabilities(counts: dict[str, Counter[str]]) -> dict[str, dict[str, float]]:
    probs: dict[str, dict[str, float]] = {}
    for champ, counter in counts.items():
        total = sum(counter.values()) + SMOOTHING * len(ROLES)
        probs[champ] = {role: (counter[role] + SMOOTHING) / total for role in ROLES}
    return probs


def best_assignment(
    champions: Sequence[str], probs: dict[str, dict[str, float]]
) -> tuple[str, ...]:
    """Return the most likely role for each of exactly five champions, in input order."""
    uniform = {role: 1 / len(ROLES) for role in ROLES}
    best_score = -math.inf
    best: tuple[str, ...] = ROLES
    for perm in permutations(ROLES):
        pairs = zip(champions, perm, strict=True)
        score = sum(math.log(probs.get(c, uniform)[r]) for c, r in pairs)
        if score > best_score:
            best_score, best = score, perm
    return best


def infer_roles(
    rows: Iterable[tuple[str, str, str, str, str | None]],
) -> dict[tuple[str, str], str]:
    """rows: (game_id, team_id, player_id, slot_role, champion_id).

    Returns {(game_id, player_id): role}. Team-games without exactly five known champions
    keep their slot roles.
    """
    groups: dict[TeamGameKey, list[tuple[str, str, str | None]]] = defaultdict(list)
    for game_id, team_id, player_id, slot_role, champ in rows:
        groups[(game_id, team_id)].append((player_id, slot_role, champ))

    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for members in groups.values():
        for _, slot_role, champ in members:
            if champ and slot_role in ROLES:
                counts[champ][slot_role] += 1

    result: dict[tuple[str, str], str] = {}
    for _ in range(ROUNDS):
        probs = _probabilities(counts)
        counts = defaultdict(Counter)
        result = {}
        for (game_id, _team), members in groups.items():
            champs = [m[2] for m in members]
            if len(members) == 5 and all(champs):
                roles = best_assignment([c for c in champs if c], probs)
                for (player_id, _, champ), role in zip(members, roles, strict=True):
                    result[(game_id, player_id)] = role
                    if champ:
                        counts[champ][role] += 1
            else:
                for player_id, slot_role, _ in members:
                    result[(game_id, player_id)] = slot_role
    return result


def majority_roles(assigned: dict[tuple[str, str], str]) -> dict[str, str]:
    votes: dict[str, Counter[str]] = defaultdict(Counter)
    for (_, player_id), role in assigned.items():
        if role in ROLES:
            votes[player_id][role] += 1
    return {pid: v.most_common(1)[0][0] for pid, v in votes.items()}

/**
 * Opponent tendencies from historical drafts. Pure functions: no framework, no I/O.
 * Every number keeps its sample so the UI can say "banned in 13 of 30 games".
 */

import type { Kind, Side } from "./fearless";

export interface ScoutGame {
  gameId: string;
  seriesId: string;
  gameNumber: number;
  startedAt: string;
  event: string;
  patch: string | null;
  side: Side; // the scouted team's side
  hadFirstPick: boolean;
  won: boolean;
}

export interface ScoutAction {
  gameId: string;
  seq: number;
  kind: Kind;
  byTeam: boolean; // drafted by the scouted team
  championId: string;
}

export interface ScoutFilters {
  side?: Side;
  lastN?: number;
  event?: string;
  patchMin?: string;
}

export interface Rate {
  hits: number;
  of: number;
}

export interface BanStat {
  championId: string;
  all: Rate;
  early: Rate; // games 1-2
  late: Rate; // games 3-5
}

export interface PickStat {
  championId: string;
  rate: Rate;
}

export interface Shift {
  championId: string;
  early: Rate;
  late: Rate;
  delta: number;
}

export interface ScoutSummary {
  games: number;
  wins: number;
  earlyGames: number;
  lateGames: number;
  firstPickGames: number;
  bansBy: BanStat[];
  bansAgainst: PickStat[];
  firstPicks: PickStat[];
  picks: PickStat[];
  shifts: Shift[];
}

export const LATE_GAME = 3;
export const MIN_LATE_GAMES_FOR_SHIFT = 3;

/** Compare dotted patch strings numerically: "26.10" > "26.9". */
export function comparePatch(a: string, b: string): number {
  const pa = a.split(".").map((x) => Number.parseInt(x, 10));
  const pb = b.split(".").map((x) => Number.parseInt(x, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (Number.isNaN(x) || Number.isNaN(y)) return a.localeCompare(b);
    if (x !== y) return x - y;
  }
  return 0;
}

export function filterGames(games: readonly ScoutGame[], f: ScoutFilters): ScoutGame[] {
  let out = games.filter((g) => {
    if (f.side && g.side !== f.side) return false;
    if (f.event && !g.event.toLowerCase().includes(f.event.toLowerCase())) return false;
    if (f.patchMin && (!g.patch || comparePatch(g.patch, f.patchMin) < 0)) return false;
    return true;
  });
  out = [...out].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  if (f.lastN && f.lastN > 0) out = out.slice(0, f.lastN);
  return out;
}

function topRates(counts: Map<string, number>, of: number, limit: number): PickStat[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([championId, hits]) => ({ championId, rate: { hits, of } }));
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

export function summarize(
  allGames: readonly ScoutGame[],
  allActions: readonly ScoutAction[],
  filters: ScoutFilters = {},
  limit = 10,
): ScoutSummary {
  const games = filterGames(allGames, filters);
  const byId = new Map(games.map((g) => [g.gameId, g]));
  const earlyGames = games.filter((g) => g.gameNumber < LATE_GAME).length;
  const lateGames = games.length - earlyGames;
  const fpGames = games.filter((g) => g.hadFirstPick).length;

  const bans = new Map<string, number>();
  const bansEarly = new Map<string, number>();
  const bansLate = new Map<string, number>();
  const against = new Map<string, number>();
  const firstPicks = new Map<string, number>();
  const picks = new Map<string, number>();
  // The first pick is the earliest pick action of the game. That is seq 7 in a complete
  // draft, but GRID dropped an action in a few drafts, shifting every later seq.
  const firstPickOf = new Map<string, ScoutAction>();

  for (const a of allActions) {
    const g = byId.get(a.gameId);
    if (!g) continue;
    if (a.kind === "ban") {
      if (a.byTeam) {
        bump(bans, a.championId);
        bump(g.gameNumber < LATE_GAME ? bansEarly : bansLate, a.championId);
      } else {
        bump(against, a.championId);
      }
    } else {
      const seen = firstPickOf.get(a.gameId);
      if (!seen || a.seq < seen.seq) firstPickOf.set(a.gameId, a);
      if (a.byTeam) bump(picks, a.championId);
    }
  }
  for (const [gameId, a] of firstPickOf) {
    if (a.byTeam && byId.get(gameId)?.hadFirstPick) bump(firstPicks, a.championId);
  }

  const banStat = (championId: string): BanStat => ({
    championId,
    all: { hits: bans.get(championId) ?? 0, of: games.length },
    early: { hits: bansEarly.get(championId) ?? 0, of: earlyGames },
    late: { hits: bansLate.get(championId) ?? 0, of: lateGames },
  });

  const bansBy = topRates(bans, games.length, limit).map((r) => banStat(r.championId));

  const shifts: Shift[] = [];
  if (lateGames >= MIN_LATE_GAMES_FOR_SHIFT && earlyGames > 0) {
    for (const championId of bans.keys()) {
      const s = banStat(championId);
      if (s.all.hits < 2) continue;
      const delta = s.late.hits / s.late.of - s.early.hits / s.early.of;
      shifts.push({ championId, early: s.early, late: s.late, delta });
    }
    shifts.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.championId.localeCompare(b.championId));
  }

  return {
    games: games.length,
    wins: games.filter((g) => g.won).length,
    earlyGames,
    lateGames,
    firstPickGames: fpGames,
    bansBy,
    bansAgainst: topRates(against, games.length, Math.min(limit, 8)),
    firstPicks: topRates(firstPicks, fpGames, 5),
    picks: topRates(picks, games.length, limit),
    shifts: shifts.slice(0, 5),
  };
}

export function pct(r: Rate): string {
  return r.of > 0 ? `${Math.round((100 * r.hits) / r.of)}%` : "–";
}

export function rateText(r: Rate, unit = "games"): string {
  return `${r.hits} of ${r.of} ${unit}`;
}

/** Plain-language findings, strongest first, each with its sample. */
export function insights(s: ScoutSummary, nameOf: (id: string) => string): string[] {
  const out: string[] = [];
  const topBan = s.bansBy[0];
  if (topBan && topBan.all.hits > 0) {
    out.push(`Bans ${nameOf(topBan.championId)} in ${rateText(topBan.all)} (${pct(topBan.all)}).`);
  }
  const fp = s.firstPicks[0];
  if (fp && fp.rate.hits > 1) {
    out.push(
      `With first pick, takes ${nameOf(fp.championId)} in ${rateText(fp.rate, "first-pick games")} (${pct(fp.rate)}).`,
    );
  }
  const shift = s.shifts[0];
  if (shift && Math.abs(shift.delta) >= 0.15) {
    const dir = shift.delta > 0 ? "more" : "less";
    out.push(
      `Bans ${nameOf(shift.championId)} ${dir} in Games 3–5: ${pct(shift.late)} (${rateText(shift.late)}) vs ${pct(shift.early)} (${rateText(shift.early)}) in Games 1–2.`,
    );
  }
  const feared = s.bansAgainst[0];
  if (feared && feared.rate.hits > 0) {
    out.push(`Opponents ban ${nameOf(feared.championId)} against them in ${rateText(feared.rate)}.`);
  }
  return out;
}

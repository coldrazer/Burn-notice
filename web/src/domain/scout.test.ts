import { describe, expect, it } from "vitest";
import { type ScoutAction, type ScoutGame, comparePatch, filterGames, insights, summarize } from "./scout";

const game = (n: number, gameNumber: number, extra: Partial<ScoutGame> = {}): ScoutGame => ({
  gameId: `g${n}`,
  seriesId: `s${Math.ceil(n / 3)}`,
  gameNumber,
  startedAt: `2026-0${1 + (n % 9)}-01T00:00:00Z`,
  event: "LCS - Split 2 2026",
  patch: "26.5",
  side: n % 2 ? "blue" : "red",
  hadFirstPick: n % 2 === 1,
  won: n % 3 !== 0,
  ...extra,
});

describe("scout summary", () => {
  const games = [game(1, 1), game(2, 2), game(3, 3), game(4, 1), game(5, 2), game(6, 3), game(7, 4)];
  const actions: ScoutAction[] = [];
  for (const g of games) {
    actions.push({ gameId: g.gameId, seq: 1, kind: "ban", byTeam: true, championId: "olaf" });
    actions.push({ gameId: g.gameId, seq: 2, kind: "ban", byTeam: false, championId: "azir" });
    if (g.gameNumber >= 3) actions.push({ gameId: g.gameId, seq: 3, kind: "ban", byTeam: true, championId: "locke" });
    actions.push({ gameId: g.gameId, seq: 7, kind: "pick", byTeam: true, championId: g.hadFirstPick ? "ezreal" : "vi" });
  }

  it("counts bans with their samples and splits early/late games", () => {
    const s = summarize(games, actions);
    expect(s.games).toBe(7);
    expect(s.earlyGames).toBe(4);
    expect(s.lateGames).toBe(3);
    expect(s.bansBy[0]).toEqual({
      championId: "olaf",
      all: { hits: 7, of: 7 },
      early: { hits: 4, of: 4 },
      late: { hits: 3, of: 3 },
    });
    expect(s.bansAgainst[0]?.rate).toEqual({ hits: 7, of: 7 });
  });

  it("only counts first picks in games where the team had first pick", () => {
    const s = summarize(games, actions);
    expect(s.firstPickGames).toBe(4);
    expect(s.firstPicks).toEqual([{ championId: "ezreal", rate: { hits: 4, of: 4 } }]);
  });

  it("finds the first pick even when a dropped action shifted the seqs", () => {
    const g = game(1, 1, { hadFirstPick: true });
    const shifted: ScoutAction[] = [
      { gameId: "g1", seq: 6, kind: "pick", byTeam: true, championId: "ezreal" },
      { gameId: "g1", seq: 7, kind: "pick", byTeam: false, championId: "vi" },
    ];
    expect(summarize([g], shifted).firstPicks).toEqual([{ championId: "ezreal", rate: { hits: 1, of: 1 } }]);
  });

  it("finds late-series ban shifts", () => {
    const s = summarize(games, actions);
    expect(s.shifts[0]?.championId).toBe("locke");
    expect(s.shifts[0]?.delta).toBe(1);
    const text = insights(s, (id) => id.toUpperCase());
    expect(text.some((t) => t.includes("LOCKE more in Games 3–5"))).toBe(true);
    expect(text[0]).toBe("Bans OLAF in 7 of 7 games (100%).");
  });

  it("applies side, event, patch and last-N filters", () => {
    expect(filterGames(games, { side: "blue" }).every((g) => g.side === "blue")).toBe(true);
    expect(filterGames(games, { lastN: 2 })).toHaveLength(2);
    expect(filterGames(games, { event: "lec" })).toHaveLength(0);
    expect(filterGames([game(1, 1, { patch: "26.10" }), game(2, 1, { patch: "26.9" })], { patchMin: "26.10" })).toHaveLength(1);
  });

  it("compares patches numerically", () => {
    expect(comparePatch("26.10", "26.9")).toBeGreaterThan(0);
    expect(comparePatch("15.1", "15.1")).toBe(0);
  });
});

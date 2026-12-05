import { describe, expect, it } from "vitest";
import {
  type PlayerGameRow,
  buildPool,
  buildPools,
  bestComfort,
  burnList,
  comfortOf,
  poolLoss,
  poolPressure,
  recencyWeight,
  shrunkWinRate,
} from "./scoring";

const AS_OF = "2026-10-01T00:00:00Z";
const daysAgo = (d: number) => new Date(Date.parse(AS_OF) - d * 86_400_000).toISOString();
const row = (playerId: string, championId: string, won: boolean, age = 0): PlayerGameRow => ({
  playerId,
  championId,
  won,
  playedAt: daysAgo(age),
});

describe("comfort", () => {
  it("is zero with no games and never NaN", () => {
    expect(comfortOf(0, 0, 0)).toBe(0);
    expect(buildPool([], AS_OF)).toEqual([]);
  });

  it("shrinks small samples toward 50%", () => {
    expect(shrunkWinRate(1, 1)).toBeCloseTo(0.5833, 4);
    expect(shrunkWinRate(0, 0)).toBe(0.5);
  });

  it("halves a game's weight every 90 days", () => {
    expect(recencyWeight(daysAgo(0), AS_OF)).toBe(1);
    expect(recencyWeight(daysAgo(90), AS_OF)).toBeCloseTo(0.5, 6);
    expect(recencyWeight(daysAgo(-5), AS_OF)).toBe(1); // future dates clamp to 1
    expect(recencyWeight("not a date", AS_OF)).toBe(0);
  });

  it("ranks recent winners first", () => {
    const pool = buildPool(
      [row("p", "old", true, 400), row("p", "old", true, 400), row("p", "new", true, 1)],
      AS_OF,
    );
    expect(pool[0]?.championId).toBe("new");
  });
});

describe("pool pressure", () => {
  it("reports the share of top-N comfort still open", () => {
    const pool = buildPool([row("p", "a", true), row("p", "a", true), row("p", "b", false)], AS_OF);
    const all = poolPressure(pool, new Set());
    expect(all.pctLeft).toBe(1);
    const lostA = poolPressure(pool, new Set(["a"]));
    expect(lostA.pctLeft).toBeGreaterThan(0);
    expect(lostA.pctLeft).toBeLessThan(0.5);
    expect(lostA.gone.map((g) => g.championId)).toEqual(["a"]);
    expect(poolPressure([], new Set()).pctLeft).toBe(0);
  });
});

describe("burn list", () => {
  const ours = buildPools([row("us1", "shared", true), row("us1", "mine", true), row("us1", "mine", true)], AS_OF);
  const theirs = buildPools(
    [row("them1", "shared", true), row("them1", "shared", true), row("them1", "shared", true)],
    AS_OF,
  );

  it("puts a champion both sides love above one only we play when games remain", () => {
    const rows = burnList({ ourPools: ours, theirPools: theirs, available: new Set(["shared", "mine", "theirsOnly"]), futureGames: 2 });
    expect(rows.map((r) => r.championId)).toEqual(["shared", "mine"]);
    expect(rows[0]?.theirPlayers).toEqual([{ playerId: "them1", games: 3 }]);
    expect(rows[0]?.denies).toBeGreaterThan(0);
  });

  it("has no Denies or Costs in the last possible game", () => {
    const rows = burnList({ ourPools: ours, theirPools: theirs, available: new Set(["shared", "mine"]), futureGames: 0 });
    for (const r of rows) {
      expect(r.denies).toBe(0);
      expect(r.costs).toBe(0);
      expect(r.score).toBe(r.now);
    }
  });

  it("breaks ties by champion name", () => {
    const pools = buildPools([row("u", "b", true), row("u", "a", true)], AS_OF);
    const rows = burnList({ ourPools: pools, theirPools: new Map(), available: new Set(["a", "b"]), futureGames: 0, nameOf: (id) => id.toUpperCase() });
    expect(rows.map((r) => r.championId)).toEqual(["a", "b"]);
  });
});

describe("best-k comfort and pool loss", () => {
  // Sorted most comfortable first, as buildPool returns them.
  const pool = (...c: number[]) => c.map((comfort, i) => ({ championId: `c${i}`, games: 1, wins: 0, weightedGames: 1, comfort, lastPlayed: AS_OF }));
  const open = new Set(["c0", "c1", "c2", "c3", "c4"]);

  it("sums the best k open champions, with a fractional last slot", () => {
    expect(bestComfort(pool(5, 4, 3), open, 2)).toBe(9);
    expect(bestComfort(pool(5, 4, 3), open, 2.5)).toBe(10.5);
    expect(bestComfort(pool(5, 4, 3), open, 10)).toBe(12);
    expect(bestComfort(pool(5, 4, 3), new Set(["c1", "c2"]), 1)).toBe(4);
    expect(bestComfort(pool(5, 4, 3), open, 0)).toBe(0);
  });

  it("hurts a shallow pool more than a deep one", () => {
    const shallow = poolLoss(pool(6, 1, 1), open, 2, "c0"); // 7 -> 2
    const deep = poolLoss(pool(6, 5.8, 5.6, 5.4), open, 2, "c0"); // 11.8 -> 11.4
    expect(shallow).toBeCloseTo(5, 6);
    expect(deep).toBeCloseTo(0.4, 6);
  });

  it("is zero for a champion outside the best k, or with no games left", () => {
    expect(poolLoss(pool(5, 4, 3), open, 1, "c2")).toBe(0);
    expect(poolLoss(pool(5, 4, 3), open, 0, "c0")).toBe(0);
  });

  it("keeps Now, Denies and Costs on one scale", () => {
    // Their player leans on 'pillar' (shallow pool); ours plays it a little and has depth.
    const theirs = new Map([["t", pool(6, 1)]].map(([id, p]) => [id as string, (p as ReturnType<typeof pool>).map((e, i) => ({ ...e, championId: i === 0 ? "pillar" : "x" }))]));
    const ours = new Map([["u", [
      { championId: "main", games: 9, wins: 6, weightedGames: 5, comfort: 5, lastPlayed: AS_OF },
      { championId: "alt", games: 6, wins: 3, weightedGames: 4, comfort: 4, lastPlayed: AS_OF },
      { championId: "pillar", games: 1, wins: 0, weightedGames: 0.5, comfort: 0.5, lastPlayed: AS_OF },
    ]]]);
    const rows = burnList({ ourPools: ours, theirPools: theirs, available: new Set(["main", "alt", "pillar", "x"]), futureGames: 1 });
    const by = new Map(rows.map((r) => [r.championId, r]));
    expect(by.get("pillar")?.denies).toBeCloseTo(5, 6); // their best-1 drops 6 -> 1
    expect(by.get("main")?.costs).toBeCloseTo(1, 6); // our best-1 drops 5 -> 4
    expect(rows[0]?.championId).toBe("pillar"); // 0.5 + 5 − 0 beats 5 + 0 − 1
  });
});

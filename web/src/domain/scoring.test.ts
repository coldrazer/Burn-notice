import { describe, expect, it } from "vitest";
import {
  type PlayerGameRow,
  buildPool,
  buildPools,
  burnList,
  comfortOf,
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
    const rows = burnList({ ourPools: ours, theirPools: theirs, available: new Set(["shared", "mine", "theirsOnly"]), gamesLeft: 2 });
    expect(rows.map((r) => r.championId)).toEqual(["shared", "mine"]);
    expect(rows[0]?.theirPlayers).toEqual([{ playerId: "them1", games: 3 }]);
  });

  it("has no Denies or Costs in the last possible game", () => {
    const rows = burnList({ ourPools: ours, theirPools: theirs, available: new Set(["shared", "mine"]), gamesLeft: 0 });
    for (const r of rows) {
      expect(r.denies).toBe(0);
      expect(r.costs).toBe(0);
      expect(r.score).toBe(r.now);
    }
  });

  it("breaks ties by champion name", () => {
    const pools = buildPools([row("u", "b", true), row("u", "a", true)], AS_OF);
    const rows = burnList({ ourPools: pools, theirPools: new Map(), available: new Set(["a", "b"]), gamesLeft: 0, nameOf: (id) => id.toUpperCase() });
    expect(rows.map((r) => r.championId)).toEqual(["a", "b"]);
  });
});

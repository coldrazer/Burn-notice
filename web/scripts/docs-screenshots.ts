/**
 * make docs-screenshots: capture the screenshots for README.md and the GitHub Pages site into
 * docs/assets/screenshots/, from a server on :3000 that runs on synthetic data (`make try`).
 *
 * These files are public, so the script refuses to run unless the server says its database was
 * built by `burn synth`. The licensed GRID data never ends up in a published image. For
 * private captures of real data (the Devpost gallery), use `make screenshots` instead.
 */

import fs from "node:fs";
import path from "node:path";
import { type Page, chromium } from "@playwright/test";
import sharp from "sharp";
import { planningContext } from "../src/domain/fearless";
import { buildPools, burnList } from "../src/domain/scoring";
import { gridDb, knownChampions } from "../src/server/db";
import { env } from "../src/server/env";
import { buildInfo, currentRoster, playerGameRows, replaySeries, team } from "../src/server/gridQueries";
import {
  type ScenarioView,
  beginNextGame,
  createFromRecorded,
  createScenario,
  deleteScenario,
  listScenarios,
} from "../src/server/scenarios";
import { autoDraft } from "./lib/autodraft";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const out = path.resolve(process.cwd(), "..", "docs", "assets", "screenshots");
const HERO = "Semifinal prep";

/** Total Denies over the visible Burn List: how much of the feature the screenshot shows. */
function deniesShown(view: ScenarioView): number {
  const grid = gridDb();
  const plan = planningContext(view.series);
  if (!plan) return 0;
  const rosters = [view.meta.ourTeamId, view.meta.oppTeamId].map((id) => currentRoster(grid, id));
  const pools = buildPools(playerGameRows(grid, rosters.flat().map((p) => p.playerId)), buildInfo(grid).data_as_of ?? "");
  const [ourPools, theirPools] = rosters.map((r) => new Map(r.map((p) => [p.playerId, pools.get(p.playerId) ?? []])));
  if (!ourPools || !theirPools) return 0;
  const available = new Set([...knownChampions()].filter((c) => !plan.unavailable.has(c)));
  return burnList({ ourPools, theirPools, available, futureGames: plan.expectedFutureGames, limit: 12 }).reduce((s, r) => s + r.denies, 0);
}

/**
 * A Bo5 with two games played and game 3 mid-draft, so the shot shows Fearless locks, drained
 * pools and a live Burn List. Of the synthetic season's candidates, keep the one where denying
 * picks matters most.
 */
function heroScenario(): { id: string; opp: string } {
  const grid = gridDb();
  const us = env().ourTeamId;
  for (const s of listScenarios({ limit: 200 }).items) if (s.name.startsWith(HERO)) deleteScenario(s.id);
  const rows = grid
    .prepare(
      `SELECT s.id, CASE WHEN s.team1_id = @us THEN s.team2_id ELSE s.team1_id END opp
       FROM series s WHERE @us IN (s.team1_id, s.team2_id) AND s.best_of = 5
       ORDER BY s.scheduled_start DESC`,
    )
    .all({ us }) as { id: string; opp: string }[];
  let best: { id: string; opp: string; denies: number } | null = null;
  for (const row of rows) {
    const two = replaySeries(grid, row.id)?.games.slice(0, 2) ?? [];
    if (two.length < 2 || two[0]?.winnerTeamId === two[1]?.winnerTeamId) continue;
    const imported = createFromRecorded({
      name: `${HERO} vs ${team(grid, row.opp)?.name ?? row.opp}`,
      ourTeamId: us,
      oppTeamId: row.opp,
      sourceSeriesId: row.id,
      bestOf: 5,
      games: two,
    });
    const view = autoDraft(beginNextGame(imported.meta.id, { gameNumber: 3, ourSide: "blue", firstPick: "us" }), 9);
    const denies = deniesShown(view);
    if (best && best.denies >= denies) {
      deleteScenario(view.meta.id);
      continue;
    }
    if (best) deleteScenario(best.id);
    best = { id: view.meta.id, opp: row.opp, denies };
  }
  if (!best) throw new Error("no 1–1 best-of-5 in the synthetic season; try another `burn synth --seed`");
  return best;
}

async function main(): Promise<void> {
  const health = (await (await fetch(`${base}/api/health`)).json()) as { grid?: { synthetic?: boolean } };
  if (health.grid?.synthetic !== true || buildInfo(gridDb()).synthetic !== "1") {
    throw new Error(`${base} isn't running on synthetic data. Start it with \`make try\`; real GRID data must not be published.`);
  }
  fs.mkdirSync(out, { recursive: true });
  const hero = heroScenario();
  // A second scenario so the list and the phone view have something to compare.
  const g1 = createScenario({
    name: `${HERO}, plan B: they take first pick`,
    ourTeamId: env().ourTeamId,
    oppTeamId: hero.opp,
    bestOf: 5,
    fearlessMode: "hard",
    ourSide: "red",
    firstPick: "them",
  });
  autoDraft(g1, 14);

  const browser = await chromium.launch(process.env.PW_CHROME_PATH ? { executablePath: process.env.PW_CHROME_PATH } : {});
  const open = async (url: string, width: number, height: number): Promise<Page> => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: "dark" });
    await page.goto(`${base}${url}`, { waitUntil: "networkidle" });
    return page;
  };
  const save = async (name: string, png: Buffer) => {
    // Flat UI colours: an 8-bit palette looks the same at a fraction of the size.
    const file = path.join(out, `${name}.png`);
    await sharp(png).png({ palette: true, quality: 95, effort: 8 }).toFile(file);
    const { width, height } = await sharp(file).metadata();
    console.log(`${name}.png  ${width}×${height}  ${Math.round(fs.statSync(file).size / 1024)} KB`);
  };

  try {
    let page = await open(`/war-room/${hero.id}`, 1520, 1140);
    await save("war-room", await page.screenshot());
    await save("burn-list", await page.locator("section[aria-labelledby=burn-heading]").screenshot());
    await save("pool-pressure", await page.locator('section[aria-label^="Pool Pressure"]').screenshot());
    await save("fearless-locks", await page.locator("section[aria-labelledby=champions-heading]").screenshot());
    await page.close();

    page = await open(`/scout/${hero.opp}`, 1520, 1140);
    await save("scout", await page.screenshot());
    await page.close();

    page = await open("/replay", 1520, 900);
    await save("replay", await page.screenshot());
    await page.close();

    page = await open(`/sheet/${hero.id}`, 900, 860);
    await page.emulateMedia({ media: "print" });
    await save("prep-sheet", await page.screenshot());
    await page.close();

    page = await open(`/war-room/${hero.id}`, 390, 844);
    await save("phone", await page.screenshot());
    await page.close();
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

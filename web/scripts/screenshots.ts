/**
 * make screenshots: capture the main screens from a running production server into
 * .data/screenshots/ (git-ignored). They show licensed GRID data, so they are for the Devpost
 * gallery and the video only, never for the public repo.
 *
 *   BASE_URL=http://127.0.0.1:3000 npx tsx scripts/screenshots.ts
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { env } from "../src/server/env";
import { listScenarios } from "../src/server/scenarios";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const out = path.join(env().dataDir, "screenshots");
fs.mkdirSync(out, { recursive: true });

const items = listScenarios({ limit: 200 }).items;
const prep = items.find((s) => s.name.startsWith("Seed · Playoff prep"));
const replay = items.find((s) => s.name.startsWith("Seed ·") && /replay/i.test(s.name));
type Shot = { name: string; url: string; viewport: { width: number; height: number } };
const desktop = { width: 1440, height: 900 };
const shots: Shot[] = [{ name: "01-scenarios", url: "/scenarios", viewport: desktop }];
if (prep) shots.push({ name: "02-war-room", url: `/war-room/${prep.id}`, viewport: desktop });
if (replay) shots.push({ name: "03-war-room-replay", url: `/war-room/${replay.id}`, viewport: desktop });
shots.push({ name: "04-scout-index", url: "/scout", viewport: desktop });
if (prep) shots.push({ name: "05-prep-sheet", url: `/sheet/${prep.id}`, viewport: { width: 1100, height: 1400 } });
shots.push({ name: "06-replay", url: "/replay", viewport: desktop });
if (prep) shots.push({ name: "07-war-room-phone", url: `/war-room/${prep.id}`, viewport: { width: 390, height: 844 } });

async function main(): Promise<void> {
  const browser = await chromium.launch(process.env.PW_CHROME_PATH ? { executablePath: process.env.PW_CHROME_PATH } : {});
  try {
    for (const { name, url, viewport } of shots) {
      const page = await browser.newPage({ viewport, colorScheme: "dark" });
      await page.goto(`${base}${url}`, { waitUntil: "networkidle" });
      await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: name.includes("sheet") });
      await page.close();
      console.log(`${name}.png  ${url}`);
    }
  } finally {
    await browser.close();
  }
  console.log(`\n${shots.length} screenshots in ${path.relative(process.cwd(), out)} (git-ignored: licensed data)`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

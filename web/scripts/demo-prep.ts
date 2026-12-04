/**
 * make demo, step 1: make sure there is something to show. Seeds the three demo scenarios if
 * the scenario list is empty, then prints the War Room link for the in-progress Bo5.
 */
import { execFileSync } from "node:child_process";
import { listScenarios } from "../src/server/scenarios";

if (listScenarios({ limit: 1 }).items.length === 0) {
  console.log("No scenarios yet: seeding the demo set (make seed).");
  execFileSync("npx", ["tsx", "scripts/seed.ts"], { stdio: "inherit" });
}
const items = listScenarios({ limit: 200 }).items;
const pick = items.find((s) => s.name.startsWith("Seed ·") && !/replay/i.test(s.name)) ?? items[0];
const base = "http://127.0.0.1:3000";
console.log(`\nBurn Notice is starting at ${base}`);
if (pick) console.log(`Open the War Room: ${base}/war-room/${pick.id}  (${pick.name})\n`);

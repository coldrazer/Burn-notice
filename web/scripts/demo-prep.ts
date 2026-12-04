/**
 * make demo, step 1: make sure there is something to show. Refuses to continue if port 3000 is
 * taken, seeds the three demo scenarios if the scenario list is empty, then prints the War
 * Room link for the in-progress Bo5.
 */
import { execFileSync } from "node:child_process";
import net from "node:net";
import { listScenarios } from "../src/server/scenarios";

const PORT = 3000;

function portInUse(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: PORT });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

async function main(): Promise<void> {
  if (await portInUse()) {
    console.error(`Port ${PORT} is already in use (another Burn Notice still running?). Stop it, then run make demo again.`);
    process.exitCode = 1;
    return;
  }
  if (listScenarios({ limit: 1 }).items.length === 0) {
    console.log("No scenarios yet: seeding the demo set (make seed).");
    execFileSync("npx", ["tsx", "scripts/seed.ts"], { stdio: "inherit" });
  }
  const items = listScenarios({ limit: 200 }).items;
  const pick = items.find((s) => s.name.startsWith("Seed ·") && !/replay/i.test(s.name)) ?? items[0];
  const base = `http://127.0.0.1:${PORT}`;
  console.log(`\nBurn Notice is starting at ${base}`);
  if (pick) console.log(`Open the War Room: ${base}/war-room/${pick.id}  (${pick.name})\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

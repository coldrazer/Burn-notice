/**
 * make bench: measure the pipeline, the engine, the HTTP server and the War Room in a browser,
 * and write the results to docs/benchmarks.json.
 *
 *   tsx scripts/bench.ts --label grid|synthetic [--quick]
 *
 * Runs against the production build on its own port, with a throwaway scenario database, so
 * your saved scenarios aren't touched. Only timings and row counts are written, never match
 * data. Client and server share the machine's cores, so throughput is a floor, not a ceiling.
 */

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { DRAFT_ORDER, lockAction, newSeries, planningContext } from "../src/domain/fearless";
import { replayRecorded } from "../src/domain/replay";
import { buildPools, burnList } from "../src/domain/scoring";
import { gridDb } from "../src/server/db";
import { env } from "../src/server/env";
import { buildInfo, champions, currentRoster, playerGameRows, replaySeries } from "../src/server/gridQueries";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const quick = process.argv.includes("--quick");
const label = arg("--label") ?? "grid";
const root = path.resolve(process.cwd(), "..");
const outFile = path.join(root, "docs", "benchmarks.json");
const port = 3217;
const base = `http://127.0.0.1:${port}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "burn-bench-"));

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
function summary(samples: number[]) {
  const s = [...samples].sort((a, b) => a - b);
  const r = (x: number) => Number(x.toPrecision(3));
  return { n: s.length, p50: r(quantile(s, 0.5)), p95: r(quantile(s, 0.95)), p99: r(quantile(s, 0.99)), max: r(s.at(-1) ?? 0) };
}
const ms = (from: bigint) => Number(process.hrtime.bigint() - from) / 1e6;

function ingest() {
  const run = (extra: string[]) => {
    const t = process.hrtime.bigint();
    execFileSync("uv", ["run", "--quiet", "burn", "ingest", ...extra], {
      cwd: path.join(root, "pipeline"),
      env: { ...process.env, BURN_DATA_DIR: path.join(tmp, "ingest") },
      stdio: ["ignore", "ignore", "inherit"],
    });
    return ms(t) / 1000;
  };
  const runs = quick ? 1 : 3;
  const cold = Array.from({ length: runs }, () => run(["--no-cache"]));
  const cached = Array.from({ length: runs }, () => run([]));
  const median = (x: number[]) => Number(([...x].sort((a, b) => a - b)[x.length >> 1] ?? 0).toFixed(2));
  const feeds = fs.readdirSync(path.join(env().stlDataDir, "lol")).filter((f) => f.endsWith(".zst"));
  const compressed = feeds.reduce((sum, f) => sum + fs.statSync(path.join(env().stlDataDir, "lol", f)).size, 0);
  // The feeds don't record their uncompressed size, so stream through them once to count it.
  const counter = [
    "import sys, zstandard as z",
    "from concurrent.futures import ProcessPoolExecutor as P",
    "def n(p):",
    "    with open(p, 'rb') as f:",
    "        return sum(len(c) for c in z.ZstdDecompressor().read_to_iter(f, write_size=1 << 22))",
    "if __name__ == '__main__':",
    "    print(sum(P().map(n, sys.stdin.read().split('\\n'), chunksize=8)))",
  ].join("\n");
  const script = path.join(tmp, "count.py");
  fs.writeFileSync(script, counter);
  const jsonBytes = Number(
    execFileSync("uv", ["run", "--quiet", "python", script], {
      cwd: path.join(root, "pipeline"),
      input: feeds.map((f) => path.join(env().stlDataDir, "lol", f)).join("\n"),
      stdio: ["pipe", "pipe", "inherit"],
    }),
  );
  return { runs, jsonGB: Number((jsonBytes / 1e9).toPrecision(3)), coldSeconds: median(cold), cachedSeconds: median(cached), feeds: feeds.length, compressedMB: Math.round(compressed / 1e6) };
}

function engine() {
  const db = gridDb();
  const champs = champions(db).map((c) => c.id);
  const us = env().ourTeamId;
  const opp = (
    db
      .prepare(
        `SELECT CASE WHEN team1_id = @us THEN team2_id ELSE team1_id END id FROM series
         WHERE @us IN (team1_id, team2_id) GROUP BY id ORDER BY COUNT(*) DESC, id LIMIT 1`,
      )
      .get({ us }) as { id: string }
  ).id;
  const ours = currentRoster(db, us);
  const theirs = currentRoster(db, opp);
  const rows = playerGameRows(db, [...ours, ...theirs].map((p) => p.playerId));
  const asOf = buildInfo(db).data_as_of ?? "";
  const time = (n: number, f: () => void) => {
    for (let i = 0; i < Math.min(50, n); i += 1) f(); // warm up the JIT
    return summary(
      Array.from({ length: n }, () => {
        const t = process.hrtime.bigint();
        f();
        return ms(t);
      }),
    );
  };
  const fresh = newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" });
  const plan = planningContext(fresh);
  const pools = buildPools(rows, asOf);
  const sub = (r: typeof ours) => new Map(r.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
  const [ourPools, theirPools] = [sub(ours), sub(theirs)];
  const available = new Set(champs);
  const known = new Set(champs);
  const n = quick ? 200 : 2000;
  const buildPoolsMs = time(n, () => void buildPools(rows, asOf));
  const burnListMs = time(n, () => void burnList({ ourPools, theirPools, available, futureGames: plan?.expectedFutureGames ?? 0, limit: 12 }));
  const fullDraftMs = time(n, () => {
    let s = fresh;
    for (const step of DRAFT_ORDER) s = lockAction(s, champs[step.seq - 1] ?? "", known);
  });

  const ids = (db.prepare("SELECT id FROM series WHERE team1_id IS NOT NULL").all() as { id: string }[]).map((r) => r.id);
  const recorded = ids.flatMap((id) => replaySeries(db, id) ?? []);
  const t = process.hrtime.bigint();
  let games = 0;
  let fearlessViolations = 0;
  for (const s of recorded) {
    const r = replayRecorded(s.games, s.team1Id ?? "", s.bestOf);
    games += r.gamesReplayed;
    fearlessViolations += r.problems.filter((p) => p.kind === "fearless").length;
  }
  const replayMs = ms(t);
  return {
    opp,
    results: {
      poolRows: rows.length,
      buildPoolsMs,
      burnListMs,
      fullDraftMs,
      replayAll: { series: recorded.length, games, fearlessViolations, ms: Math.round(replayMs), gamesPerSecond: Math.round((games / replayMs) * 1000) },
    },
  };
}

const agent = new http.Agent({ keepAlive: true, maxSockets: 32 });
function call(method: string, url: string, body?: unknown): Promise<{ status: number; ms: number; bytes: number; text: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const t = process.hrtime.bigint();
    const req = http.request(
      `${base}${url}`,
      {
        method,
        agent,
        headers: payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload), origin: base } : { origin: base },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const all = Buffer.concat(chunks);
          resolve({ status: res.statusCode ?? 0, ms: ms(t), bytes: all.length, text: all.toString() });
        });
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}
async function must(method: string, url: string, body?: unknown) {
  const r = await call(method, url, body);
  if (r.status >= 300) throw new Error(`${method} ${url} answered ${r.status}: ${r.text.slice(0, 200)}`);
  return r;
}

async function newScenario(opp: string): Promise<string> {
  const r = await must("POST", "/api/scenarios", { name: "bench", oppTeamId: opp, bestOf: 5, fearlessMode: "hard", ourSide: "blue", firstPick: "us" });
  return (JSON.parse(r.text) as { meta: { id: string } }).meta.id;
}

async function httpBench(opp: string) {
  const id = await newScenario(opp);
  const routes: [string, string][] = [
    ["War Room page", `/war-room/${id}`],
    ["Scout page", `/scout/${opp}`],
    ["Prep sheet page", `/sheet/${id}`],
    ["Replay page", "/replay"],
    ["Scenario API", `/api/scenarios/${id}`],
  ];
  const n = quick ? 40 : 400;
  const latency: Record<string, ReturnType<typeof summary> & { kb: number }> = {};
  for (const [name, url] of routes) {
    for (let i = 0; i < 20; i += 1) await must("GET", url);
    const samples: number[] = [];
    let bytes = 0;
    for (let i = 0; i < n; i += 1) {
      const r = await must("GET", url);
      samples.push(r.ms);
      bytes = r.bytes;
    }
    latency[name] = { ...summary(samples), kb: Math.round(bytes / 1024) };
  }

  // Writes: every lock is validated by the engine and committed in its own transaction.
  const champs = champions(gridDb()).map((c) => c.id);
  const locks: number[] = [];
  for (let round = 0; round < (quick ? 3 : 25); round += 1) {
    const sid = await newScenario(opp);
    for (const step of DRAFT_ORDER) locks.push((await must("POST", `/api/scenarios/${sid}/actions`, { gameNumber: 1, seq: step.seq, championId: champs[step.seq - 1] })).ms);
  }

  // Throughput with 8 clients in a closed loop.
  const throughput: Record<string, number> = {};
  for (const [name, url] of [routes[0], routes[4]] as [string, string][]) {
    const until = Date.now() + (quick ? 1500 : 8000);
    const from = process.hrtime.bigint();
    let done = 0;
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (Date.now() < until) {
          await must("GET", url);
          done += 1;
        }
      }),
    );
    throughput[name] = Math.round(done / (ms(from) / 1000));
  }

  // 50 clients race for the same draft step: exactly one may win.
  const raceId = await newScenario(opp);
  const race = await Promise.all(champs.slice(0, 50).map((c) => call("POST", `/api/scenarios/${raceId}/actions`, { gameNumber: 1, seq: 1, championId: c })));
  const stored = (JSON.parse((await must("GET", `/api/scenarios/${raceId}`)).text) as { series: { games: { actions: unknown[] }[] } }).series.games[0]?.actions.length;
  return {
    latencyMs: latency,
    lockWriteMs: summary(locks),
    requestsPerSecond: throughput,
    raceForOneStep: { clients: race.length, won: race.filter((r) => r.status === 200).length, refused: race.filter((r) => r.status === 409).length, stored },
  };
}

async function browserBench(opp: string) {
  const browser = await chromium.launch(process.env.PW_CHROME_PATH ? { executablePath: process.env.PW_CHROME_PATH } : {});
  try {
    // Load marks are taken inside the page on every frame. Playwright's own waits poll at
    // widening intervals (up to 500 ms), which would round the times up.
    const marks = { firstPaint: [] as number[], boardVisible: [] as number[], interactive: [] as number[] };
    for (let i = 0; i < (quick ? 3 : 30); i += 1) {
      const id = await newScenario(opp);
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); // cold cache each time
      const page = await context.newPage();
      await page.addInitScript({
        content: `window.__marks = {};
          const look = () => {
            const m = window.__marks, board = document.querySelector("#draft-status");
            if (!m.boardVisible && board && board.offsetParent !== null) m.boardVisible = performance.now();
            if (!m.interactive && document.documentElement.hasAttribute("data-war-room-ready")) m.interactive = performance.now();
            if (!m.interactive) requestAnimationFrame(look);
          };
          requestAnimationFrame(look);`,
      });
      await page.goto(`${base}/war-room/${id}`);
      await page.waitForFunction(() => (window as unknown as { __marks: Record<string, number> }).__marks.interactive);
      const m = await page.evaluate(() => {
        const { boardVisible = 0, interactive = 0 } = (window as unknown as { __marks: Record<string, number> }).__marks;
        return { firstPaint: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0, boardVisible, interactive };
      });
      for (const k of Object.keys(marks) as (keyof typeof marks)[]) marks[k].push(m[k]);
      await context.close();
    }
    // Time from the Enter keypress to the frame that shows the next step, measured in the page.
    const id = await newScenario(opp);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    // tsx (esbuild) wraps named functions in a helper that doesn't exist inside the page.
    await page.addInitScript({ content: "globalThis.__name = (f) => f;" });
    await page.goto(`${base}/war-room/${id}`);
    await page.waitForSelector("html[data-war-room-ready]", { state: "attached" });
    const names = champions(gridDb()).map((c) => c.name);
    const shown: number[] = [];
    const rounds = quick ? 1 : 5;
    for (let round = 0; round < rounds; round += 1) {
      for (let i = 0; i < 20; i += 1) {
        const search = page.getByRole("searchbox");
        await search.fill(names[i] ?? "");
        shown.push(
          await search.evaluate(
            (el) =>
              new Promise<number>((resolve) => {
                const status = document.querySelector("#draft-status");
                const before = status?.textContent;
                const start = performance.now();
                const tick = () => (status?.textContent !== before ? resolve(performance.now() - start) : requestAnimationFrame(tick));
                el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
                requestAnimationFrame(tick);
              }),
          ),
        );
      }
      await page.getByText("All saved").waitFor();
      if (round < rounds - 1) {
        await page.goto(`${base}/war-room/${await newScenario(opp)}`);
        await page.waitForSelector("html[data-war-room-ready]", { state: "attached" });
      }
    }
    return {
      warRoomLoadMs: { firstPaint: summary(marks.firstPaint), boardVisible: summary(marks.boardVisible), interactive: summary(marks.interactive) },
      lockToScreenMs: summary(shown),
    };
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const info = buildInfo(gridDb());
  const synthetic = info.synthetic === "1";
  if ((label === "synthetic") !== synthetic) throw new Error(`--label ${label} doesn't match the database in ${env().dataDir}`);
  console.log(`bench: ${label} data, ${info.count_series} series, ${info.count_game} games`);
  const ingestResult = ingest();
  console.log(`  ingest: ${ingestResult.coldSeconds} s cold, ${ingestResult.cachedSeconds} s cached`);
  const { opp, results: engineResult } = engine();
  console.log(`  engine: Burn List ${engineResult.burnListMs.p50} ms, replayed ${engineResult.replayAll.games} games in ${engineResult.replayAll.ms} ms`);

  const server: ChildProcess = spawn("node", ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, BURN_APP_DB: path.join(tmp, "app.sqlite") },
    stdio: "ignore",
  });
  try {
    const t = process.hrtime.bigint();
    for (let up = false; !up; ) {
      if (ms(t) > 30_000) throw new Error("the server didn't start; run `make build` first");
      up = await call("GET", "/api/health").then((r) => r.status === 200, () => false);
      if (!up) await new Promise((r) => setTimeout(r, 25));
    }
    const serverReadyMs = Math.round(ms(t));
    const httpResult = await httpBench(opp);
    console.log(`  http: War Room ${httpResult.latencyMs["War Room page"]?.p50} ms p50, lock write ${httpResult.lockWriteMs.p50} ms p50`);
    const browser = await browserBench(opp);
    console.log(`  browser: board visible in ${browser.warRoomLoadMs.boardVisible.p50} ms, interactive in ${browser.warRoomLoadMs.interactive.p50} ms, Enter to screen ${browser.lockToScreenMs.p50} ms`);

    const file = fs.existsSync(outFile) ? (JSON.parse(fs.readFileSync(outFile, "utf8")) as Record<string, unknown>) : {};
    const count = (k: string) => Number(info[`count_${k}`] ?? 0);
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
    file[label] = {
      measuredAt: new Date().toISOString().slice(0, 10),
      baseCommit: git("rev-parse", "--short", "HEAD"),
      machine: { cpu: os.cpus()[0]?.model.trim(), cores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release().split("-")[0]}`, node: process.version },
      dataset: { series: count("series"), games: count("game"), draftActions: count("draft_action"), playerGames: count("player_game"), databaseMB: Number((fs.statSync(env().gridDb).size / 1e6).toFixed(1)) },
      ingest: ingestResult,
      engine: engineResult,
      serverReadyMs,
      http: httpResult,
      browser,
    };
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, `${JSON.stringify(file, null, 2)}\n`);
    console.log(`wrote ${path.relative(root, outFile)}`);
  } finally {
    server.kill("SIGTERM");
    agent.destroy();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

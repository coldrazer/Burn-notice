/**
 * make site: regenerate everything on the public pages that comes from a measurement or from
 * code, so no published number is typed by hand:
 *
 *   docs/assets/charts/*.svg   from docs/benchmarks.json and docs/backtest.json
 *   BENCHMARKS.md              the full tables
 *   README.md, docs/index.html the blocks between <!-- bench:start --> and <!-- bench:end -->
 *   docs/assets/demo.js        the playable demo: the app's scoring code + synthetic pools
 */

import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { POOL_TOP_N, buildPools } from "../src/domain/scoring";
import { gridDb } from "../src/server/db";
import { env } from "../src/server/env";
import { type RosterPlayer, buildInfo, champions, currentRoster, playerGameRows, team } from "../src/server/gridQueries";
import type { DemoData } from "./site-demo";

const root = path.resolve(process.cwd(), "..");
const docs = path.join(root, "docs");
const OPPONENT = "Midwinter Post";

interface Stat { n: number; p50: number; p95: number; p99: number; max: number }
interface Run {
  measuredAt: string;
  machine: { cpu: string; cores: number; memoryGB: number; os: string; node: string };
  dataset: { series: number; games: number; draftActions: number; playerGames: number; databaseMB: number };
  ingest: { jsonGB: number; coldSeconds: number; cachedSeconds: number; feeds: number; compressedMB: number; runs: number };
  engine: { buildPoolsMs: Stat; burnListMs: Stat; fullDraftMs: Stat; replayAll: { games: number; fearlessViolations: number; ms: number; gamesPerSecond: number } };
  serverReadyMs: number;
  http: { latencyMs: Record<string, Stat>; lockWriteMs: Stat; requestsPerSecond: Record<string, number>; raceForOneStep: { clients: number; won: number; refused: number; stored: number } };
  browser: { warRoomLoadMs: { firstPaint: Stat; boardVisible: Stat; interactive: Stat }; lockToScreenMs: Stat };
}
type Rates = Record<string, { top1: number; top3: number; top5: number }>;
interface Backtest { playerGames: number; minHistory: number; overall: Rates; byStage: Record<string, { playerGames: number } & Rates> }

const read = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(docs, file), "utf8")) as T;
const bench = read<{ grid: Run; synthetic: Run }>("benchmarks.json");
const backtest = read<Backtest>("backtest.json");

const int = (n: number) => n.toLocaleString("en-US");
const msText = (x: number) => (x >= 10 ? `${Math.round(x)} ms` : `${x < 1 ? x.toFixed(2) : x.toFixed(1)} ms`);
const both = (s: Stat) => `${msText(s.p50)} / ${msText(s.p95)}`;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/* ---------- charts ---------- */

const C = { panel: "#12151a", ink: "#e6e8eb", muted: "#9aa3b2", grid: "#2a3039", accent: "#338ced", rest: "#6b7686" };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

interface Bar { label: string; value: number; text: string; accent?: boolean }
function barChart(o: { title: string; subtitle: string; bars: Bar[]; max: number; ticks: number[]; tick: (n: number) => string; alt: string }): string {
  const W = 880, left = 250, right = 90, top = 92, band = 44, thick = 20;
  const H = top + o.bars.length * band + 44;
  const x = (v: number) => left + (v / o.max) * (W - left - right);
  const bottom = top + o.bars.length * band;
  const bar = (y: number, v: number, fill: string) => {
    const w = Math.max(x(v) - left, 2), r = Math.min(4, w);
    return `<path d="M${left} ${y}h${(w - r).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${r}v${thick - 2 * r}a${r} ${r} 0 0 1 -${r} ${r}h-${(w - r).toFixed(1)}z" fill="${fill}"/>`;
  };
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(o.alt)}" font-family="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif">`,
    `<title>${esc(o.alt)}</title>`,
    `<rect width="${W}" height="${H}" rx="8" fill="${C.panel}"/>`,
    `<text x="24" y="36" fill="${C.ink}" font-size="18" font-weight="600">${esc(o.title)}</text>`,
    `<text x="24" y="60" fill="${C.muted}" font-size="14">${esc(o.subtitle)}</text>`,
    ...o.ticks.map((t) => `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="${top - 6}" y2="${bottom}" stroke="${C.grid}"/><text x="${x(t).toFixed(1)}" y="${bottom + 22}" fill="${C.muted}" font-size="13" text-anchor="middle">${esc(o.tick(t))}</text>`),
    ...o.bars.map((b, i) => {
      const y = top + i * band + (band - thick) / 2 - 3;
      const mid = y + thick / 2 + 5;
      return `<g><title>${esc(`${b.label}: ${b.text}`)}</title>${bar(y, b.value, b.accent ? C.accent : C.rest)}<text x="${left - 14}" y="${mid}" fill="${C.ink}" font-size="14" text-anchor="end"${b.accent ? ' font-weight="600"' : ""}>${esc(b.label)}</text><text x="${(x(b.value) + 8).toFixed(1)}" y="${mid}" fill="${C.ink}" font-size="14" font-weight="600">${esc(b.text)}</text></g>`;
    }),
    "</svg>\n",
  ].join("\n");
}

const g = bench.grid;
const methods: [string, string][] = [
  ["blend", "Comfort + role meta (not built)"],
  ["role meta", "Role meta, last 90 days"],
  ["comfort", "Comfort (in the app)"],
  ["most played", "Player's most played"],
  ["last played", "Player's last played"],
];
const waitBars: Bar[] = (
  [
    ["Pick saved to the database", g.http.lockWriteMs.p50],
    ["Enter key to updated board", g.browser.lockToScreenMs.p50],
    ["War Room: first paint", g.browser.warRoomLoadMs.firstPaint.p50],
    ["War Room: board visible", g.browser.warRoomLoadMs.boardVisible.p50],
    ["War Room: ready to draft", g.browser.warRoomLoadMs.interactive.p50],
  ] as [string, number][]
).map(([label, value]) => ({ label, value, text: msText(value), accent: true }));
fs.mkdirSync(path.join(docs, "assets", "charts"), { recursive: true });
fs.writeFileSync(
  path.join(docs, "assets", "charts", "wait.svg"),
  barChart({
    title: "What a coach waits for",
    subtitle: `Median time in milliseconds, ${int(g.dataset.games)} pro games loaded, ${g.machine.cores} CPU cores`,
    bars: waitBars,
    max: 800,
    ticks: [0, 200, 400, 600, 800],
    tick: int,
    alt: `Median waits: ${waitBars.map((b) => `${b.label} ${b.text}`).join(", ")}.`,
  }),
);
const hitBars: Bar[] = methods.map(([k, label]) => {
  const v = backtest.overall[k]?.top3 ?? 0;
  return { label, value: v * 100, text: pct(v), accent: k === "comfort" };
});
fs.writeFileSync(
  path.join(docs, "assets", "charts", "backtest.svg"),
  barChart({
    title: "How often a player's actual pick was in the top 3",
    subtitle: `${int(backtest.playerGames)} player-games, each ranked using only earlier series`,
    bars: hitBars,
    max: 70,
    ticks: [0, 20, 40, 60],
    tick: (n) => `${n}%`,
    alt: `Top-3 hit rate: ${hitBars.map((b) => `${b.label} ${b.text}`).join(", ")}.`,
  }),
);

/* ---------- tables ---------- */

const s = bench.synthetic;
const summaryRows: [string, string, string][] = [
  ["Data", `${int(g.dataset.series)} series, ${int(g.dataset.games)} games`, `${int(s.dataset.series)} series, ${int(s.dataset.games)} games`],
  ["Full ingest, nothing cached", `**${g.ingest.coldSeconds.toFixed(1)} s** for ${g.ingest.jsonGB} GB of JSON`, `${s.ingest.coldSeconds.toFixed(1)} s`],
  ["Enter key to updated board", `**${both(g.browser.lockToScreenMs)}**`, both(s.browser.lockToScreenMs)],
  ["Pick checked and saved", both(g.http.lockWriteMs), both(s.http.lockWriteMs)],
  ["War Room ready to draft, cold browser", both(g.browser.warRoomLoadMs.interactive), both(s.browser.warRoomLoadMs.interactive)],
  ["One Burn List ranking", both(g.engine.burnListMs), both(s.engine.burnListMs)],
  ["Replay every series through the rules engine", `${int(g.engine.replayAll.games)} games in ${g.engine.replayAll.ms} ms, **${g.engine.replayAll.fearlessViolations} Fearless violations**`, `${int(s.engine.replayAll.games)} games in ${s.engine.replayAll.ms} ms, ${s.engine.replayAll.fearlessViolations} violations`],
  [`${g.http.raceForOneStep.clients} clients race to lock one step`, `${g.http.raceForOneStep.won} got it, ${g.http.raceForOneStep.refused} refused`, `${s.http.raceForOneStep.won} got it, ${s.http.raceForOneStep.refused} refused`],
];
const mdTable = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const html = (t: string) => t.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
const htmlTable = (head: string[], rows: string[][]) =>
  `<table>\n<thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead>\n<tbody>\n${rows.map((r) => `<tr><th scope="row">${html(r[0] ?? "")}</th>${r.slice(1).map((c) => `<td>${html(c)}</td>`).join("")}</tr>`).join("\n")}\n</tbody>\n</table>`;
const head = ["Median / 95th percentile", "GRID pro data", "Synthetic season"];
const machine = `${g.machine.cores} vCPU ${g.machine.cpu.replace(/\((R|TM)\)/g, "")}, ${g.machine.memoryGB} GB RAM, ${g.machine.os}, Node ${g.machine.node.slice(1)}`;

function fill(file: string, content: string): void {
  const full = path.join(root, file);
  const text = fs.readFileSync(full, "utf8");
  const next = text.replace(/(<!-- bench:start[^>]*-->)[\s\S]*?(<!-- bench:end -->)/, (_, a: string, b: string) => `${a}\n${content}\n${b}`);
  if (!/<!-- bench:start/.test(text)) throw new Error(`${file} has no bench:start marker`);
  fs.writeFileSync(full, next);
}

const latency = (r: Run) => Object.entries(r.http.latencyMs).map(([k, v]) => [k, msText(v.p50), msText(v.p95), msText(v.p99), int(v.n)]);
const statRow = (name: string, v: Stat) => [name, msText(v.p50), msText(v.p95), msText(v.p99), int(v.n)];
const o = backtest.overall;
fs.writeFileSync(
  path.join(root, "BENCHMARKS.md"),
  `<!-- Generated by \`make site\` from docs/benchmarks.json and docs/backtest.json. Don't edit by hand. -->

# Benchmarks

Measured ${g.measuredAt} on a small cloud machine: ${machine}. The load generator, the browser
and the server share those ${g.machine.cores} cores, so a laptop should do better. Production build, local SQLite
files, no network.

Run them yourself with \`make bench\`. Without the GRID data it measures the synthetic season
from \`burn synth\`, which anyone can generate.

## Summary

${mdTable(head, summaryRows)}

![Bar chart of median waits](docs/assets/charts/wait.svg)

## Does the comfort model know what players pick?

Partly, and it's worth knowing where it stops. For ${int(backtest.playerGames)} player-games (each player with at
least ${backtest.minHistory} earlier games), every method ranked the champions still open using only games played
before that series began. The table shows how often the real pick was in the top 1, 3 or 5.

${mdTable(["Ranking", "Top 1", "Top 3", "Top 5"], methods.map(([k, label]) => [k === "comfort" ? `**${label}**` : label, ...(["top1", "top3", "top5"] as const).map((t) => pct(o[k]?.[t] ?? 0))]))}

![Bar chart of top-3 hit rates](docs/assets/charts/backtest.svg)

- **Comfort beats a player's own raw history.** Weighting by recency and win rate adds
  ${((( o.comfort?.top3 ?? 0) - (o["most played"]?.top3 ?? 0)) * 100).toFixed(1)} points of top-3 accuracy over simply counting games.
- **It doesn't beat the meta.** Ranking champions by how much *everyone* in that role has
  picked them lately does better (${pct(o["role meta"]?.top3 ?? 0)} against ${pct(o.comfort?.top3 ?? 0)}).
- **Combining them does best.** An untuned, equal-weight blend reaches ${pct(o.blend?.top3 ?? 0)}. It isn't in
  the app yet; it's the clearest next improvement to the model.
- **It holds across a series.** Comfort's top-3 rate is ${Object.entries(backtest.byStage).map(([k, v]) => `${pct((v as unknown as Rates).comfort?.top3 ?? 0)} in ${k}`).join(", ")}.

The Burn List isn't a pick predictor: it ranks what a pick is worth to you and takes from
them. This measures only the comfort scores it's built on. Reproduce it with \`make backtest\`.

## Server response times (GRID data)

One client, keep-alive, full response read.

${mdTable(["Route", "Median", "95th", "99th", "Requests"], [...latency(g), statRow("Lock a pick (write)", g.http.lockWriteMs)])}

With 8 clients in a closed loop: ${g.http.requestsPerSecond["War Room page"]} War Room pages or ${int(g.http.requestsPerSecond["Scenario API"] ?? 0)} scenario reads per second.
This is a single-user app, so that's headroom rather than a target.

## In the browser (GRID data)

Chrome with an empty cache for every load; the marks are taken inside the page.

${mdTable(["Moment", "Median", "95th", "99th", "Samples"], [
  statRow("First paint", g.browser.warRoomLoadMs.firstPaint),
  statRow("Board visible", g.browser.warRoomLoadMs.boardVisible),
  statRow("Ready to draft (keyboard live)", g.browser.warRoomLoadMs.interactive),
  statRow("Enter key to updated board", g.browser.lockToScreenMs),
])}

About 300 ms between first paint and the visible board is React pacing how it reveals
streamed content, not work the app is doing.

## Rules engine and scoring (GRID data)

${mdTable(["Operation", "Median", "95th", "99th", "Runs"], [
  statRow("Rank the Burn List", g.engine.burnListMs),
  statRow("Build ten players' pools", g.engine.buildPoolsMs),
  statRow("Validate a full 20-step draft", g.engine.fullDraftMs),
])}

Replaying all ${int(g.engine.replayAll.games)} complete recorded games takes ${g.engine.replayAll.ms} ms (${int(g.engine.replayAll.gamesPerSecond)} games per second) and finds
${g.engine.replayAll.fearlessViolations} Fearless violations. The other ${int(g.dataset.games - g.engine.replayAll.games)} games contain, or come after, a gap in
the recorded draft, so the replay skips them.

## Ingest

${mdTable(["", "GRID pro data", "Synthetic season"], [
  ["Feeds", int(g.ingest.feeds), int(s.ingest.feeds)],
  ["Compressed", `${g.ingest.compressedMB} MB`, `${s.ingest.compressedMB} MB`],
  ["JSON after decompression", `${g.ingest.jsonGB} GB`, `${(s.ingest.jsonGB * 1000).toFixed(0)} MB`],
  ["Resulting database", `${g.dataset.databaseMB} MB`, `${s.dataset.databaseMB} MB`],
  ["Nothing cached", `${g.ingest.coldSeconds.toFixed(1)} s`, `${s.ingest.coldSeconds.toFixed(1)} s`],
  ["Unchanged feeds cached", `${g.ingest.cachedSeconds.toFixed(1)} s`, `${s.ingest.cachedSeconds.toFixed(1)} s`],
])}

Median of ${g.ingest.runs} runs, including process start-up. The ingest streams each feed and parses only the
last full series state, which is why it can skip most of the JSON.
`,
);
fill("README.md", mdTable(head, summaryRows));
fill("docs/index.html", htmlTable(head, summaryRows));

/* ---------- playable demo ---------- */

async function demo(): Promise<void> {
  const grid = gridDb();
  const info = buildInfo(grid);
  if (info.synthetic !== "1") throw new Error("the public demo must be built from synthetic data; run `make site`");
  const them = (grid.prepare("SELECT id FROM team WHERE name = ?").get(OPPONENT) as { id: string } | undefined)?.id;
  if (!them) throw new Error(`no team called ${OPPONENT} in the synthetic season`);
  const names = new Map(champions(grid).map((c) => [c.id, c.name]));
  const rosters = [env().ourTeamId, them].map((id) => ({ id, players: currentRoster(grid, id) }));
  const pools = buildPools(playerGameRows(grid, rosters.flatMap((r) => r.players.map((p) => p.playerId))), info.data_as_of ?? "");
  const side = (r: { id: string; players: RosterPlayer[] } | undefined): DemoData["us"] => ({
    name: team(grid, r?.id ?? "")?.name ?? "",
    players: (r?.players ?? []).map((p) => ({
      id: p.playerId,
      name: p.name,
      role: p.role,
      pool: (pools.get(p.playerId) ?? []).slice(0, POOL_TOP_N + 6).map((e) => ({ ...e, championId: names.get(e.championId) ?? "", comfort: Number(e.comfort.toFixed(3)), weightedGames: Number(e.weightedGames.toFixed(3)) })),
    })),
  });
  const data: DemoData = { us: side(rosters[0]), them: side(rosters[1]) };
  await build({
    entryPoints: [path.join(process.cwd(), "scripts", "site-demo.ts")],
    outfile: path.join(docs, "assets", "demo.js"),
    bundle: true,
    minify: true,
    target: "es2022",
    format: "iife",
    define: { DEMO_DATA: JSON.stringify(data) },
    banner: { js: "/* Generated by `make site` from web/scripts/site-demo.ts. Synthetic data. */" },
  });
  console.log(`demo.js ${Math.round(fs.statSync(path.join(docs, "assets", "demo.js")).size / 1024)} KB, BENCHMARKS.md, charts, README and site tables rebuilt`);
}

demo().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

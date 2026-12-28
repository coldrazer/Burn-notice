/**
 * The playable demo on the GitHub Pages site: draft a best-of-five against a synthetic team
 * and watch Fearless drain both sides' pools. Browser code, bundled by build-site.ts. The
 * scoring and the expected-games maths are the app's own modules, not a copy.
 *
 * Simplified on purpose: no bans, and the opponent always answers with the most comfortable
 * champion it has left.
 */

import { expectedGamesAfterNext } from "../src/domain/fearless";
import { type PoolEntry, burnList, poolPressure } from "../src/domain/scoring";

interface DemoPlayer {
  id: string;
  name: string;
  role: string;
  pool: PoolEntry[];
}
export interface DemoData {
  us: { name: string; players: DemoPlayer[] };
  them: { name: string; players: DemoPlayer[] };
}
declare const DEMO_DATA: DemoData;

const { us, them } = DEMO_DATA;
const ROWS = 6;
const everyone = [...us.players, ...them.players];
const champions = new Set(everyone.flatMap((p) => p.pool.map((e) => e.championId)));
const poolsOf = (players: DemoPlayer[]) => new Map(players.map((p) => [p.id, p.pool]));

interface State {
  game: number;
  wins: [number, number];
  /** Champion -> the game it was picked in, by either side. */
  gone: Map<string, number>;
  /** Players who have picked in the current game, and what. */
  picked: Map<string, string>;
  justBurned: Set<string>;
}
const fresh = (): State => ({ game: 1, wins: [0, 0], gone: new Map(), picked: new Map(), justBurned: new Set() });
let state = fresh();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const open = () => new Set([...champions].filter((c) => !state.gone.has(c)));
const expected = () => expectedGamesAfterNext(5, state.wins[0], state.wins[1]);
const drafted = () => us.players.every((p) => state.picked.has(p.id));
const over = () => Math.max(...state.wins) === 3;

function take(player: DemoPlayer, champion: string): void {
  state.gone.set(champion, state.game);
  state.picked.set(player.id, champion);
  state.justBurned.add(champion);
}

function pick(playerId: string, champion: string): void {
  const player = us.players.find((p) => p.id === playerId);
  if (!player) return;
  state.justBurned = new Set();
  take(player, champion);
  // They answer with the most comfortable champion any player still to pick has left.
  const reply = them.players
    .filter((p) => !state.picked.has(p.id))
    .flatMap((p) => p.pool.filter((e) => !state.gone.has(e.championId)).map((e) => ({ p, e })))
    .sort((a, b) => b.e.comfort - a.e.comfort)[0];
  if (reply) take(reply.p, reply.e.championId);
  render();
}

function finish(weWon: boolean): void {
  state.wins = weWon ? [state.wins[0] + 1, state.wins[1]] : [state.wins[0], state.wins[1] + 1];
  state.justBurned = new Set();
  if (!over()) {
    state.game += 1;
    state.picked = new Map();
  }
  render();
}

function button(label: string, onClick: () => void, className = "btn"): HTMLButtonElement {
  const b = el("button", className, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

function burnPanel(): HTMLElement {
  const panel = el("div", "side side-us", el("h3", "", us.name));
  const made = us.players.filter((p) => state.picked.has(p.id));
  if (over()) {
    const won = state.wins[0] === 3;
    panel.append(
      el("p", "", `Series over: ${won ? us.name : them.name} win ${Math.max(...state.wins)}–${Math.min(...state.wins)}. ${state.gone.size} champions were used up along the way.`),
      button("Draft another series", () => {
        state = fresh();
        render();
      }),
    );
    return panel;
  }
  if (drafted()) {
    panel.append(
      el("p", "", `Game ${state.game} is drafted: ${made.map((p) => state.picked.get(p.id)).join(", ")}. All ten picks are now gone for the rest of the series. Who won it?`),
      el("div", "row", button(`${us.name} won`, () => finish(true)), button(`${them.name} won`, () => finish(false), "btn btn-quiet")),
    );
    return panel;
  }
  const rows = burnList({ ourPools: poolsOf(us.players), theirPools: poolsOf(them.players), available: open(), futureGames: expected() })
    .filter((r) => r.ourPlayerId && !state.picked.has(r.ourPlayerId))
    .slice(0, ROWS);
  const body = el("tbody");
  for (const r of rows) {
    const who = us.players.find((p) => p.id === r.ourPlayerId);
    const b = button(r.championId, () => pick(r.ourPlayerId ?? "", r.championId), "pick");
    b.setAttribute("aria-label", `Pick ${r.championId} for ${who?.name ?? "us"}`);
    body.append(
      el(
        "tr",
        "",
        el("td", "", b, el("span", "who", `${who?.role} ${who?.name}`)),
        el("td", "num", r.now.toFixed(1)),
        el("td", "num up", r.denies.toFixed(1)),
        el("td", "num down", r.costs.toFixed(1)),
        el("td", "num total", r.score.toFixed(1)),
      ),
    );
  }
  const head = el("tr", "", ...["Pick", "Now", "Denies", "Costs", "Burn"].map((h, i) => {
    const th = el("th", i ? "num" : "", h);
    th.scope = "col";
    return th;
  }));
  panel.append(
    el("p", "", made.length ? `Picked so far: ${made.map((p) => state.picked.get(p.id)).join(", ")}.` : "Choose a champion. They answer, and both picks are gone for the series."),
    el("table", "burn", el("thead", "", head), body),
  );
  return panel;
}

function poolPanel(): HTMLElement {
  const panel = el("div", "side side-them", el("h3", "", them.name));
  const gone = new Set(state.gone.keys());
  for (const p of them.players) {
    const pressure = poolPressure(p.pool, gone);
    const left = Math.round(pressure.pctLeft * 100);
    const top = [...pressure.open, ...pressure.gone].sort((a, b) => b.comfort - a.comfort);
    const chips = el("ul", "chips");
    for (const e of top) {
      const at = state.gone.get(e.championId);
      const chip = el("li", at ? `gone${state.justBurned.has(e.championId) ? " burning" : ""}` : "", e.championId);
      if (at) chip.title = `Picked in game ${at}`;
      chips.append(chip);
    }
    const bar = el("div", "bar", el("i"));
    (bar.firstChild as HTMLElement).style.width = `${left}%`;
    bar.setAttribute("aria-hidden", "true");
    panel.append(el("div", "player", el("div", "row spread", el("span", "", el("span", "who", p.role), ` ${p.name}`), el("span", "num", `${left}% left`)), bar, chips));
  }
  return panel;
}

function render(): void {
  const root = document.getElementById("demo");
  const status = document.getElementById("demo-status");
  if (!root || !status) return;
  const had = root.contains(document.activeElement);
  status.textContent = over()
    ? `Final score ${state.wins[0]}–${state.wins[1]}.`
    : `Game ${state.game} of a best of five, ${state.wins[0]}–${state.wins[1]}. ${expected().toFixed(1)} more games expected after this one.`;
  root.replaceChildren(burnPanel(), poolPanel());
  if (had) root.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
}

render();

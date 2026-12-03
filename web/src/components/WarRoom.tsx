"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import {
  DRAFT_ORDER,
  DraftError,
  type GameState,
  type SeriesState,
  type Side,
  type Who,
  canStartNextGame,
  currentGame,
  fearlessLocks,
  futureUnavailable,
  lockAction,
  nextStep,
  other,
  planningContext,
  score,
  seriesWinner,
  sideOf,
  usedInGame,
} from "@/domain/fearless";
import { pct, rateText } from "@/domain/scout";
import { type PoolEntry, buildPools, burnList, poolPressure } from "@/domain/scoring";
import type { RosterPlayer } from "@/server/gridQueries";
import type { WarRoomBundle } from "@/server/pageData";
import { ApiError, postScenario } from "./api";

type Status = "idle" | "pending";

const sideText: Record<Side, string> = { blue: "text-blue-side", red: "text-red-side" };
const sideBorder: Record<Side, string> = { blue: "border-blue-side", red: "border-red-side" };

function rosterPools(roster: RosterPlayer[], pools: Map<string, PoolEntry[]>): Map<string, PoolEntry[]> {
  return new Map(roster.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
}

function slotsFor(game: GameState, who: Who, kind: "ban" | "pick"): number[] {
  const role = game.firstPick === who ? "F" : "S";
  return DRAFT_ORDER.filter((s) => s.by === role && s.kind === kind).map((s) => s.seq);
}

export function WarRoom({ bundle }: { bundle: WarRoomBundle }) {
  const [series, setSeries] = useState<SeriesState>(bundle.view.series);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const id = bundle.view.meta.id;

  const names = useMemo(() => new Map(bundle.champions.map((c) => [c.id, c.name])), [bundle.champions]);
  const nameOf = (cid: string) => names.get(cid) ?? cid;
  const pools = useMemo(() => buildPools(bundle.poolRows, bundle.asOf), [bundle.poolRows, bundle.asOf]);
  const ourPools = useMemo(() => rosterPools(bundle.ourRoster, pools), [pools, bundle.ourRoster]);
  const theirPools = useMemo(() => rosterPools(bundle.theirRoster, pools), [pools, bundle.theirRoster]);
  const playerName = useMemo(
    () => new Map([...bundle.ourRoster, ...bundle.theirRoster].map((p) => [p.playerId, p.name])),
    [bundle.ourRoster, bundle.theirRoster],
  );

  const game = currentGame(series);
  const shown = series.games.find((g) => g.gameNumber === (viewing ?? game.gameNumber)) ?? game;
  const step = nextStep(game);
  const winner = seriesWinner(series);
  const tally = score(series);
  const locks = fearlessLocks(series, game.gameNumber);
  const used = usedInGame(game);
  const futureGone = futureUnavailable(series);
  const availableNow = new Set(bundle.champions.map((c) => c.id).filter((cid) => !used.has(cid) && !locks.has(cid)));
  const plan = planningContext(series);
  const gamesLeft = plan?.gamesLeft ?? 0;
  const burn = plan
    ? burnList({
        ourPools,
        theirPools,
        available: new Set(bundle.champions.map((c) => c.id).filter((cid) => !plan.unavailable.has(cid))),
        gamesLeft,
        nameOf,
        limit: 12,
      })
    : [];
  const teamName = (who: Who) => (who === "us" ? bundle.us.name : bundle.them.name);

  async function run(action: () => Promise<SeriesState>, optimistic?: SeriesState) {
    if (status === "pending") return;
    const before = series;
    setError(null);
    setStatus("pending");
    if (optimistic) setSeries(optimistic);
    try {
      setSeries(await action());
      setViewing(null);
    } catch (e) {
      setSeries(before);
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setStatus("idle");
    }
  }

  function lock(championId: string) {
    if (!step) return;
    let optimistic: SeriesState;
    try {
      optimistic = lockAction(series, championId);
    } catch (e) {
      setError(e instanceof DraftError ? e.message : "Can't lock that champion.");
      return;
    }
    setQuery("");
    void run(
      async () =>
        (await postScenario(`/api/scenarios/${id}/actions`, { gameNumber: game.gameNumber, seq: step.seq, championId })).series,
      optimistic,
    ).then(() => searchRef.current?.focus());
  }

  const undoLast = () => void run(async () => (await postScenario(`/api/scenarios/${id}/undo`)).series);
  const setWin = (who: Who) =>
    void run(async () => (await postScenario(`/api/scenarios/${id}/winner`, { gameNumber: game.gameNumber, winner: who })).series);

  const filtered = bundle.champions.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  const firstOpen = filtered.find((c) => availableNow.has(c.id));

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold">{bundle.view.meta.name}</h1>
        <span className="tabular text-lg" aria-label={`Series score ${tally.us} to ${tally.them}`}>
          {bundle.us.name} {tally.us}–{tally.them} {bundle.them.name}
        </span>
        <span className="text-sm text-muted">
          Bo{series.bestOf} · Fearless {series.fearless}
        </span>
        <span className="ml-auto flex gap-3 text-sm">
          <Link className="text-muted hover:text-ink" href={`/scout/${bundle.them.id}`}>
            Full scout
          </Link>
          <Link className="text-muted hover:text-ink" href={`/sheet/${id}`}>
            Prep sheet
          </Link>
        </span>
      </header>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-4">
          <nav aria-label="Games" className="flex gap-2">
            {series.games.map((g) => (
              <button
                key={g.gameNumber}
                type="button"
                onClick={() => setViewing(g.gameNumber === game.gameNumber ? null : g.gameNumber)}
                aria-current={g.gameNumber === shown.gameNumber ? "page" : undefined}
                className={`rounded border px-3 py-1 text-sm ${g.gameNumber === shown.gameNumber ? "border-accent text-ink" : "border-line text-muted"}`}
              >
                Game {g.gameNumber}
                {g.winner && <span className="ml-1 text-xs">({g.winner === "us" ? "W" : "L"})</span>}
              </button>
            ))}
          </nav>

          <Board game={shown} live={shown.gameNumber === game.gameNumber ? step?.seq : undefined} teamName={teamName} nameOf={nameOf} />

          <section aria-label="Draft controls" className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-panel p-3 text-sm">
            <p className="flex-1" role="status" aria-live="polite">
              {winner ? (
                <strong>
                  Series over: {teamName(winner)} win {Math.max(tally.us, tally.them)}–{Math.min(tally.us, tally.them)}.
                </strong>
              ) : step ? (
                <>
                  Game {game.gameNumber} · Next: <strong>{teamName(step.team)}</strong> {step.kind} (step {step.seq} of 20,{" "}
                  <span className={sideText[sideOf(game, step.team)]}>{sideOf(game, step.team)} side</span>)
                </>
              ) : game.winner ? (
                <>Game {game.gameNumber} won by {teamName(game.winner)}.</>
              ) : (
                <>Game {game.gameNumber} draft complete. Who won?</>
              )}
            </p>
            {!step && !game.winner && (
              <>
                <button type="button" disabled={status === "pending"} onClick={() => setWin("us")} className="rounded border border-positive px-3 py-1">
                  {bundle.us.name} won
                </button>
                <button type="button" disabled={status === "pending"} onClick={() => setWin("them")} className="rounded border border-negative px-3 py-1">
                  {bundle.them.name} won
                </button>
              </>
            )}
            <button
              type="button"
              onClick={undoLast}
              disabled={status === "pending" || (series.games.length === 1 && game.actions.length === 0)}
              className="rounded border border-line px-3 py-1 disabled:opacity-40"
            >
              Undo
            </button>
            {canStartNextGame(series) && (
              <NextGameForm
                key={game.gameNumber}
                nextNumber={game.gameNumber + 1}
                lastWinner={game.winner}
                lastSide={game.ourSide}
                disabled={status === "pending"}
                onStart={(ourSide, firstPick) =>
                  void run(async () =>
                    (await postScenario(`/api/scenarios/${id}/games`, { gameNumber: game.gameNumber + 1, ourSide, firstPick })).series,
                  )
                }
              />
            )}
          </section>
          {error && (
            <p role="alert" className="rounded border border-negative bg-panel px-3 py-2 text-sm text-negative">
              {error}
            </p>
          )}

          <section aria-labelledby="champions-heading" className="rounded-md border border-line bg-panel p-3">
            <div className="flex items-center gap-3">
              <h2 id="champions-heading" className="font-semibold">
                Champions
              </h2>
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && firstOpen && step) lock(firstOpen.id);
                }}
                aria-label="Search champions (Enter locks the first open match)"
                placeholder="Search, Enter to lock"
                disabled={!step || Boolean(winner)}
                className="w-64 rounded border border-line bg-surface px-2 py-1 text-sm"
              />
              <span className="text-xs text-muted">
                {locks.size} locked by Fearless · {used.size} used this game
              </span>
            </div>
            <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1.5">
              {filtered.map((c) => {
                const usedHere = used.get(c.id);
                const lockedIn = locks.get(c.id);
                const open = !usedHere && lockedIn === undefined;
                const reason = usedHere
                  ? `${usedHere.kind === "ban" ? "Banned" : "Picked"} by ${teamName(usedHere.team)} this game`
                  : lockedIn !== undefined
                    ? `Locked: picked in game ${lockedIn}`
                    : "Available";
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      title={`${c.name}: ${reason}`}
                      aria-label={`${c.name}, ${reason}`}
                      disabled={!open || !step || status === "pending" || Boolean(winner)}
                      onClick={() => lock(c.id)}
                      className={`flex h-11 w-full items-center justify-between gap-1 truncate rounded border px-2 text-left text-xs ${
                        open
                          ? "border-line bg-panel-2 hover:border-accent"
                          : usedHere?.kind === "ban"
                            ? "border-ban/60 text-ban/80"
                            : usedHere
                              ? `${sideBorder[sideOf(game, usedHere.team)]} ${sideText[sideOf(game, usedHere.team)]}`
                              : "border-line text-locked line-through"
                      }`}
                    >
                      <span className="truncate">{c.name}</span>
                      {lockedIn !== undefined && <span className="shrink-0 no-underline">G{lockedIn}</span>}
                      {usedHere?.kind === "ban" && <span className="shrink-0">ban</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <aside className="space-y-4">
          <section aria-labelledby="burn-heading" className="rounded-md border border-line bg-panel p-3">
            <h2 id="burn-heading" className="font-semibold">
              Burn List
            </h2>
            <p className="mt-1 text-xs text-muted">
              {plan
                ? `For game ${plan.gameNumber}: picks we play well that also take the most from ${bundle.them.name} in the ${gamesLeft} game${gamesLeft === 1 ? "" : "s"} that can follow. Burn = Now + Denies − ½ Costs.`
                : "The series is decided."}
            </p>
            {!plan ? null : burn.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No open champion our roster has played.</p>
            ) : (
              <table className="tabular mt-2 w-full text-xs">
                <thead className="text-muted">
                  <tr>
                    <th className="py-1 text-left font-normal">Champion</th>
                    <th className="text-right font-normal">Now</th>
                    <th className="text-right font-normal">Denies</th>
                    <th className="text-right font-normal">Costs</th>
                    <th className="text-right font-normal">Burn</th>
                  </tr>
                </thead>
                <tbody>
                  {burn.map((r) => (
                    <tr key={r.championId} className="border-t border-line">
                      <td className="py-1.5">
                        <button
                          type="button"
                          className="text-left hover:underline disabled:no-underline"
                          disabled={!step || step.kind !== "pick" || step.team !== "us" || status === "pending"}
                          onClick={() => lock(r.championId)}
                          title={`Lock ${nameOf(r.championId)}`}
                        >
                          {nameOf(r.championId)}
                        </button>
                        <div className="text-muted">
                          {r.ourPlayerId ? `${playerName.get(r.ourPlayerId) ?? "?"} ${r.ourGames}g` : ""}
                          {r.theirPlayers.length > 0 &&
                            ` · theirs: ${r.theirPlayers.map((p) => `${playerName.get(p.playerId) ?? "?"} ${p.games}g`).join(", ")}`}
                        </div>
                      </td>
                      <td className="text-right">{r.now.toFixed(1)}</td>
                      <td className="text-right text-positive">{r.denies.toFixed(1)}</td>
                      <td className="text-right text-negative">{r.costs.toFixed(1)}</td>
                      <td className="text-right font-semibold">{r.score.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <PoolPressure title={`Pool Pressure: ${bundle.them.name}`} roster={bundle.theirRoster} pools={theirPools} gone={futureGone} nameOf={nameOf} />

          <section aria-labelledby="scout-heading" className="rounded-md border border-line bg-panel p-3 text-sm">
            <h2 id="scout-heading" className="font-semibold">
              Scout: {bundle.them.name}
            </h2>
            <p className="text-xs text-muted">
              {bundle.scout.games} games ({bundle.scout.wins} won) · {bundle.scout.lateGames} were game 3 or later
            </p>
            {bundle.scoutInsights.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {bundle.scoutInsights.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-muted">Not enough games for findings.</p>
            )}
            <table className="tabular mt-3 w-full text-xs">
              <caption className="pb-1 text-left text-muted">Their ban rates</caption>
              <thead className="text-muted">
                <tr>
                  <th className="text-left font-normal">Champion</th>
                  <th className="text-right font-normal">All</th>
                  <th className="text-right font-normal">G1–2</th>
                  <th className="text-right font-normal">G3–5</th>
                </tr>
              </thead>
              <tbody>
                {bundle.scout.bansBy.slice(0, 6).map((b) => (
                  <tr key={b.championId} className="border-t border-line">
                    <td className="py-1">{nameOf(b.championId)}</td>
                    <td className="text-right" title={rateText(b.all)}>{pct(b.all)}</td>
                    <td className="text-right text-muted" title={rateText(b.early)}>{pct(b.early)}</td>
                    <td className="text-right text-muted" title={rateText(b.late)}>{pct(b.late)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <PoolPressure title={`Our pools: ${bundle.us.name}`} roster={bundle.ourRoster} pools={ourPools} gone={futureGone} nameOf={nameOf} />
        </aside>
      </div>
    </div>
  );
}

function Board({
  game,
  live,
  teamName,
  nameOf,
}: {
  game: GameState;
  live: number | undefined;
  teamName: (who: Who) => string;
  nameOf: (id: string) => string;
}) {
  const bySeq = new Map(game.actions.map((a) => [a.seq, a]));
  const blue: Who = game.ourSide === "blue" ? "us" : "them";
  const columns: [Who, Side][] = [
    [blue, "blue"],
    [other(blue), "red"],
  ];
  return (
    <section aria-label={`Game ${game.gameNumber} draft board`} className="grid gap-3 md:grid-cols-2">
      {columns.map(([who, side]) => (
        <div key={side} className={`rounded-md border-t-2 ${sideBorder[side]} border-x border-b border-x-line border-b-line bg-panel p-3`}>
          <h3 className="flex items-baseline justify-between text-sm">
            <span className={`font-semibold ${sideText[side]}`}>{teamName(who)}</span>
            <span className="text-xs text-muted">
              {side} side{game.firstPick === who ? " · first pick" : ""}
              {game.winner === who ? " · won" : ""}
            </span>
          </h3>
          <ol aria-label={`${teamName(who)} bans`} className="mt-2 grid grid-cols-5 gap-1">
            {slotsFor(game, who, "ban").map((seq) => (
              <Slot key={seq} seq={seq} live={live === seq} name={bySeq.has(seq) ? nameOf(bySeq.get(seq)?.championId ?? "") : null} kind="ban" />
            ))}
          </ol>
          <ol aria-label={`${teamName(who)} picks`} className="mt-2 grid grid-cols-5 gap-1">
            {slotsFor(game, who, "pick").map((seq) => (
              <Slot key={seq} seq={seq} live={live === seq} name={bySeq.has(seq) ? nameOf(bySeq.get(seq)?.championId ?? "") : null} kind="pick" side={side} />
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

function Slot({ seq, live, name, kind, side }: { seq: number; live: boolean; name: string | null; kind: "ban" | "pick"; side?: Side }) {
  const base = "flex h-12 flex-col justify-center truncate rounded border px-1.5 text-xs";
  const tone = live
    ? "border-accent bg-panel-2"
    : name
      ? kind === "ban"
        ? "border-ban/50 text-ban"
        : `border-line bg-panel-2 ${side ? sideText[side] : ""}`
      : "border-dashed border-line text-muted";
  return (
    <li className={`${base} ${tone}`} aria-current={live ? "step" : undefined} title={name ?? `Step ${seq}`}>
      <span className="text-[10px] text-muted">
        {kind} {seq}
      </span>
      <span className="truncate font-medium">{name ?? (live ? "now" : "")}</span>
    </li>
  );
}

function PoolPressure({
  title,
  roster,
  pools,
  gone,
  nameOf,
}: {
  title: string;
  roster: RosterPlayer[];
  pools: Map<string, PoolEntry[]>;
  gone: ReadonlySet<string>;
  nameOf: (id: string) => string;
}) {
  return (
    <section aria-label={title} className="rounded-md border border-line bg-panel p-3 text-sm">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-xs text-muted">Share of each player&apos;s top-8 comfort still open for later games.</p>
      <ul className="mt-2 space-y-2">
        {roster.map((p) => {
          const pressure = poolPressure(pools.get(p.playerId) ?? [], gone);
          const pctLeft = Math.round(pressure.pctLeft * 100);
          return (
            <li key={p.playerId}>
              <div className="flex items-baseline justify-between text-xs">
                <span>
                  <span className="text-muted">{p.role}</span> {p.name}
                </span>
                <span className="tabular">{pctLeft}% left</span>
              </div>
              <div
                className="mt-1 h-1.5 rounded bg-panel-2"
                role="meter"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pctLeft}
                aria-label={`${p.name} comfort left`}
              >
                <div className="h-1.5 rounded bg-accent" style={{ width: `${pctLeft}%` }} />
              </div>
              <div className="mt-0.5 truncate text-xs text-muted">
                Open: {pressure.open.slice(0, 3).map((e) => `${nameOf(e.championId)} (${e.games})`).join(", ") || "none"}
                {pressure.gone.length > 0 && <> · Gone: {pressure.gone.map((e) => nameOf(e.championId)).join(", ")}</>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NextGameForm({
  nextNumber,
  lastWinner,
  lastSide,
  disabled,
  onStart,
}: {
  nextNumber: number;
  lastWinner: Who | null;
  lastSide: Side;
  disabled: boolean;
  onStart: (ourSide: Side, firstPick: Who) => void;
}) {
  // Common default: the loser of the last game gets the choice; assume they take first pick.
  const [ourSide, setOurSide] = useState<Side>(lastSide === "blue" ? "red" : "blue");
  const [firstPick, setFirstPick] = useState<Who>(lastWinner === "us" ? "them" : "us");
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onStart(ourSide, firstPick);
      }}
    >
      <label className="text-xs">
        Our side{" "}
        <select value={ourSide} onChange={(e) => setOurSide(e.target.value as Side)} className="rounded border border-line bg-surface px-1 py-1">
          <option value="blue">Blue</option>
          <option value="red">Red</option>
        </select>
      </label>
      <label className="text-xs">
        First pick{" "}
        <select value={firstPick} onChange={(e) => setFirstPick(e.target.value as Who)} className="rounded border border-line bg-surface px-1 py-1">
          <option value="us">Us</option>
          <option value="them">Them</option>
        </select>
      </label>
      <button type="submit" disabled={disabled} className="rounded bg-accent px-3 py-1 font-medium text-surface">
        Start game {nextNumber}
      </button>
    </form>
  );
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DRAFT_ORDER,
  DraftError,
  availability,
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
  undo,
  undoExpectation,
  usedInGame,
} from "@/domain/fearless";
import { pct, rateText } from "@/domain/scout";
import { type PoolEntry, buildPools, burnList, poolPressure } from "@/domain/scoring";
import type { RosterPlayer } from "@/server/gridQueries";
import type { WarRoomBundle } from "@/server/pageData";
import { ApiError, postScenario } from "./api";
import { BanGlyph, ChampIcon, LockGlyph } from "./ChampIcon";
import { PanelBoundary } from "./PanelBoundary";

interface Toast {
  id: number;
  text: string;
  canUndo: boolean;
}

const sideText: Record<Side, string> = { blue: "text-blue-side", red: "text-red-side" };
const sideBorder: Record<Side, string> = { blue: "border-blue-side", red: "border-red-side" };
const TOAST_MS = 6000;

function rosterPools(roster: RosterPlayer[], pools: Map<string, PoolEntry[]>): Map<string, PoolEntry[]> {
  return new Map(roster.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
}

function slotsFor(game: GameState, who: Who, kind: "ban" | "pick"): number[] {
  const role = game.firstPick === who ? "F" : "S";
  return DRAFT_ORDER.filter((s) => s.by === role && s.kind === kind).map((s) => s.seq);
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function WarRoom({ bundle }: { bundle: WarRoomBundle }) {
  const [series, setSeries] = useState<SeriesState>(bundle.view.series);
  const [inflight, setInflight] = useState(0);
  const inflightRef = useRef(0);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  // The latest board, including queued optimistic changes; read by handlers between renders.
  const seriesRef = useRef<SeriesState>(bundle.view.series);
  const applySeries = (next: SeriesState) => {
    seriesRef.current = next;
    setSeries(next);
  };
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const toastSeq = useRef(0);
  const id = bundle.view.meta.id;

  const names = useMemo(() => new Map(bundle.champions.map((c) => [c.id, c.name])), [bundle.champions]);
  const icons = useMemo(() => new Set(bundle.iconIds), [bundle.iconIds]);
  const nameOf = useCallback((cid: string) => names.get(cid) ?? cid, [names]);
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
  const plan = planningContext(series);
  const gamesLeft = plan?.gamesLeft ?? 0;
  const burn = useMemo(
    () =>
      plan
        ? burnList({
            ourPools,
            theirPools,
            available: new Set(bundle.champions.map((c) => c.id).filter((cid) => !plan.unavailable.has(cid))),
            futureOpen: new Set(bundle.champions.map((c) => c.id).filter((cid) => !futureGone.has(cid))),
            futureGames: plan.expectedFutureGames,
            nameOf,
            limit: 12,
          })
        : [],
    [plan, futureGone, ourPools, theirPools, bundle.champions, nameOf],
  );
  const teamName = (who: Who) => (who === "us" ? bundle.us.name : bundle.them.name);
  const canUndo = !(series.games.length === 1 && game.actions.length === 0);
  const busy = inflight > 0;

  // Toasts disappear on their own; a newer toast replaces an older one.
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast((t) => (t?.id === toast.id ? null : t)), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /**
   * Every change runs through one queue, in order. Locks update the board at once
   * (optimistic) and the next one builds on that, so fast typing never drops a pick.
   * The server re-checks each step; if any change fails, the board reloads the true state.
   */
  function run(
    action: () => Promise<SeriesState>,
    opts: { optimistic?: SeriesState; toast?: string; canUndo?: boolean } = {},
  ): Promise<boolean> {
    setError(null);
    if (opts.optimistic) applySeries(opts.optimistic);
    inflightRef.current += 1;
    setInflight(inflightRef.current);
    const job = queueRef.current.then(async () => {
      try {
        const confirmed = await action();
        inflightRef.current -= 1;
        // Only adopt the server's copy once the queue is empty, so queued optimistic picks stay visible.
        if (inflightRef.current === 0) applySeries(confirmed);
        setViewing(null);
        if (opts.toast) setToast({ id: ++toastSeq.current, text: opts.toast, canUndo: opts.canUndo ?? false });
        return true;
      } catch (e) {
        inflightRef.current -= 1;
        setError(e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong.");
        try {
          const res = await fetch(`/api/scenarios/${id}`);
          if (res.ok) applySeries(((await res.json()) as { series: SeriesState }).series);
        } catch {
          setError("Lost contact with the local server. Reload the page.");
        }
        return false;
      } finally {
        setInflight(inflightRef.current);
      }
    });
    queueRef.current = job.then(() => undefined);
    return job;
  }

  function lock(championId: string) {
    const latest = seriesRef.current;
    const latestGame = currentGame(latest);
    const nextUp = nextStep(latestGame);
    if (!nextUp) return;
    let optimistic: SeriesState;
    try {
      optimistic = lockAction(latest, championId);
    } catch (e) {
      setError(e instanceof DraftError ? e.message : "Can't lock that champion.");
      return;
    }
    setQuery("");
    searchRef.current?.focus();
    void run(
      async () =>
        (
          await postScenario(`/api/scenarios/${id}/actions`, {
            gameNumber: latestGame.gameNumber,
            seq: nextUp.seq,
            championId,
          })
        ).series,
      {
        optimistic,
        toast: `${nextUp.kind === "ban" ? "Banned" : "Picked"} ${nameOf(championId)} for ${teamName(nextUp.team)} (step ${nextUp.seq}).`,
        canUndo: true,
      },
    );
  }

  function undoLast() {
    const latest = seriesRef.current;
    if (latest.games.length === 1 && currentGame(latest).actions.length === 0) return;
    const expect = undoExpectation(latest);
    let optimistic: SeriesState;
    try {
      optimistic = undo(latest).series;
    } catch {
      return; // nothing to undo
    }
    void run(async () => (await postScenario(`/api/scenarios/${id}/undo`, { expect })).series, {
      optimistic,
      toast: "Undone.",
    });
  }
  // The key handler always calls the latest undo without re-subscribing every render.
  const undoRef = useRef(undoLast);
  useEffect(() => {
    undoRef.current = undoLast;
  });

  const setWin = (who: Who) =>
    void run(async () => (await postScenario(`/api/scenarios/${id}/winner`, { gameNumber: game.gameNumber, winner: who })).series, {
      toast: `Game ${game.gameNumber}: ${teamName(who)} won.`,
      canUndo: true,
    });

  // Leaving while saves are queued would drop them: ask the browser to warn first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  // Keyboard: Cmd/Ctrl+K search · Backspace undo · 1-5 switch games · Esc clears search.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (e.key === "Escape" && document.activeElement === searchRef.current) {
        setQuery("");
        searchRef.current?.blur();
        return;
      }
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Backspace") {
        e.preventDefault();
        undoRef.current();
        return;
      }
      if (/^[1-5]$/.test(e.key)) {
        const n = Number(e.key);
        if (series.games.some((g) => g.gameNumber === n)) setViewing(n === currentGame(series).gameNumber ? null : n);
      }
    }
    window.addEventListener("keydown", onKey);
    // Lets tests (and anything else) know shortcuts are live after hydration.
    document.documentElement.dataset.warRoomReady = "1";
    return () => {
      window.removeEventListener("keydown", onKey);
      delete document.documentElement.dataset.warRoomReady;
    };
  }, [series]);

  const filtered = bundle.champions.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()));
  const button = "min-h-11 rounded-md px-3 text-sm disabled:opacity-40";

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="min-w-0 truncate text-xl font-semibold" title={bundle.view.meta.name}>
          {bundle.view.meta.name}
        </h1>
        <span className="tabular rounded-md bg-panel px-3 py-1 text-lg" aria-label={`Series score ${tally.us} to ${tally.them}`}>
          <span className="text-ink">{bundle.us.name}</span> <strong>{tally.us}</strong>
          <span className="text-muted">–</span>
          <strong>{tally.them}</strong> <span className="text-ink">{bundle.them.name}</span>
        </span>
        <span className="text-sm text-muted">
          Bo{series.bestOf} · Fearless {series.fearless}
        </span>
        <span className="ml-auto flex gap-1 text-sm">
          <Link className={`${button} flex items-center text-muted hover:text-ink`} href={`/scout/${bundle.them.id}`}>
            Full scout
          </Link>
          <Link className={`${button} flex items-center text-muted hover:text-ink`} href={`/sheet/${id}`}>
            Prep sheet
          </Link>
        </span>
      </header>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="min-w-0 space-y-4">
          <nav aria-label="Games" className="flex flex-wrap gap-2">
            {series.games.map((g) => (
              <button
                key={g.gameNumber}
                type="button"
                onClick={() => setViewing(g.gameNumber === game.gameNumber ? null : g.gameNumber)}
                aria-current={g.gameNumber === shown.gameNumber ? "page" : undefined}
                aria-keyshortcuts={String(g.gameNumber)}
                className={`${button} border ${g.gameNumber === shown.gameNumber ? "border-accent text-ink" : "border-line text-muted"}`}
              >
                Game {g.gameNumber}
                {g.winner && <span className="ml-1 text-xs">({g.winner === "us" ? "W" : "L"})</span>}
              </button>
            ))}
            {viewing !== null && (
              <span className="flex items-center text-xs text-muted">Viewing a finished game · press {game.gameNumber} to return</span>
            )}
          </nav>

          <PanelBoundary name="Draft board">
          <Board
            game={shown}
            live={shown.gameNumber === game.gameNumber ? step?.seq : undefined}
            teamName={teamName}
            nameOf={nameOf}
            icons={icons}
          />
          </PanelBoundary>

          <section aria-label="Draft controls" className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-panel p-3 text-sm">
            <p id="draft-status" className="min-w-0 flex-1" role="status" aria-live="polite">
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
                <button type="button" disabled={busy} onClick={() => setWin("us")} className={`${button} border border-positive`}>
                  {bundle.us.name} won
                </button>
                <button type="button" disabled={busy} onClick={() => setWin("them")} className={`${button} border border-negative`}>
                  {bundle.them.name} won
                </button>
              </>
            )}
            <span
              id="save-state"
              data-saving={busy ? "true" : "false"}
              aria-live="polite"
              className={`text-xs ${busy ? "text-ban" : "text-muted"}`}
            >
              {busy ? `Saving… (${inflight})` : "All saved"}
            </span>
            <button type="button" onClick={undoLast} disabled={!canUndo} aria-keyshortcuts="Backspace" className={`${button} border border-line`}>
              Undo
            </button>
            {canStartNextGame(series) && (
              <NextGameForm
                key={game.gameNumber}
                nextNumber={game.gameNumber + 1}
                lastWinner={game.winner}
                lastSide={game.ourSide}
                disabled={busy}
                onStart={(ourSide, firstPick) =>
                  void run(
                    async () =>
                      (await postScenario(`/api/scenarios/${id}/games`, { gameNumber: game.gameNumber + 1, ourSide, firstPick })).series,
                    { toast: `Game ${game.gameNumber + 1} started.`, canUndo: true },
                  )
                }
              />
            )}
          </section>
          {error && (
            <p role="alert" className="rounded-md border border-negative bg-panel px-3 py-2 text-sm text-negative">
              {error}
            </p>
          )}

          <p className="rounded-md border border-line bg-panel p-3 text-sm text-muted md:hidden">
            Read-only on a phone: the board, Burn List and pools are below. Draft on a tablet or laptop.
          </p>
          <PanelBoundary name="Champions">
          <section aria-labelledby="champions-heading" className="hidden rounded-md border border-line bg-panel p-3 md:block">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="champions-heading" className="font-semibold">
                Champions
              </h2>
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  // Read the latest board (including queued picks), not the last render.
                  const open = filtered.find((c) => availability(seriesRef.current, c.id).ok);
                  if (open) lock(open.id);
                }}
                aria-label="Search champions. Enter locks the first open match."
                aria-keyshortcuts="Meta+K Control+K"
                placeholder="Search · Enter locks · ⌘K"
                disabled={!step || Boolean(winner)}
                className="min-h-11 w-full rounded-md border border-line bg-surface px-3 text-sm sm:w-72"
              />
              <span className="text-xs text-muted">
                {locks.size} locked by Fearless · {used.size} used this game
              </span>
            </div>
            <p className="mt-2 hidden text-xs text-muted sm:block">
              Keys: <kbd>⌘/Ctrl K</kbd> search · <kbd>Enter</kbd> lock first match · <kbd>Backspace</kbd> undo ·{" "}
              <kbd>1–5</kbd> switch game · <kbd>Esc</kbd> clear
            </p>
            {filtered.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No champion matches &ldquo;{query}&rdquo;.</p>
            ) : (
              <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-1.5">
                {filtered.map((c) => {
                  const usedHere = used.get(c.id);
                  const lockedIn = locks.get(c.id);
                  const open = !usedHere && lockedIn === undefined;
                  const reason = usedHere
                    ? `${usedHere.kind === "ban" ? "Banned" : "Picked"} by ${teamName(usedHere.team)} this game`
                    : lockedIn !== undefined
                      ? `Locked: picked in game ${lockedIn}`
                      : "Available";
                  const tone = open
                    ? "border-line bg-panel-2 hover:border-accent"
                    : usedHere?.kind === "ban"
                      ? "border-ban/60 text-ban"
                      : usedHere
                        ? `${sideBorder[sideOf(game, usedHere.team)]} ${sideText[sideOf(game, usedHere.team)]}`
                        : "border-line text-locked";
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        title={`${c.name}: ${reason}`}
                        aria-label={`${c.name}, ${reason}`}
                        disabled={!open || !step || Boolean(winner)}
                        onClick={() => lock(c.id)}
                        className={`flex min-h-11 w-full items-center gap-2 rounded-md border px-1.5 text-left text-xs ${tone}`}
                      >
                        <ChampIcon id={c.id} name={c.name} hasIcon={icons.has(c.id)} size={30} dim={!open} />
                        <span className={`min-w-0 flex-1 truncate ${lockedIn !== undefined ? "line-through" : ""}`}>{c.name}</span>
                        {lockedIn !== undefined && (
                          <span className="flex shrink-0 items-center gap-0.5">
                            <LockGlyph />G{lockedIn}
                          </span>
                        )}
                        {usedHere?.kind === "ban" && <BanGlyph className="shrink-0" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          </PanelBoundary>
        </div>

        <aside className="min-w-0 space-y-4">
          <PanelBoundary name="Burn List">
          <section aria-labelledby="burn-heading" className="rounded-md border border-line bg-panel p-3">
            <h2 id="burn-heading" className="font-semibold">
              Burn List
            </h2>
            <p className="mt-1 text-xs text-muted">
              {plan
                ? `For game ${plan.gameNumber}: picks we play well that also take the most from ${bundle.them.name} in the games that can follow (${plan.expectedFutureGames.toFixed(1)} expected, at most ${gamesLeft}). Burn = Now + Denies − Costs.`
                : "The series is decided."}
            </p>
            {!plan ? null : burn.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No open champion our roster has played.</p>
            ) : (
              <table className="tabular mt-2 w-full text-xs">
                <thead className="text-muted">
                  <tr>
                    <th scope="col" className="py-1 text-left font-normal">
                      Champion
                    </th>
                    <th scope="col" className="text-right font-normal" title="Our most comfortable player's comfort, for this game">
                      Now
                    </th>
                    <th scope="col" className="pl-2 text-right font-normal" title="How much this pick shrinks their usable pools for the games expected to follow">
                      Denies
                    </th>
                    <th scope="col" className="pl-2 text-right font-normal" title="How much this pick shrinks our usable pools for the games expected to follow">
                      Costs
                    </th>
                    <th scope="col" className="pl-3 text-right font-normal">
                      Burn
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {burn.map((r) => {
                    const canPick = Boolean(step && step.kind === "pick" && step.team === "us" && plan?.gameNumber === game.gameNumber);
                    return (
                      <tr key={r.championId} className="border-t border-line">
                        <td className="py-1.5 pr-2">
                          <div className="flex items-center gap-2">
                            <ChampIcon id={r.championId} name={nameOf(r.championId)} hasIcon={icons.has(r.championId)} size={24} />
                            <button
                              type="button"
                              className="min-h-6 text-left font-medium hover:underline disabled:no-underline"
                              disabled={!canPick}
                              onClick={() => lock(r.championId)}
                              title={canPick ? `Pick ${nameOf(r.championId)} now` : nameOf(r.championId)}
                            >
                              {nameOf(r.championId)}
                            </button>
                          </div>
                          <div className="mt-0.5 text-muted">
                            {r.ourPlayerId ? `${playerName.get(r.ourPlayerId) ?? "?"} ${r.ourGames}g` : ""}
                            {r.theirPlayers.length > 0 &&
                              ` · theirs: ${r.theirPlayers.map((p) => `${playerName.get(p.playerId) ?? "?"} ${p.games}g`).join(", ")}`}
                          </div>
                        </td>
                        <td className="text-right">{r.now.toFixed(1)}</td>
                        <td className="pl-2 text-right text-positive">{r.denies.toFixed(1)}</td>
                        <td className="pl-2 text-right text-negative">{r.costs.toFixed(1)}</td>
                        <td className="pl-3 text-right font-semibold">{r.score.toFixed(1)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          </PanelBoundary>

          <PanelBoundary name="Pool Pressure">
          <PoolPressure title={`Pool Pressure: ${bundle.them.name}`} roster={bundle.theirRoster} pools={theirPools} gone={futureGone} nameOf={nameOf} icons={icons} />
          </PanelBoundary>

          <PanelBoundary name="Scout">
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
              <caption className="pb-1 text-left text-muted">Their ban rates (hover for samples)</caption>
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="text-left font-normal">Champion</th>
                  <th scope="col" className="text-right font-normal">All</th>
                  <th scope="col" className="text-right font-normal">G1–2</th>
                  <th scope="col" className="text-right font-normal">G3–5</th>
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

          </PanelBoundary>

          <PanelBoundary name="Our pools">
          <PoolPressure title={`Our pools: ${bundle.us.name}`} roster={bundle.ourRoster} pools={ourPools} gone={futureGone} nameOf={nameOf} icons={icons} />
          </PanelBoundary>
        </aside>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm shadow-pop"
        >
          <span>{toast.text}</span>
          {toast.canUndo && (
            <button type="button" onClick={undoLast} disabled={!canUndo} className="min-h-9 rounded-md px-2 font-medium text-accent">
              Undo
            </button>
          )}
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="min-h-9 px-1 text-muted">
            ×
          </button>
        </div>
      )}
    </div>
  );
}

function Board({
  game,
  live,
  teamName,
  nameOf,
  icons,
}: {
  game: GameState;
  live: number | undefined;
  teamName: (who: Who) => string;
  nameOf: (id: string) => string;
  icons: ReadonlySet<string>;
}) {
  const bySeq = new Map(game.actions.map((a) => [a.seq, a]));
  const blue: Who = game.ourSide === "blue" ? "us" : "them";
  const columns: [Who, Side][] = [
    [blue, "blue"],
    [other(blue), "red"],
  ];
  return (
    <section aria-labelledby={`board-heading-${game.gameNumber}`} className="grid gap-3 md:grid-cols-2">
      <h2 id={`board-heading-${game.gameNumber}`} className="sr-only">
        Game {game.gameNumber} draft board
      </h2>
      {columns.map(([who, side]) => (
        <div key={side} className={`rounded-md border-x border-b border-t-2 border-x-line border-b-line ${sideBorder[side]} bg-panel p-3`}>
          <h3 className="flex items-baseline justify-between gap-2 text-sm">
            <span className={`truncate font-semibold ${sideText[side]}`}>{teamName(who)}</span>
            <span className="shrink-0 text-xs text-muted">
              {side} side{game.firstPick === who ? " · first pick" : ""}
              {game.winner === who ? " · won" : ""}
            </span>
          </h3>
          {(["ban", "pick"] as const).map((kind) => (
            <ol key={kind} aria-label={`${teamName(who)} ${kind}s`} className="mt-2 grid grid-cols-5 gap-1">
              {slotsFor(game, who, kind).map((seq) => {
                const action = bySeq.get(seq);
                return (
                  <Slot
                    key={seq}
                    seq={seq}
                    live={live === seq}
                    championId={action?.championId ?? null}
                    name={action ? nameOf(action.championId) : null}
                    kind={kind}
                    side={side}
                    hasIcon={action ? icons.has(action.championId) : false}
                  />
                );
              })}
            </ol>
          ))}
        </div>
      ))}
    </section>
  );
}

function Slot({
  seq,
  live,
  championId,
  name,
  kind,
  side,
  hasIcon,
}: {
  seq: number;
  live: boolean;
  championId: string | null;
  name: string | null;
  kind: "ban" | "pick";
  side: Side;
  hasIcon: boolean;
}) {
  const tone = live
    ? "border-accent bg-panel-2"
    : name
      ? kind === "ban"
        ? "border-ban/50 text-ban"
        : `border-line bg-panel-2 ${sideText[side]}`
      : "border-dashed border-line text-muted";
  return (
    <li
      className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-1 text-center text-[11px] leading-tight ${tone}`}
      aria-current={live ? "step" : undefined}
      title={name ? `${kind} ${seq}: ${name}` : `${kind} ${seq}`}
    >
      {championId && name ? (
        <>
          <ChampIcon id={championId} name={name} hasIcon={hasIcon} size={28} dim={kind === "ban"} />
          <span className="w-full truncate font-medium">{name}</span>
        </>
      ) : (
        <>
          <span className="text-[10px] text-muted">
            {kind} {seq}
          </span>
          {live && <span className="font-medium">now</span>}
        </>
      )}
    </li>
  );
}

function PoolPressure({
  title,
  roster,
  pools,
  gone,
  nameOf,
  icons,
}: {
  title: string;
  roster: RosterPlayer[];
  pools: Map<string, PoolEntry[]>;
  gone: ReadonlySet<string>;
  nameOf: (id: string) => string;
  icons: ReadonlySet<string>;
}) {
  return (
    <section aria-label={title} className="rounded-md border border-line bg-panel p-3 text-sm">
      <h2 className="font-semibold">{title}</h2>
      <p className="text-xs text-muted">Share of each player&apos;s top-8 comfort still open for later games.</p>
      <ul className="mt-2 space-y-2.5">
        {roster.map((p) => {
          const pressure = poolPressure(pools.get(p.playerId) ?? [], gone);
          const pctLeft = Math.round(pressure.pctLeft * 100);
          const low = pctLeft < 50;
          return (
            <li key={p.playerId}>
              <div className="flex items-baseline justify-between text-xs">
                <span>
                  <span className="text-muted">{p.role}</span> {p.name}
                </span>
                <span className={`tabular ${low ? "text-negative" : ""}`}>
                  {low && <span className="sr-only">Low: </span>}
                  {pctLeft}% left
                </span>
              </div>
              <div
                className="mt-1 h-1.5 rounded bg-panel-2"
                role="meter"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pctLeft}
                aria-label={`${p.name} comfort left`}
              >
                <div className={`h-1.5 rounded ${low ? "bg-negative" : "bg-accent"}`} style={{ width: `${pctLeft}%` }} />
              </div>
              <div className="mt-1 flex items-center gap-1 text-xs text-muted">
                {pressure.open.slice(0, 4).map((e) => (
                  <span key={e.championId} title={`${nameOf(e.championId)}: ${e.games} games, ${e.wins} wins`}>
                    <ChampIcon id={e.championId} name={nameOf(e.championId)} hasIcon={icons.has(e.championId)} size={20} />
                  </span>
                ))}
                {pressure.gone.map((e) => (
                  <span key={e.championId} title={`${nameOf(e.championId)}: gone (picked)`}>
                    <ChampIcon id={e.championId} name={nameOf(e.championId)} hasIcon={icons.has(e.championId)} size={20} dim />
                  </span>
                ))}
                <span className="ml-1 truncate">
                  {pressure.open.length === 0 ? "nothing open" : `open: ${pressure.open.slice(0, 2).map((e) => nameOf(e.championId)).join(", ")}`}
                </span>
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
  const field = "min-h-11 rounded-md border border-line bg-surface px-2";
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
        <select value={ourSide} onChange={(e) => setOurSide(e.target.value as Side)} className={field}>
          <option value="blue">Blue</option>
          <option value="red">Red</option>
        </select>
      </label>
      <label className="text-xs">
        First pick{" "}
        <select value={firstPick} onChange={(e) => setFirstPick(e.target.value as Who)} className={field}>
          <option value="us">Us</option>
          <option value="them">Them</option>
        </select>
      </label>
      <button type="submit" disabled={disabled} className="min-h-11 rounded-md bg-accent px-4 font-medium text-on-accent">
        Start game {nextNumber}
      </button>
    </form>
  );
}

import Link from "next/link";
import { Suspense } from "react";
import { NotFoundState, Skeleton, handleDataError } from "@/components/States";
import { type Rate, type ScoutFilters, comparePatch, pct, rateText } from "@/domain/scout";
import { buildPools } from "@/domain/scoring";
import { scoutPage } from "@/server/pageData";

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function ScoutPage({ params, searchParams }: { params: Promise<{ teamId: string }>; searchParams: Search }) {
  return (
    <Suspense fallback={<Skeleton label="Loading scouting report" rows={8} />}>
      <Scout params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function one(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : undefined;
}

function parseFilters(sp: Record<string, string | string[] | undefined>): ScoutFilters {
  const side = one(sp.side);
  const last = Number.parseInt(one(sp.last) ?? "", 10);
  return {
    side: side === "blue" || side === "red" ? side : undefined,
    lastN: Number.isFinite(last) && last > 0 ? Math.min(last, 500) : undefined,
    event: one(sp.event)?.slice(0, 80),
    patchMin: one(sp.patch)?.slice(0, 12),
  };
}

function RateCell({ r }: { r: Rate }) {
  return (
    <td className="tabular py-1 text-right" title={rateText(r)}>
      {r.hits}/{r.of} <span className="text-muted">({pct(r)})</span>
    </td>
  );
}

async function Scout({ params, searchParams }: { params: Promise<{ teamId: string }>; searchParams: Search }) {
  const { teamId } = await params;
  if (!/^\d+$/.test(teamId)) return <NotFoundState what="Team" />;
  const filters = parseFilters(await searchParams);
  let data: Awaited<ReturnType<typeof scoutPage>>;
  try {
    data = await scoutPage(teamId, filters);
  } catch (error) {
    return handleDataError(error);
  }
  if (!data) return <NotFoundState what="Team" />;
  const { summary: s } = data;
  const name = (id: string) => data.champions[id] ?? id;
  const pools = buildPools(data.poolRows, data.asOf);
  const patches = [...data.patches].sort(comparePatch).reverse();
  const field = "min-h-11 rounded-md border border-line bg-surface px-2 text-sm";

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-xl font-semibold">Scouting: {data.team.name}</h1>
        <p className="text-sm text-muted">
          {s.games} games ({s.wins} won) · {s.earlyGames} in games 1–2 · {s.lateGames} in games 3–5 · first pick in{" "}
          {s.firstPickGames}
        </p>
      </header>

      <form className="flex flex-wrap items-end gap-3 rounded-md border border-line bg-panel p-3 text-sm" method="get">
        <label>
          Event
          <select name="event" defaultValue={filters.event ?? ""} className={`${field} ml-2`}>
            <option value="">All</option>
            {data.events.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
        </label>
        <label>
          From patch
          <select name="patch" defaultValue={filters.patchMin ?? ""} className={`${field} ml-2`}>
            <option value="">Any</option>
            {patches.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label>
          Side
          <select name="side" defaultValue={filters.side ?? ""} className={`${field} ml-2`}>
            <option value="">Both</option>
            <option value="blue">Blue</option>
            <option value="red">Red</option>
          </select>
        </label>
        <label>
          Last N games
          <input name="last" type="number" min={1} max={500} defaultValue={filters.lastN ?? ""} className={`${field} ml-2 w-20`} />
        </label>
        <button type="submit" className="min-h-11 rounded-md bg-accent px-4 font-medium text-on-accent">
          Apply
        </button>
        <Link href={`/scout/${data.team.id}`} className="flex min-h-11 items-center px-2 text-muted hover:text-ink">
          Reset
        </Link>
      </form>

      {s.games === 0 ? (
        <p role="status" className="rounded-md border border-line bg-panel p-4 text-sm text-muted">
          No games match these filters.
        </p>
      ) : (
        <>
          {data.insights.length > 0 && (
            <section aria-labelledby="insights" className="rounded-md border border-line bg-panel p-3">
              <h2 id="insights" className="font-semibold">Findings</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {data.insights.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <section aria-labelledby="bans" className="rounded-md border border-line bg-panel p-3">
              <h2 id="bans" className="font-semibold">Bans they make</h2>
              <table className="mt-2 w-full text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="text-left font-normal">Champion</th>
                    <th className="text-right font-normal">All games</th>
                    <th className="text-right font-normal">Games 1–2</th>
                    <th className="text-right font-normal">Games 3–5</th>
                  </tr>
                </thead>
                <tbody>
                  {s.bansBy.map((b) => (
                    <tr key={b.championId} className="border-t border-line">
                      <td className="py-1">{name(b.championId)}</td>
                      <RateCell r={b.all} />
                      <RateCell r={b.early} />
                      <RateCell r={b.late} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section aria-labelledby="shifts" className="rounded-md border border-line bg-panel p-3">
              <h2 id="shifts" className="font-semibold">Biggest late-series ban shifts</h2>
              {s.shifts.length === 0 ? (
                <p className="mt-2 text-sm text-muted">Too few games 3–5 to compare.</p>
              ) : (
                <table className="mt-2 w-full text-sm">
                  <thead className="text-xs text-muted">
                    <tr>
                      <th className="text-left font-normal">Champion</th>
                      <th className="text-right font-normal">Games 1–2</th>
                      <th />
                      <th className="text-right font-normal">Games 3–5</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.shifts.map((x) => (
                      <tr key={x.championId} className="border-t border-line">
                        <td className="py-1">{name(x.championId)}</td>
                        <RateCell r={x.early} />
                        <td className="px-1 text-center text-muted">→</td>
                        <RateCell r={x.late} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <section aria-labelledby="fp" className="rounded-md border border-line bg-panel p-3">
              <h2 id="fp" className="font-semibold">First picks (when they had first pick)</h2>
              <table className="mt-2 w-full text-sm">
                <tbody>
                  {s.firstPicks.map((p) => (
                    <tr key={p.championId} className="border-t border-line">
                      <td className="py-1">{name(p.championId)}</td>
                      <RateCell r={p.rate} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section aria-labelledby="against" className="rounded-md border border-line bg-panel p-3">
              <h2 id="against" className="font-semibold">Banned against them</h2>
              <table className="mt-2 w-full text-sm">
                <tbody>
                  {s.bansAgainst.map((p) => (
                    <tr key={p.championId} className="border-t border-line">
                      <td className="py-1">{name(p.championId)}</td>
                      <RateCell r={p.rate} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}

      <section aria-labelledby="roster" className="rounded-md border border-line bg-panel p-3">
        <h2 id="roster" className="font-semibold">Current roster: comfort pools (all games, any team)</h2>
        <div className="mt-2 grid gap-3 md:grid-cols-5">
          {data.roster.map((p) => (
            <div key={p.playerId}>
              <p className="text-sm">
                <span className="text-muted">{p.role}</span> {p.name}
              </p>
              <ol className="mt-1 space-y-0.5 text-xs">
                {(pools.get(p.playerId) ?? []).slice(0, 8).map((e) => (
                  <li key={e.championId} className="tabular flex justify-between gap-2">
                    <span className="truncate">{name(e.championId)}</span>
                    <span className="text-muted">
                      {e.games}g {e.wins}w
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

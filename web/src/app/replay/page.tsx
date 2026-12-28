import Link from "next/link";
import { Suspense } from "react";
import { ReplayButton } from "@/components/ReplayButton";
import { Skeleton, handleDataError } from "@/components/States";
import { ourTeamId, replayPage } from "@/server/pageData";

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function Replay({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Skeleton label="Loading series" rows={10} />}>
      <ReplayList searchParams={searchParams} />
    </Suspense>
  );
}

async function ReplayList({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const teamParam = typeof sp.team === "string" ? sp.team : undefined;
  const cursorParam = typeof sp.after === "string" && /^[0-9T:.\-Z]+\|\d+$/.test(sp.after) ? sp.after : undefined;
  let data: Awaited<ReturnType<typeof replayPage>>;
  try {
    const defaultTeam = await ourTeamId();
    const teamId = teamParam === "all" ? undefined : teamParam && /^\d+$/.test(teamParam) ? teamParam : defaultTeam;
    data = await replayPage({ teamId, cursor: cursorParam });
  } catch (error) {
    return handleDataError(error);
  }
  const rows = data.series;
  const teamValue = data.teamId ?? "all";
  const olderHref = data.nextCursor ? `/replay?team=${teamValue}&after=${encodeURIComponent(data.nextCursor)}` : null;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end gap-4">
        <div>
          <h1 className="text-xl font-semibold">Replay a recorded series</h1>
          <p className="text-sm text-muted">Load any recorded draft onto the board, then step back with Undo to explore alternatives.</p>
        </div>
        <form method="get" className="ml-auto flex items-end gap-2 text-sm">
          <label>
            Team
            <select name="team" defaultValue={teamValue} className="ml-2 min-h-11 max-w-[60vw] rounded-md border border-line bg-surface px-2">
              <option value="all">All teams</option>
              {data.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="min-h-11 rounded-md border border-line px-4">
            Show
          </button>
        </form>
      </header>
      {rows.length === 0 ? (
        <p role="status" className="rounded-md border border-line bg-panel p-4 text-sm text-muted">
          No series for this team.
        </p>
      ) : (
        <table className="w-full rounded-md border border-line bg-panel text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="px-3 py-2 text-left font-normal">Date</th>
              <th className="text-left font-normal">Match</th>
              <th className="text-left font-normal">Event</th>
              <th className="text-right font-normal">Games</th>
              <th className="px-3 text-right font-normal">
                <span className="sr-only">Load</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const replayable = s.games > 0 && s.completeDrafts === s.games;
              return (
                <tr key={s.id} className="border-t border-line">
                  <td className="tabular px-3 py-2 text-muted">{s.scheduledStart.slice(0, 10)}</td>
                  <td>
                    {s.team1} vs {s.team2}
                    {!s.valid && <span className="ml-2 text-xs text-ban">GRID: invalid</span>}
                  </td>
                  <td className="text-muted">
                    {s.event} · {s.stage}
                  </td>
                  <td className="tabular text-right">
                    {s.games} (Bo{s.bestOf})
                  </td>
                  <td className="px-3 py-1 text-right">
                    {replayable ? (
                      <ReplayButton seriesId={s.id} />
                    ) : (
                      <span className="text-xs text-muted" title="Some draft actions were not recorded">
                        incomplete draft
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <nav aria-label="Pages" className="flex gap-3 text-sm">
        {cursorParam && (
          <Link className="flex min-h-11 items-center" href={`/replay?team=${teamValue}`}>
            ← Newest
          </Link>
        )}
        {olderHref && (
          <Link className="flex min-h-11 items-center" href={olderHref}>
            Older →
          </Link>
        )}
      </nav>
    </div>
  );
}

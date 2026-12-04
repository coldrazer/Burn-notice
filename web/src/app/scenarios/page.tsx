import Link from "next/link";
import { Suspense } from "react";
import { DeleteScenario } from "@/components/DeleteScenario";
import { NewScenarioForm } from "@/components/NewScenarioForm";
import { Skeleton, handleDataError } from "@/components/States";
import { scenariosPage } from "@/server/pageData";

type Search = Promise<Record<string, string | string[] | undefined>>;

export default function ScenariosPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Skeleton label="Loading scenarios" rows={6} />}>
      <Scenarios searchParams={searchParams} />
    </Suspense>
  );
}

async function Scenarios({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const cursor = typeof sp.after === "string" && /^[0-9T:.\-Z]+\|[0-9a-f-]{36}$/i.test(sp.after) ? sp.after : null;
  let data: Awaited<ReturnType<typeof scenariosPage>>;
  try {
    data = await scenariosPage(cursor);
  } catch (error) {
    return handleDataError(error);
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section aria-labelledby="scenarios-heading" className="min-w-0">
        <h1 id="scenarios-heading" className="text-xl font-semibold">
          Scenarios
        </h1>
        {data.scenarios.length === 0 ? (
          <p className="mt-4 rounded-md border border-line bg-panel p-4 text-sm text-muted">
            No scenarios yet. Create one to plan a series against an opponent, or load a real
            series from <Link className="text-accent underline" href="/replay">Replay</Link>.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-line rounded-md border border-line bg-panel">
            {data.scenarios.map((s) => (
              <li key={s.id} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/war-room/${s.id}`} className="block truncate font-medium hover:underline" title={s.name}>
                    {s.name}
                  </Link>
                  <p className="text-xs text-muted">
                    Bo{s.bestOf} · Fearless {s.fearlessMode} · {s.games} game{s.games === 1 ? "" : "s"} ·
                    updated {s.updatedAt.slice(0, 16).replace("T", " ")} UTC
                  </p>
                </div>
                <span className="tabular text-sm" aria-label={`Score ${s.usWins} to ${s.themWins}`}>
                  {s.usWins}–{s.themWins}
                </span>
                <Link href={`/scout/${s.oppTeamId}`} className="hidden min-h-11 items-center px-2 text-xs text-muted hover:text-ink sm:flex">
                  Scout {data.names[s.oppTeamId] ?? s.oppTeamId}
                </Link>
                <DeleteScenario id={s.id} name={s.name} games={s.games} />
              </li>
            ))}
          </ul>
        )}
        <nav aria-label="Pages" className="mt-2 flex gap-3 text-sm">
          {cursor && (
            <Link className="flex min-h-11 items-center" href="/scenarios">
              ← Newest
            </Link>
          )}
          {data.nextCursor && (
            <Link className="flex min-h-11 items-center" href={`/scenarios?after=${encodeURIComponent(data.nextCursor)}`}>
              Older →
            </Link>
          )}
        </nav>
      </section>
      <section aria-labelledby="new-heading" className="min-w-0 rounded-md border border-line bg-panel p-4">
        <h2 id="new-heading" className="font-semibold">
          New scenario
        </h2>
        <p className="mt-1 text-xs text-muted">Playing as {data.us.name}.</p>
        <NewScenarioForm teams={data.teams.map((t) => ({ id: t.id, name: t.name, lastPlayed: t.lastPlayed, games: t.games }))} />
      </section>
    </div>
  );
}

import Link from "next/link";
import { io } from "next/cache";
import { Suspense } from "react";
import { Skeleton, handleDataError } from "@/components/States";
import { gridDb } from "@/server/db";
import { env } from "@/server/env";
import { teams } from "@/server/gridQueries";

export default function ScoutIndex() {
  return (
    <Suspense fallback={<Skeleton label="Loading teams" rows={10} />}>
      <TeamList />
    </Suspense>
  );
}

async function TeamList() {
  await io();
  let list: ReturnType<typeof teams>;
  try {
    list = teams(gridDb());
  } catch (error) {
    return handleDataError(error);
  }
  const ours = env().ourTeamId;
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Scout a team</h1>
        <p className="text-sm text-muted">Most recently active first. Every number in a report shows its sample.</p>
      </header>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {list.map((t) => (
          <li key={t.id}>
            <Link
              href={`/scout/${t.id}`}
              className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-line bg-panel px-3 py-2 hover:border-accent"
            >
              <span className="truncate" title={t.name}>
                {t.name}
                {t.id === ours && <span className="ml-2 text-xs text-accent">us</span>}
              </span>
              <span className="tabular shrink-0 text-xs text-muted">
                {t.games} games · {t.lastPlayed.slice(0, 10)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

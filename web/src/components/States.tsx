import { GridMissingError } from "@/server/db";

function Bar({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-md bg-panel-2 ${className}`} />;
}

export function Skeleton({ label = "Loading…", rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-3">
      <Bar className="h-7 w-64" />
      {Array.from({ length: rows }, (_, i) => (
        <Bar key={i} className="h-11" />
      ))}
    </div>
  );
}

/** Same grid as the War Room so nothing jumps when it streams in. */
export function WarRoomSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading war room" className="space-y-4">
      <Bar className="h-7 w-96" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-4">
          <Bar className="h-11 w-48" />
          <div className="grid gap-3 md:grid-cols-2">
            <Bar className="h-40" />
            <Bar className="h-40" />
          </div>
          <Bar className="h-14" />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-1.5">
            {Array.from({ length: 32 }, (_, i) => (
              <Bar key={i} className="h-11" />
            ))}
          </div>
        </div>
        <div className="space-y-4">
          <Bar className="h-80" />
          <Bar className="h-64" />
        </div>
      </div>
    </div>
  );
}

export function NoDataState() {
  return (
    <div role="status" className="mx-auto max-w-xl rounded-lg border border-line bg-panel p-6">
      <h1 className="text-lg font-semibold">No match data yet</h1>
      <p className="mt-2 text-sm text-muted">
        Burn Notice reads the GRID starter data from a local database. Build it once from the repo root:
      </p>
      <pre className="mt-3 rounded bg-surface p-3 text-sm">make ingest</pre>
    </div>
  );
}

export function NotFoundState({ what }: { what: string }) {
  return (
    <div role="status" className="mx-auto max-w-xl rounded-lg border border-line bg-panel p-6">
      <h1 className="text-lg font-semibold">{what} not found</h1>
      <p className="mt-2 text-sm text-muted">It may have been deleted.</p>
    </div>
  );
}

/** Render the no-data state for a missing grid.sqlite; rethrow anything else (error.tsx). */
export function handleDataError(error: unknown): React.ReactNode {
  if (error instanceof GridMissingError) return <NoDataState />;
  throw error;
}

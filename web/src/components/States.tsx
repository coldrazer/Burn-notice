import { GridMissingError } from "@/server/db";

export function Skeleton({ label = "Loading…", rows = 4 }: { label?: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-label={label} className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-10 animate-pulse rounded-md bg-panel-2" />
      ))}
    </div>
  );
}

export function NoDataState() {
  return (
    <div role="status" className="mx-auto max-w-xl rounded-lg border border-line bg-panel p-6">
      <h1 className="text-lg font-semibold">No match data yet</h1>
      <p className="mt-2 text-sm text-muted">
        Burn Notice reads the GRID starter data from a local database. Build it once from the repo
        root:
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

/** Render the no-data state for a missing grid.sqlite; rethrow anything else. */
export function handleDataError(error: unknown): React.ReactNode {
  if (error instanceof GridMissingError) return <NoDataState />;
  throw error;
}

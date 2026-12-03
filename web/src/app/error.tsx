"use client";

import { useEffect } from "react";

/** Error state for every page: what happened, and a Retry that re-renders the segment. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className="mx-auto max-w-xl rounded-lg border border-negative/50 bg-panel p-6">
      <h1 className="text-lg font-semibold">This page couldn&apos;t load</h1>
      <p className="mt-2 text-sm text-muted">
        Something went wrong reading the local data. Your scenarios are safe. Try again, or rebuild the data with{" "}
        <code className="rounded bg-surface px-1">make ingest</code>.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="mt-4 min-h-11 rounded-md bg-accent px-4 font-medium text-on-accent"
      >
        Retry
      </button>
    </div>
  );
}

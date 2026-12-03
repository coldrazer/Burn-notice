"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { postScenario } from "./api";

export function ReplayButton({ seriesId }: { seriesId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      {error && (
        <span role="alert" className="max-w-56 truncate text-xs text-negative" title={error}>
          {error}
        </span>
      )}
      <button
        type="button"
        disabled={pending}
        className="min-h-11 rounded-md border border-accent px-3 text-xs text-accent disabled:opacity-50"
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            const view = await postScenario("/api/replay", { seriesId });
            router.push(`/war-room/${view.meta.id}`);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not load this series.");
            setPending(false);
          }
        }}
      >
        {pending ? "Loading…" : "Load onto board"}
      </button>
    </span>
  );
}

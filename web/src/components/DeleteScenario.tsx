"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

/** Delete with a confirm dialog that names what will be lost. Deleting can't be undone. */
export function DeleteScenario({ id, name, games }: { id: string; name: string; games: number }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmDelete() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/scenarios/${id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`Delete failed (${res.status}).`);
      dialog.current?.close();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="min-h-11 rounded-md px-3 text-xs text-muted hover:text-negative"
        aria-label={`Delete ${name}`}
      >
        Delete
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`del-${id}`}
        className="m-auto max-w-md rounded-lg border border-line bg-panel p-5 text-ink shadow-pop backdrop:bg-black/60"
      >
        <h2 id={`del-${id}`} className="font-semibold">
          Delete &ldquo;{name}&rdquo;?
        </h2>
        <p className="mt-2 text-sm text-muted">
          This removes its {games} game{games === 1 ? "" : "s"} and every draft action in them. It can&apos;t be undone.
        </p>
        {error && (
          <p role="alert" className="mt-2 text-sm text-negative">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 rounded-md border border-line px-4 text-sm">
            Keep it
          </button>
          <button
            type="button"
            onClick={confirmDelete}
            disabled={pending}
            className="min-h-11 rounded-md bg-negative px-4 text-sm font-medium text-on-accent disabled:opacity-60"
          >
            {pending ? "Deleting…" : "Delete scenario"}
          </button>
        </div>
      </dialog>
    </>
  );
}

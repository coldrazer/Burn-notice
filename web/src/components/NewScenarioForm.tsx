"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface TeamOption {
  id: string;
  name: string;
  lastPlayed: string;
  games: number;
}

export function NewScenarioForm({ teams }: { teams: TeamOption[] }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/scenarios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(form.get("name") ?? ""),
          oppTeamId: String(form.get("oppTeamId") ?? ""),
          bestOf: Number(form.get("bestOf")),
          fearlessMode: String(form.get("fearlessMode")),
          ourSide: String(form.get("ourSide")),
          firstPick: String(form.get("firstPick")),
        }),
      });
      const body = (await res.json()) as { meta?: { id: string }; message?: string };
      if (!res.ok || !body.meta) throw new Error(body.message ?? "Could not create the scenario.");
      router.push(`/war-room/${body.meta.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the scenario.");
      setPending(false);
    }
  }

  const field = "mt-1 min-h-11 w-full rounded-md border border-line bg-surface px-2 text-sm";
  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-3 text-sm">
      <label className="block">
        Opponent
        <select name="oppTeamId" required className={field} defaultValue="">
          <option value="" disabled>
            Choose a team
          </option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.games} games, last {t.lastPlayed.slice(0, 10)})
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          Format
          <select name="bestOf" className={field} defaultValue="5">
            <option value="1">Bo1</option>
            <option value="3">Bo3</option>
            <option value="5">Bo5</option>
          </select>
        </label>
        <label className="block">
          Fearless
          <select name="fearlessMode" className={field} defaultValue="hard">
            <option value="hard">Hard</option>
            <option value="off">Off</option>
          </select>
        </label>
        <label className="block">
          Our side, game 1
          <select name="ourSide" className={field} defaultValue="blue">
            <option value="blue">Blue</option>
            <option value="red">Red</option>
          </select>
        </label>
        <label className="block">
          First pick, game 1
          <select name="firstPick" className={field} defaultValue="us">
            <option value="us">Us</option>
            <option value="them">Them</option>
          </select>
        </label>
      </div>
      <label className="block">
        Name (optional)
        <input name="name" maxLength={80} className={field} placeholder="e.g. Playoffs prep" />
      </label>
      {error && (
        <p role="alert" className="text-negative">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 w-full rounded-md bg-accent px-3 font-medium text-on-accent disabled:opacity-60"
      >
        {pending ? "Creating…" : "Open war room"}
      </button>
    </form>
  );
}

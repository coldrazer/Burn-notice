import { Suspense } from "react";
import { NotFoundState, Skeleton, handleDataError } from "@/components/States";
import { PrintButton } from "@/components/PrintButton";
import { DRAFT_ORDER, type GameState, type Who, futureUnavailable, planningContext, score } from "@/domain/fearless";
import { pct, rateText } from "@/domain/scout";
import { buildPools, burnList, poolPressure } from "@/domain/scoring";
import { log } from "@/server/log";
import { warRoom } from "@/server/pageData";

export default function SheetPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton label="Building prep sheet" rows={6} />}>
      <Sheet params={params} />
    </Suspense>
  );
}

function draftLine(game: GameState, who: Who, kind: "ban" | "pick", nameOf: (id: string) => string): string {
  const role = game.firstPick === who ? "F" : "S";
  const seqs = new Set(DRAFT_ORDER.filter((s) => s.by === role && s.kind === kind).map((s) => s.seq));
  const names = game.actions.filter((a) => seqs.has(a.seq)).map((a) => nameOf(a.championId));
  return names.join(", ") || "—";
}

async function Sheet({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <NotFoundState what="Scenario" />;
  let b: Awaited<ReturnType<typeof warRoom>>;
  try {
    b = await warRoom(id);
  } catch (error) {
    return handleDataError(error);
  }
  if (!b) return <NotFoundState what="Scenario" />;
  log.event("sheet_viewed", { scenarioId: id, games: b.view.series.games.length });
  const series = b.view.series;
  const names = new Map(b.champions.map((c) => [c.id, c.name]));
  const nameOf = (cid: string) => names.get(cid) ?? cid;
  const pools = buildPools(b.poolRows, b.asOf);
  const theirPools = new Map(b.theirRoster.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
  const ourPools = new Map(b.ourRoster.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
  const plan = planningContext(series);
  const burn = plan
    ? burnList({
        ourPools,
        theirPools,
        available: new Set(b.champions.map((c) => c.id).filter((cid) => !plan.unavailable.has(cid))),
        futureOpen: new Set(b.champions.map((c) => c.id).filter((cid) => !futureUnavailable(series).has(cid))),
        futureGames: plan.expectedFutureGames,
        nameOf,
        limit: 10,
      })
    : [];
  const gone = futureUnavailable(series);
  const tally = score(series);
  const team = (who: Who) => (who === "us" ? b.us.name : b.them.name);

  return (
    <article className="mx-auto max-w-4xl space-y-5 text-sm print:max-w-none">
      <header className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-semibold">Prep sheet: {b.us.name} vs {b.them.name}</h1>
          <p className="text-muted">
            {b.view.meta.name} · Bo{series.bestOf} · Fearless {series.fearless} · score {tally.us}–{tally.them} · data as of{" "}
            {b.asOf.slice(0, 10)}
          </p>
        </div>
        <PrintButton />
      </header>

      <section>
        <h2 className="font-semibold">What {b.them.name} do</h2>
        <ul className="mt-1 list-disc pl-5">
          {b.scoutInsights.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="mt-2">
          Top bans:{" "}
          {b.scout.bansBy
            .slice(0, 6)
            .map((x) => `${nameOf(x.championId)} ${pct(x.all)} (${rateText(x.all)})`)
            .join(" · ")}
        </p>
      </section>

      <section>
        <h2 className="font-semibold">Series so far</h2>
        <table className="mt-1 w-full border-collapse text-xs">
          <thead>
            <tr className="text-left">
              <th className="border-b py-1">Game</th>
              <th className="border-b">Sides / first pick</th>
              <th className="border-b">{b.us.name} picks</th>
              <th className="border-b">{b.them.name} picks</th>
              <th className="border-b">Winner</th>
            </tr>
          </thead>
          <tbody>
            {series.games.map((g) => (
              <tr key={g.gameNumber} className="align-top">
                <td className="border-b py-1">{g.gameNumber}</td>
                <td className="border-b">
                  us {g.ourSide} · FP {team(g.firstPick)}
                </td>
                <td className="border-b">{draftLine(g, "us", "pick", nameOf)}</td>
                <td className="border-b">{draftLine(g, "them", "pick", nameOf)}</td>
                <td className="border-b">{g.winner ? team(g.winner) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="font-semibold">{plan ? `Burn List (game ${plan.gameNumber})` : "Burn List: series decided"}</h2>
        <ol className="mt-1 list-decimal pl-5">
          {burn.map((r) => (
            <li key={r.championId}>
              {nameOf(r.championId)}: burn {r.score.toFixed(1)} (now {r.now.toFixed(1)}, denies {r.denies.toFixed(1)}, costs{" "}
              {r.costs.toFixed(1)})
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="font-semibold">{b.them.name} comfort left</h2>
        <ul className="mt-1 space-y-0.5">
          {b.theirRoster.map((p) => {
            const pr = poolPressure(theirPools.get(p.playerId) ?? [], gone);
            return (
              <li key={p.playerId}>
                {p.role} {p.name}: {Math.round(pr.pctLeft * 100)}% left · open {pr.open.slice(0, 4).map((e) => nameOf(e.championId)).join(", ") || "none"}
              </li>
            );
          })}
        </ul>
      </section>
    </article>
  );
}

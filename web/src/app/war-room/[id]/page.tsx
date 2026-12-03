import { Suspense } from "react";
import { NotFoundState, Skeleton, handleDataError } from "@/components/States";
import { WarRoom } from "@/components/WarRoom";
import { warRoom } from "@/server/pageData";

export default function WarRoomPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Skeleton label="Loading war room" rows={8} />}>
      <WarRoomLoader params={params} />
    </Suspense>
  );
}

async function WarRoomLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <NotFoundState what="Scenario" />;
  let bundle: Awaited<ReturnType<typeof warRoom>>;
  try {
    bundle = await warRoom(id);
  } catch (error) {
    return handleDataError(error);
  }
  if (!bundle) return <NotFoundState what="Scenario" />;
  return <WarRoom bundle={bundle} />;
}

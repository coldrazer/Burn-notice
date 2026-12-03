import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { NavRail, NavRailFrame } from "@/components/NavRail";
import { dataStatus } from "@/server/assets";
import "./globals.css";

export const metadata: Metadata = {
  title: "Burn Notice",
  description: "Fearless draft war room for League of Legends coaches",
};

async function StaleBanner() {
  await io();
  let status: ReturnType<typeof dataStatus>;
  try {
    status = dataStatus();
  } catch {
    return null; // no grid.sqlite yet: pages show their own empty state
  }
  if (!status.stale) return null;
  return (
    <div role="status" className="no-print border-b border-ban/40 bg-panel px-4 py-2 text-sm text-ban">
      The GRID data changed after the last build ({status.builtAt.slice(0, 16).replace("T", " ")} UTC). Run{" "}
      <code className="rounded bg-surface px-1">make ingest</code> to refresh.
    </div>
  );
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-accent focus:px-3 focus:py-2 focus:text-on-accent"
        >
          Skip to content
        </a>
        <div className="flex min-h-screen flex-col md:flex-row">
          <Suspense fallback={<NavRailFrame pathname={null} />}>
            <NavRail />
          </Suspense>
          <div className="flex min-w-0 flex-1 flex-col">
            <Suspense fallback={null}>
              <StaleBanner />
            </Suspense>
            <main id="main" className="w-full max-w-[1600px] flex-1 px-4 py-5">
              {children}
            </main>
            <footer className="no-print border-t border-line px-4 py-3 text-xs text-muted">
              Match data provided by GRID. Champion art from Riot Data Dragon. Burn Notice isn&apos;t endorsed by Riot
              Games and doesn&apos;t reflect the views or opinions of Riot Games or anyone officially involved in
              producing or managing Riot Games properties. Riot Games and League of Legends are trademarks or registered
              trademarks of Riot Games, Inc.
            </footer>
          </div>
        </div>
      </body>
    </html>
  );
}

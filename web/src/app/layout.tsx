import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Burn Notice",
  description: "Fearless draft war room for League of Legends coaches",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <header className="no-print border-b border-line bg-panel">
          <nav className="mx-auto flex max-w-[1500px] items-center gap-6 px-4 py-3 text-sm">
            <Link href="/scenarios" className="font-semibold tracking-wide text-ink">
              Burn Notice
            </Link>
            <Link href="/scenarios" className="text-muted hover:text-ink">
              Scenarios
            </Link>
            <Link href="/replay" className="text-muted hover:text-ink">
              Replay
            </Link>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-5">{children}</main>
        <footer className="no-print border-t border-line px-4 py-3 text-xs text-muted">
          Match data provided by GRID. Burn Notice isn&apos;t endorsed by Riot Games and doesn&apos;t
          reflect the views or opinions of Riot Games or anyone officially involved in producing or
          managing Riot Games properties. Riot Games and League of Legends are trademarks or
          registered trademarks of Riot Games, Inc.
        </footer>
      </body>
    </html>
  );
}

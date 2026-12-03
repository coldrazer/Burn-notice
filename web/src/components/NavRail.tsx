"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/scenarios", label: "Scenarios", match: ["/scenarios", "/war-room", "/sheet"] },
  { href: "/scout", label: "Scout", match: ["/scout"] },
  { href: "/replay", label: "Replay", match: ["/replay"] },
];

/** Highlights the current section. Reads the URL, so it renders inside <Suspense>. */
export function NavRail() {
  return <NavRailFrame pathname={usePathname()} />;
}

/** Same links with no highlight: the static fallback while the URL is unknown. */
export function NavRailFrame({ pathname }: { pathname: string | null }) {
  return (
    <nav
      aria-label="Main"
      className="no-print flex shrink-0 items-center gap-1 border-b border-line bg-panel px-3 py-2 md:w-44 md:flex-col md:items-stretch md:border-b-0 md:border-r md:px-2 md:py-4"
    >
      <Link href="/scenarios" className="mr-3 px-2 py-2 font-semibold tracking-wide md:mb-4 md:mr-0">
        Burn Notice
      </Link>
      {ITEMS.map((item) => {
        const active = pathname !== null && item.match.some((m) => pathname.startsWith(m));
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-11 items-center rounded-md px-3 text-sm ${
              active ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel-2 hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

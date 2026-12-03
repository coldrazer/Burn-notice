import Image from "next/image";

export function monogram(name: string): string {
  const words = name.replace(/[^A-Za-z ]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}`.toUpperCase();
  return name.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() || "?";
}

/** Champion square from the local icon cache, or a monogram tile when there is none. */
export function ChampIcon({
  id,
  name,
  hasIcon,
  size = 28,
  dim = false,
}: {
  id: string;
  name: string;
  hasIcon: boolean;
  size?: number;
  dim?: boolean;
}) {
  const tone = dim ? "opacity-35 grayscale" : "";
  if (hasIcon) {
    return (
      <Image
        src={`/api/icons/${id}`}
        alt=""
        width={size}
        height={size}
        unoptimized
        className={`shrink-0 rounded-sm ${tone}`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-sm bg-panel-2 text-[10px] font-semibold text-muted ${tone}`}
      style={{ width: size, height: size }}
    >
      {monogram(name)}
    </span>
  );
}

export function LockGlyph({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" className={className} fill="currentColor">
      <path d="M5 7V5a3 3 0 0 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 13.5v-5A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z" />
    </svg>
  );
}

export function BanGlyph({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" className={className} fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="8" cy="8" r="6" />
      <path d="M3.8 12.2 12.2 3.8" />
    </svg>
  );
}

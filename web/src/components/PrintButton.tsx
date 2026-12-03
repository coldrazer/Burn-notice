"use client";

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="no-print rounded border border-line px-3 py-1">
      Print
    </button>
  );
}

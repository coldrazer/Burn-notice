"use client";

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="no-print min-h-11 rounded-md border border-line px-4">
      Print
    </button>
  );
}

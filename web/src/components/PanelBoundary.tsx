"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * Contains a render error to one War Room panel (Board, Champions, Burn List, Pool Pressure,
 * Scout): the panel shows a short message and a Retry, the rest of the page keeps working.
 * Error boundaries must be class components.
 */
export class PanelBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      JSON.stringify({ level: "error", msg: "panel_error", panel: this.props.name, error: error.message, stack: info.componentStack?.slice(0, 500) }),
    );
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <section role="alert" aria-label={`${this.props.name} unavailable`} className="rounded-md border border-negative/50 bg-panel p-3 text-sm">
        <p className="font-medium">{this.props.name} couldn&apos;t display.</p>
        <p className="mt-1 text-muted">The rest of the War Room still works, and nothing was lost.</p>
        <button
          type="button"
          onClick={() => this.setState({ failed: false })}
          className="mt-2 min-h-11 rounded-md border border-line px-3"
        >
          Retry
        </button>
      </section>
    );
  }
}

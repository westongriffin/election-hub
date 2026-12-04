import { Component, lazy, type ComponentType, type ErrorInfo, type LazyExoticComponent, type ReactNode } from "react";
import type { DataState } from "../lib/fetchData";

/** A lazy page chunk that failed to load twice (usually a tab opened before a deploy: the old hashed file is gone). */
export class ChunkLoadError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "ChunkLoadError";
  }
}

const CHUNK_RE = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to fetch|Unable to preload CSS|ChunkLoadError/i;
export const isChunkError = (e: unknown): boolean => e instanceof ChunkLoadError || (e instanceof Error && (e.name === "ChunkLoadError" || CHUNK_RE.test(e.message)));

/** React.lazy with one retry of the import (after a short pause) before giving up with a ChunkLoadError. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  return lazy(() =>
    load().catch(
      () =>
        new Promise<{ default: T }>((resolve, reject) => {
          setTimeout(() => load().then(resolve, (e) => reject(new ChunkLoadError(e))), 600);
        }),
    ),
  );
}

type Props = { children: ReactNode; /** Changing this clears the error (the router passes the page address). */ resetKey?: string };
type State = { error: Error | null };

/** Catches render errors and failed page chunks so one broken page never blanks the whole site. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Page error:", error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkError(error);
    return (
      <div className="app">
        <div className="card eh-error" role="alert">
          <h1>{chunk ? "This page could not be loaded" : "Something went wrong on this page"}</h1>
          <p>
            {chunk
              ? "The site was probably updated since this tab was opened, so part of the old version is gone. Reloading fetches the new version."
              : error.message || "An unexpected error occurred."}
          </p>
          <div className="eh-error-actions">
            <button type="button" className="eh-btn eh-btn-primary" onClick={() => window.location.reload()}>
              Reload the page
            </button>
            {!chunk ? (
              <button type="button" className="eh-btn" onClick={() => this.setState({ error: null })}>
                Try again
              </button>
            ) : null}
            <a href="#/us">Go to past elections</a>
          </div>
        </div>
      </div>
    );
  }
}

/**
 * Standard loading / not-built-yet / error message for a data file (see useData in src/lib/fetchData.ts).
 * Renders nothing once the data is loaded.
 */
export function DataStatus({ state, what, retry }: { state: DataState<unknown>; /** e.g. "Pennsylvania's race results" */ what: string; retry?: () => void }) {
  if (state.status === "ok" || state.status === "idle") return null;
  if (state.status === "loading")
    return (
      <p className="muted eh-data-loading" role="status">
        Loading {what}…
      </p>
    );
  if (state.status === "missing")
    return (
      <div className="card eh-missing" role="status">
        <strong>{what.charAt(0).toUpperCase() + what.slice(1)}: not available yet.</strong> <span>This data has not been published to the site yet. Check back after the next data update.</span>
      </div>
    );
  return (
    <div className="card eh-error" role="alert">
      <strong>{what.charAt(0).toUpperCase() + what.slice(1)} could not be loaded.</strong> <span>{state.message}</span>
      {retry ? (
        <button type="button" className="eh-btn" onClick={retry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

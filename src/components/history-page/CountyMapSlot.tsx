// Lazy slot for the county-level map (src/components/county/CountyMapCard.tsx, built separately with props
// { office, year, state }). Loaded through import.meta.glob so this page still builds while that file is missing:
// the slot then says the county map is not available.
import { Component, Suspense, type ComponentType, type ReactNode } from "react";
import { lazyWithRetry } from "../ErrorBoundary";
import "../../styles/history-page.css";

export type CountyOffice = "president" | "senate" | "governor";
type CountyProps = { office: CountyOffice; year: number; state: string | null };
type CountyModule = { CountyMapCard?: ComponentType<CountyProps>; default?: ComponentType<CountyProps> };

const modules = import.meta.glob<CountyModule>("../county/CountyMapCard.tsx");
const load = modules["../county/CountyMapCard.tsx"];

function Unavailable() {
  return (
    <div className="card hp-county-missing" role="status">
      <p>County maps are not available in this version of the site.</p>
    </div>
  );
}

const CountyMapCard = lazyWithRetry<ComponentType<CountyProps>>(async () => {
  if (!load) return { default: Unavailable };
  const m = await load();
  return { default: m.CountyMapCard ?? m.default ?? Unavailable };
});

/** Keeps a failure of the county map inside its slot (the rest of the page stays up). */
class SlotBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: false });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card eh-error" role="alert">
        <strong>The county map could not be loaded.</strong>{" "}
        <button type="button" className="eh-btn" onClick={() => window.location.reload()}>
          Reload the page
        </button>
      </div>
    );
  }
}

function Placeholder() {
  return (
    <div className="card hp-county-loading" role="status">
      <p className="muted">Loading the county map…</p>
    </div>
  );
}

export function CountyMapSlot({ office, year, state, className }: CountyProps & { className?: string }) {
  return (
    <div className={`hp-county-slot${className ? ` ${className}` : ""}`}>
      <SlotBoundary resetKey={`${office}-${year}-${state ?? "US"}`}>
        <Suspense fallback={<Placeholder />}>
          <CountyMapCard office={office} year={year} state={state} />
        </Suspense>
      </SlotBoundary>
    </div>
  );
}

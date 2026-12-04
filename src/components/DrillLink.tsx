import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";
import { hrefFor, is2028Ref, type DatumRef } from "../lib/links";
import { forecastQuery, isForecastHash, navigate } from "../lib/route";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "target"> & {
  /** What the link opens. External refs render with ↗ and open in a new tab. */
  to: DatumRef;
  children: ReactNode;
  /** Force replacing the history entry (default: a path change pushes, a query-only change replaces). */
  replace?: boolean;
};

/** The current 2028 scenario query when the page is in the 2028 section ("" otherwise). */
function currentScenario(): string {
  return typeof window !== "undefined" && isForecastHash(window.location.hash) ? forecastQuery(window.location.hash) : "";
}

/** A 2028 ref with no explicit q carries the scenario the visitor is looking at, so returning keeps their picks. */
function resolve(to: DatumRef): DatumRef {
  if (is2028Ref(to) && (to as { q?: string }).q === undefined) return { ...to, q: currentScenario() } as DatumRef;
  return to;
}

const plainClick = (e: MouseEvent) => !(e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);

/**
 * The one way to link data: always a real <a href>, so middle-click, "copy link", bookmarks and screen readers work.
 * Internal links: text colour with a dotted accent underline (solid on hover and focus). External: accent colour, "↗".
 */
export function DrillLink({ to, children, className, replace, onClick, onMouseDown, ...rest }: Props) {
  if (to.kind === "external") {
    return (
      <a {...rest} className={`xl${className ? ` ${className}` : ""}`} href={to.url} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        {children}
        <span className="xl-mark" aria-hidden="true">
          ↗
        </span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  const href = hrefFor(resolve(to));
  return (
    <a
      {...rest}
      className={`dl${className ? ` ${className}` : ""}`}
      href={href}
      onMouseDown={(e) => {
        // Middle-click and "open in new tab" use the freshest scenario too.
        if (is2028Ref(to)) e.currentTarget.setAttribute("href", hrefFor(resolve(to)));
        onMouseDown?.(e);
      }}
      onClick={(e) => {
        onClick?.(e);
        if (!plainClick(e)) return;
        e.preventDefault();
        navigate(hrefFor(resolve(to)), replace ? { replace: true } : {});
      }}
    >
      {children}
    </a>
  );
}

/** An off-site link (same look as an external DrillLink). */
export function ExtLink({ href, children, className, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "target"> & { href: string; children: ReactNode }) {
  return (
    <DrillLink {...rest} className={className} to={{ kind: "external", url: href }}>
      {children}
    </DrillLink>
  );
}

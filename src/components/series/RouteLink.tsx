import type { AnchorHTMLAttributes, ReactNode } from "react";
import { navigate, toHash, type Route } from "../../lib/route";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "target"> & { route: Route; children: ReactNode };

/**
 * A DrillLink for a route that carries view settings (?year=, ?section=, filters), which DatumRef cannot express yet.
 * Same look and behavior as DrillLink: a real <a href>, plain clicks navigate in place (a query-only change replaces the
 * history entry, a path change pushes one), modified clicks open normally.
 */
export function RouteLink({ route, children, className, onClick, ...rest }: Props) {
  const href = toHash(route);
  return (
    <a
      {...rest}
      className={`dl${className ? ` ${className}` : ""}`}
      href={href}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}

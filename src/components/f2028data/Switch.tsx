import type { ReactNode } from "react";
import type { DatumRef } from "../../lib/links";
import { DrillLink } from "../DrillLink";

/**
 * The 2028 query with some view settings changed (null removes one). The scenario keys (m, b, s, rN.., o) are kept
 * byte for byte, so the visitor's map survives a view change.
 */
export function withParams(q: string, patch: Record<string, string | null>): string {
  const sp = new URLSearchParams(q);
  for (const [k, v] of Object.entries(patch)) {
    if (v == null || v === "") sp.delete(k);
    else sp.set(k, v);
  }
  return sp.toString();
}

export const param = (q: string, k: string): string | null => new URLSearchParams(q).get(k);

export type SwitchOption = { key: string; label: ReactNode; to: DatumRef; current: boolean; title?: string };

/** A row of view choices that are real links (shareable, Back-friendly); the current one has aria-current. */
export function LinkSwitch({ label, options, className }: { label: string; options: SwitchOption[]; className?: string }) {
  return (
    <nav className={`f2d-switch${className ? ` ${className}` : ""}`} aria-label={label}>
      <ul>
        {options.map((o) => (
          <li key={o.key}>
            <DrillLink to={o.to} replace className={`f2d-switch-opt${o.current ? " is-current" : ""}`} aria-current={o.current ? "true" : undefined} title={o.title}>
              {o.label}
            </DrillLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

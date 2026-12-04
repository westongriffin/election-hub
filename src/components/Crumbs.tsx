import type { Crumb } from "../lib/links";

/**
 * Breadcrumb trail: every item but the last is a link; the last is the current page (aria-current).
 * The "›" separator ends each item rather than starting the next, so when the trail wraps on a phone the line breaks
 * after a separator and a new line never begins with a stray "›".
 */
export function Crumbs({ items }: { items: Crumb[] }) {
  if (!items.length) return null;
  const last = items.length - 1;
  return (
    <nav className="eh-crumbs" aria-label="Breadcrumb">
      <ol>
        {items.map((c, i) => (
          <li key={`${i}-${c.label}`}>
            {c.href && i < last ? (
              <a href={c.href}>{c.label}</a>
            ) : (
              <span aria-current={i === last ? "page" : undefined}>{c.label}</span>
            )}
            {i < last ? (
              <span className="eh-crumb-sep" aria-hidden="true">
                ›
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </nav>
  );
}

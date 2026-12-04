// View settings kept in the address query (?sort=, ?stage=, ?state=): reading them and replacing the history entry.
import { updateRoute, type Route } from "../route";

/** Set (or clear, with null) one extra query parameter on the current route, replacing the history entry. */
export function setExtra(key: string, value: string | null): void {
  updateRoute((r: Route) => {
    if (r.page === "notFound") return r;
    const extra = {
      ...((r as { extra?: Record<string, string> }).extra ?? {}),
    };
    if (value == null || value === "") delete extra[key];
    else extra[key] = value;
    const next = { ...r } as Route & { extra?: Record<string, string> };
    if (Object.keys(extra).length) next.extra = extra;
    else delete next.extra;
    return next;
  });
}

export const extraOf = (
  r: { extra?: Record<string, string> },
  key: string,
): string | null => r.extra?.[key] ?? null;

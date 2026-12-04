// Keyboard focus in a sideways-scrolling table whose first column is sticky (WCAG 2.4.11 Focus Not Obscured).
//
// The browser scrolls a focused cell into view against the scroller's own box, so a cell that sits under the sticky
// row header counts as "in view" and stays hidden, and a control half past the right edge is often left half-visible.
// Put this on the scroller's onFocus (React's focus events bubble, like focusin): after the browser's own scroll it
// moves the scroller so the focused element sits fully between the sticky column and the right edge.

import type { FocusEvent } from "react";

const PAD = 8;

function stickyRightEdge(target: HTMLElement, box: HTMLElement): number {
  const boxLeft = box.getBoundingClientRect().left;
  const row = target.closest("tr");
  if (!row || !box.contains(row)) return boxLeft;
  const head = row.querySelector<HTMLElement>(":scope > th[scope='row']") ?? (row.firstElementChild as HTMLElement | null);
  if (!head || head.contains(target) || getComputedStyle(head).position !== "sticky") return boxLeft;
  return head.getBoundingClientRect().right;
}

export function revealPastSticky(box: HTMLElement, target: HTMLElement): void {
  if (target === box || box.scrollWidth <= box.clientWidth + 1) return;
  const r = target.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return;
  const left = stickyRightEdge(target, box) + PAD;
  const bl = box.getBoundingClientRect().left;
  const right = bl + box.clientWidth - PAD;
  if (r.left < left) box.scrollLeft -= left - r.left;
  else if (r.right > right) box.scrollLeft += Math.min(r.right - right, r.left - left);
}

/** onFocus handler for the scroller (runs after the browser's own focus scroll). */
export function onStickyFocus(e: FocusEvent<HTMLElement>): void {
  const box = e.currentTarget;
  const target = e.target as HTMLElement;
  if (target === box) return;
  requestAnimationFrame(() => {
    if (document.activeElement === target) revealPastSticky(box, target);
  });
}

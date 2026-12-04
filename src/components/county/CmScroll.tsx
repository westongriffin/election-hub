import type { ReactNode } from "react";
import { ScrollHint, useSideScroll } from "../office/common";

/** A county-page table scroller: focusable region, edge shadows, and the "Scroll sideways for more columns →" hint. */
export function CmScroll({ label, tall, children }: { label: string; tall?: boolean; children: ReactNode }) {
  const side = useSideScroll<HTMLDivElement>();
  return (
    <>
      <ScrollHint over={side.over} end={side.end} className="cm-scroll-hint" />
      <div ref={side.ref} className={`cm-scroll${tall ? " cm-tall" : ""}`} tabIndex={0} role="region" aria-label={label}>
        {children}
      </div>
    </>
  );
}

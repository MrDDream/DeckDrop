import { useRef, type PointerEvent } from "react";
import { t } from "./i18n";
import { setSizes, shares, useLayout } from "./panes";

const MIN = 288; // min-w-72 des panneaux

/** Séparation à faire glisser entre le panneau `index` et le suivant. */
export function Divider({ index }: { index: number }) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; widths: number[]; sizes?: number[] }>(undefined);
  const now = shares(useLayout().panes);

  const sections = () => [...bar.current!.parentElement!.querySelectorAll<HTMLElement>(":scope > section")];
  const move = (widths: number[], by: number) => {
    const pair = widths[index]! + widths[index + 1]!;
    if (pair <= 2 * MIN) return; // plus de place à échanger
    const left = Math.min(Math.max(widths[index]! + by, MIN), pair - MIN);
    const mean = widths.reduce((a, b) => a + b, 0) / widths.length;
    return widths.with(index, left).with(index + 1, pair - left).map((w) => w / mean);
  };
  const widths = () => sections().map((s) => s.getBoundingClientRect().width);

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    const sizes = d && move(d.widths, e.clientX - d.x);
    if (!sizes) return;
    d.sizes = sizes;
    // Sans passer par React : de longues listes ralentiraient le geste.
    sections().forEach((s, i) => s.style.setProperty("--share", String(sizes[i])));
  };
  const end = () => {
    const sizes = drag.current?.sizes;
    drag.current = undefined;
    if (sizes) setSizes(sizes);
  };
  return (
    <div
      ref={bar}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t("pane.resize")}
      aria-valuenow={Math.round((100 * now[index]!) / (now[index]! + now[index + 1]!))}
      title={t("pane.resizeHint")}
      onPointerDown={(e) => {
        if (e.button) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, widths: widths() };
      }}
      // Sinon le navigateur croit qu'on déplace le fichier qui se retrouve sous la souris.
      onMouseDown={(e) => e.preventDefault()}
      onPointerMove={onPointerMove}
      onLostPointerCapture={end}
      onDoubleClick={() => setSizes()}
      onKeyDown={(e) => {
        const by = e.key === "ArrowLeft" ? -32 : e.key === "ArrowRight" ? 32 : 0;
        const sizes = by && move(widths(), by);
        if (!sizes) return;
        e.preventDefault();
        setSizes(sizes);
      }}
      className="group relative z-10 w-0 shrink-0 cursor-col-resize touch-none outline-none max-md:hidden"
    >
      <span className="absolute inset-y-0 -left-1 w-2.5" />
      <span className="absolute inset-y-0 -left-px w-[3px] bg-accent opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100" />
    </div>
  );
}

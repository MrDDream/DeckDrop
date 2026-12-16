import { useRef, useState, type DragEvent } from "react";
import type { Items } from "./actions";
import { createStore } from "./store";

/** Éléments en cours de glissement entre deux panneaux. */
export const dragged = createStore<(Items & { pane: number; path: string }) | null>(null);
const TYPE = "application/x-deckdrop";

export function startDrag(e: DragEvent, items: Items & { pane: number; path: string }) {
  dragged.set(items);
  e.dataTransfer.setData(TYPE, "1");
  e.dataTransfer.effectAllowed = "copyMove";
  const ghost = document.createElement("div");
  ghost.textContent = items.entries.length === 1 ? items.entries[0]!.name : String(items.entries.length);
  ghost.className = "fixed -left-96 top-0 max-w-64 truncate rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent";
  document.body.append(ghost);
  e.dataTransfer.setDragImage(ghost, 12, 12);
  setTimeout(() => ghost.remove());
}

/** Zone de dépôt d'un panneau. Un dossier survolé devient la destination. */
export function useDropZone({ accepts, onDrop }: {
  accepts: (from: "system" | "pane", folder?: string) => boolean;
  onDrop: (e: DragEvent, folder?: string) => void;
}) {
  const depth = useRef(0);
  const [over, setOver] = useState<{ folder?: string; system: boolean } | null>(null);
  const read = (e: DragEvent) => {
    const system = !dragged.get() && e.dataTransfer.types.includes("Files");
    if (!system && !dragged.get()) return undefined;
    const folder = (e.target as Element).closest?.("[data-folder]")?.getAttribute("data-folder") ?? undefined;
    const kind = system ? "system" : "pane";
    if (folder !== undefined && accepts(kind, folder)) return { system, folder };
    return accepts(kind) ? { system, folder: undefined } : undefined;
  };
  const reset = () => {
    depth.current = 0;
    setOver(null);
  };
  return {
    over,
    handlers: {
      onDragEnter: () => void depth.current++,
      onDragOver: (e: DragEvent) => {
        const next = read(e);
        if (!next) return setOver(null);
        e.preventDefault();
        if (next.folder !== over?.folder || !over) setOver(next);
      },
      onDragLeave: () => {
        if (--depth.current <= 0) reset();
      },
      onDrop: (e: DragEvent) => {
        const next = read(e);
        reset();
        if (!next) return;
        e.preventDefault();
        onDrop(e, next.folder);
      },
    },
  };
}

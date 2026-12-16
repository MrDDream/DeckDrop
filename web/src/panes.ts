import { createStore, readStorage, writeStorage } from "./store";

/** Emplacement affiché par un panneau. Un chemin vide désigne le dossier de départ. */
export type Loc = { kind: "local"; path: string } | { kind: "files"; src: string; path: string } | { kind: "games" } | { kind: "favorites" } | { kind: "trash" };
/** Les vignettes sont choisies panneau par panneau ; sans choix, une liste. */
export type Pane = { id: number; loc: Loc; grid?: boolean };
export type Layout = { panes: Pane[]; active: number };

export const DECK = "deck";
export const LOCAL = "local";
export const MAX_PANES = 4;

const initial = (): Layout => ({
  panes: [
    { id: 1, loc: { kind: "local", path: "/" } },
    { id: 2, loc: { kind: "files", src: DECK, path: "" } },
  ],
  active: 2,
});

function valid(v: unknown): v is Layout {
  const l = v as Layout | null;
  return (
    Array.isArray(l?.panes) && l.panes.length > 0 && l.panes.length <= MAX_PANES &&
    l.panes.every((p) => typeof p?.id === "number" && ["local", "files", "games", "favorites", "trash"].includes(p.loc?.kind)) &&
    l.panes.some((p) => p.id === l.active)
  );
}

const saved = [history.state, readStorage("panneaux")].find(valid);
const store = createStore<Layout>(saved ?? initial());
history.replaceState(store.get(), "");

export const layout = store.get;
export const useLayout = store.use;

// Chaque navigation laisse une trace : le bouton Retour du téléphone fonctionne.
function commit(next: Layout, trace: boolean) {
  store.set(next);
  if (trace) history.pushState(next, "");
  else history.replaceState(next, "");
  writeStorage("panneaux", next);
}

addEventListener("popstate", (e) => {
  if (valid(e.state)) {
    // Retour change de dossier, pas de présentation.
    const now = new Map(layout().panes.map((p) => [p.id, p.grid]));
    const next = { ...e.state, panes: e.state.panes.map((p) => (now.has(p.id) ? { ...p, grid: now.get(p.id) } : p)) };
    store.set(next);
    writeStorage("panneaux", next);
  }
});

export const sameLoc = (a: Loc, b: Loc) => JSON.stringify(a) === JSON.stringify(b);

export function activate(id: number) {
  if (layout().active !== id) commit({ ...layout(), active: id }, false);
}

export function navigate(id: number, loc: Loc) {
  const { panes } = layout();
  if (panes.some((p) => p.id === id && sameLoc(p.loc, loc))) return activate(id);
  commit({ panes: panes.map((p) => (p.id === id ? { ...p, loc } : p)), active: id }, true);
}

export const showGrid = (id: number, grid: boolean) =>
  commit({ ...layout(), panes: layout().panes.map((p) => (p.id === id ? { ...p, grid } : p)) }, false);

/** Ouvre depuis le menu latéral, sans chasser le panneau « Poste ». */
export function openFromMenu(loc: Loc) {
  const { panes, active } = layout();
  const shown = panes.find((p) => p.loc.kind === loc.kind && loc.kind !== "files");
  if (shown) return activate(shown.id);
  const current = panes.find((p) => p.id === active)!;
  const target = current.loc.kind === "local" ? panes.find((p) => p.loc.kind !== "local") : current;
  if (target) navigate(target.id, loc);
  else openBeside(loc);
}

export function openBeside(loc: Loc, after = layout().active) {
  const { panes } = layout();
  if (panes.length >= MAX_PANES) {
    // Plus de place : le dernier autre panneau est réutilisé.
    return navigate(panes.filter((p) => p.id !== after).at(-1)!.id, loc);
  }
  const id = Math.max(...panes.map((p) => p.id)) + 1;
  const at = panes.findIndex((p) => p.id === after) + 1;
  commit({ panes: panes.toSpliced(at, 0, { id, loc }), active: id }, true);
}

export function closePane(id: number) {
  const { panes, active } = layout();
  const rest = panes.filter((p) => p.id !== id);
  if (rest.length) commit({ panes: rest, active: active === id ? rest.at(-1)!.id : active }, true);
}

export const resetPanes = () => commit(initial(), true);

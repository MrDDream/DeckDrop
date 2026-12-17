import { createStore, readStorage, writeStorage } from "./store";

/** Emplacement affiché par un panneau. Un chemin vide désigne le dossier de départ. */
export type Loc = { kind: "local"; path: string } | { kind: "files"; src: string; path: string } | { kind: "games" } | { kind: "screenshots" } | { kind: "favorites" } | { kind: "trash" } | { kind: "usage"; path: string };
/** Ordre de la liste des fichiers. */
export type Sort = { by: "name" | "format" | "size" | "modified"; down: boolean };
/**
 * Présentation choisie panneau par panneau. Sans choix, les fichiers sont en liste (`grid`)
 * et les jeux en jaquettes (`list`). `size` est une part de la largeur, 1 par défaut.
 */
export type GameOrder = "played" | "name" | "size";
export type GameFilter = "all" | "steam" | "other" | "card" | "internal";
type ShotFilter = "all" | "images" | "videos";
type Look = { grid?: boolean; list?: boolean; size?: number; sort?: Sort; order?: GameOrder; only?: GameFilter; byGame?: boolean; media?: ShotFilter };
export type Pane = { id: number; loc: Loc } & Look;
type Layout = { panes: Pane[]; active: number };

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
    l.panes.every((p) => typeof p?.id === "number" && ["local", "files", "games", "screenshots", "favorites", "trash", "usage"].includes(p.loc?.kind)) &&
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
    const now = new Map(layout().panes.map(({ loc: _, id, ...look }) => [id, look]));
    const next = { ...e.state, panes: e.state.panes.map((p) => ({ ...p, ...now.get(p.id) })) };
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

export const setLook = (id: number, look: Look) =>
  commit({ ...layout(), panes: layout().panes.map((p) => (p.id === id ? { ...p, ...look } : p)) }, false);

/** Largeurs des panneaux, dans l'ordre. Sans valeur, ils redeviennent égaux. */
export const setSizes = (sizes?: number[]) =>
  commit({ ...layout(), panes: layout().panes.map((p, i) => ({ ...p, size: sizes?.[i] })) }, false);

/** Parts ramenées à une moyenne de 1 : fermer un panneau ne laisse pas de vide. */
export function shares(panes: Pane[]) {
  const sizes = panes.map((p) => (p.size! > 0 ? p.size! : 1));
  const total = sizes.reduce((a, b) => a + b, 0);
  return sizes.map((s) => (s * panes.length) / total);
}

/** Ouvre depuis le menu latéral, sans chasser le panneau « Poste ». */
export function openFromMenu(loc: Loc) {
  const { panes, active } = layout();
  const shown = panes.find((p) => p.loc.kind === loc.kind && loc.kind !== "files");
  if (shown) return loc.kind === "usage" && loc.path ? navigate(shown.id, loc) : activate(shown.id);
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

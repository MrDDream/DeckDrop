import { ApiError, type Entry } from "./api";
import { isDisk, joinPath, listLocal } from "./local";
import { LOCAL } from "./panes";
import { readLines } from "./search";

/** Fichiers d'un dossier et de ses sous-dossiers, par chemin relatif. `time` vaut 0 si la date est inconnue. */
type Tree = { files: Map<string, { size: number; time: number }>; unread: string[] };
export type Way = "ab" | "ba" | "both";
/** « older » : l'arrivée est plus récente. « unsure » : différents, sans savoir lequel garder. */
export type Kind = "new" | "changed" | "older" | "unsure";
export type Difference = { path: string; size: number; kind: Kind; from: "a" | "b" };
type Comparison = { list: Difference[]; same: number; only: string[] };

const MAX = 100_000;
const TOLERANCE = 2000; // les cartes SD arrondissent les dates à deux secondes

export async function readTree(src: string, path: string, signal: AbortSignal, seen: (n: number) => void): Promise<Tree> {
  const tree: Tree = { files: new Map(), unread: [] };
  if (src !== LOCAL) {
    let done = true;
    await readLines(`tree?${new URLSearchParams({ src, path })}`, signal, (raw) => {
      if (!Array.isArray(raw)) return ({ done, unread: tree.unread } = raw as { done: boolean; unread: string[] }), true;
      const [name, size, time] = raw as [string, number, number];
      tree.files.set(name, { size, time: Math.max(0, time) });
      if (tree.files.size % 200 === 0) seen(tree.files.size);
      return false;
    });
    if (!done) throw new ApiError("too_many_files", 0);
    return tree;
  }
  const walk = async (entries: Entry[], sub: string) => {
    for (const e of entries) {
      signal.throwIfAborted();
      const name = sub ? `${sub}/${e.name}` : e.name;
      if (e.dir) await listLocal(e.path).then((inside) => walk(inside, name), (e) => {
        if (signal.aborted || (e instanceof ApiError && e.code === "too_many_files")) throw e;
        tree.unread.push(name);
      });
      else {
        if (tree.files.size >= MAX) throw new ApiError("too_many_files", 0);
        tree.files.set(name, { size: e.size, time: Date.parse(e.modified) || 0 });
        if (tree.files.size % 200 === 0) seen(tree.files.size);
      }
    }
  };
  await walk(await listLocal(path), "");
  return tree;
}

/**
 * Ce qu'il faudrait copier. Le navigateur ne sait pas garder la date d'un fichier écrit sur
 * ce poste : `fresh` désigne les côtés où une date plus récente, à taille égale, ne prouve rien.
 */
export function compare(a: Tree, b: Tree, way: Way, dates: boolean, fresh: { a: boolean; b: boolean }): Comparison {
  const out: Comparison = { list: [], same: 0, only: [] };
  const [from, to] = way === "ba" ? [b, a] : [a, b];
  const [source, target] = way === "ba" ? (["b", "a"] as const) : (["a", "b"] as const);
  for (const [path, x] of from.files) {
    const y = to.files.get(path);
    if (!y) {
      out.list.push({ path, size: x.size, kind: "new", from: source });
      continue;
    }
    const gap = dates && x.time && y.time ? x.time - y.time : 0;
    const apart = Math.abs(gap) > TOLERANCE;
    if (x.size === y.size && (!apart || (way !== "both" && gap < 0 && fresh[target]))) {
      out.same++;
      continue;
    }
    if (way !== "both") out.list.push({ path, size: x.size, kind: apart && gap < 0 ? "older" : "changed", from: source });
    else if (!apart || (x.size === y.size && fresh[gap > 0 ? "a" : "b"])) out.list.push({ path, size: x.size, kind: "unsure", from: "a" });
    else out.list.push(gap > 0 ? { path, size: x.size, kind: "changed", from: "a" } : { path, size: y.size, kind: "changed", from: "b" });
  }
  for (const [path, y] of to.files) {
    if (from.files.has(path)) continue;
    if (way === "both") out.list.push({ path, size: y.size, kind: "new", from: "b" });
    else out.only.push(path);
  }
  const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  out.list.sort((x, y) => names.compare(x.path, y.path));
  out.only.sort(names.compare);
  return out;
}

export const entryAt = (root: string, path: string, size: number): Entry => ({ name: path.slice(path.lastIndexOf("/") + 1), path: joinPath(root, path), dir: false, size, modified: "" });

/** Dossiers que l'on peut comparer : différents, et pas l'un dans l'autre. */
export function comparable(a: { src: string; path: string }, b: { src: string; path: string }) {
  if ([a, b].some((p) => p.src === LOCAL && p.path === "/")) return false;
  if (a.src !== b.src) return true;
  const inside = (x: string, y: string) => x === y || x.startsWith(y === "/" ? "/" : `${y}/`);
  return !inside(a.path, b.path) && !inside(b.path, a.path);
}

export const writable = (p: { src: string; path: string }) => p.src !== LOCAL || isDisk(p.path);

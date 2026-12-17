import type { Backup, Duplicates, Member, SaveFolder, Saves, Shot, Speed } from "../src/api";
import { base, disks, games, gameAt, HOME, join, parent, Refusal, setCover, STEAM, type Node } from "./disk";
import { diskOf } from "./jobs";

// Captures, sauvegardes, doublons, archives et comparaison de dossiers, pour la démo.

const deck = disks.get("deck")!;
const MB = 1 << 20;

export const shots = (): Shot[] =>
  deck.tree(`${parent(STEAM)}/userdata`).filter(([p, n]) => !n.dir && /\/(screenshots|clips)\//.test(p)).map(([path, n]) => {
    const clip = /\/clip_(\d+)_/.exec(path)?.[1];
    const app = clip ?? path.split("/").at(-3)!;
    return { ...(clip && { video: true, seconds: 8 }), name: base(path), path, size: n.size, taken: new Date(n.modified).toISOString(), app, game: gameAt(app)?.name };
  }).sort((a, b) => Date.parse(b.taken) - Date.parse(a.taken));

export async function cover(id: string, body?: Blob) {
  setCover(id, body);
  return { ok: true };
}

/* Sauvegardes : les fichiers eux-mêmes sont gardés avec l'archive. */

const kept = new Map<string, [string, Node][]>();
const extra = new Map<string, Set<string>>();

function folder(id: string, path: string): SaveFolder {
  const files = deck.tree(path).filter(([, n]) => !n.dir);
  const kind = path.includes("/pfx/") ? "prefix" : path.startsWith(gameAt(id)!.install) ? "install" : path.startsWith(`${HOME}/`) ? "home" : "other";
  return { path, kind, files: files.length, size: files.reduce((n, [, f]) => n + f.size, 0), modified: new Date(Math.max(0, ...files.map(([, f]) => f.modified))).toISOString(), chosen: true };
}

const dirOf = (id: string) => `${HOME}/DeckDrop/${gameAt(id)!.name.replace(/[:/]/g, "")}`;

export function saves(id: string): Saves {
  const game = gameAt(id);
  if (!game) throw new Refusal(404, "not_found");
  const documents = `${game.prefix}/pfx/drive_c/users/steamuser/Documents`;
  const found = [...new Set([...(deck.nodes.has(documents) ? deck.list(documents).filter((e) => e.dir).map((e) => e.path) : []), ...(extra.get(id) ?? [])])].filter((p) => deck.nodes.has(p));
  const dir = dirOf(id);
  const backups = deck.nodes.has(dir) ? deck.list(dir).filter((e) => kept.has(e.path)).map((e): Backup => ({ name: e.name, path: e.path, size: e.size, created: e.modified, auto: / auto\.zip$/.test(e.name) })) : [];
  return { folders: found.map((p) => folder(id, p)), backups: backups.sort((a, b) => Date.parse(b.created) - Date.parse(a.created)), dir, playing: false };
}

export function saveFolder(id: string, path: string) {
  deck.folder(path);
  return folder(id, path);
}

export function makeSave(id: string, folders: string[], auto = false): Backup {
  const files = folders.flatMap((p) => deck.tree(p).filter(([, n]) => !n.dir).map(([path, n]): [string, Node] => [path, { ...n }]));
  if (!files.length) throw new Refusal(400, "no_saves");
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const name = `${gameAt(id)!.name.replace(/[:/]/g, "")} ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}${auto ? " auto" : ""}.zip`;
  const path = join(dirOf(id), name);
  const size = files.reduce((n, [, f]) => n + f.size, 0);
  deck.put(path, { dir: false, size, modified: now.getTime(), inside: Object.fromEntries(files.map(([p, f]) => [p.slice(1), f.size])) });
  kept.set(path, files);
  if (!auto) extra.set(id, new Set([...(extra.get(id) ?? []), ...folders]));
  return { name, path, size, created: now.toISOString(), auto };
}

export function restoreSave(id: string, name: string) {
  const files = kept.get(join(dirOf(id), name));
  if (!files) throw new Refusal(404, "not_found");
  makeSave(id, [...new Set(files.map(([p]) => parent(p)))].filter((p) => deck.nodes.has(p)), true);
  for (const [path, node] of files) deck.put(path, { ...node });
  return { ok: true };
}

/* Doublons */

const searched = new Map<string, number>();

export function duplicates(path: string, start: boolean): Duplicates {
  if (start) searched.set(path, Date.now());
  const since = searched.get(path);
  const own = games().flatMap((g) => g.folders?.map((f) => f.path) ?? []);
  const files = deck.tree(path).filter(([p, n]) => !n.dir && n.size >= MB && !p.slice(path.length).includes("/.") && !own.some((o) => p.startsWith(`${o}/`)));
  const groups = new Map<number, [string, Node][]>();
  for (const f of files) groups.set(f[1].size, [...(groups.get(f[1].size) ?? []), f]);
  const twins = [...groups].filter(([, list]) => list.length > 1).map(([size, list]) => ({ size, files: list.map(([p, n]) => ({ path: p, modified: new Date(n.modified).toISOString() })) }));
  const total = twins.reduce((n, g) => n + g.size * g.files.length, 0);
  const share = since ? Math.min(1, (Date.now() - since) / 1800) : 0;
  return {
    path, known: !!since, computing: !!since && share < 1, seen: files.length, read: Math.round(total * share), to_read: total, more: false,
    wasted: twins.reduce((n, g) => n + g.size * (g.files.length - 1), 0), groups: since && share === 1 ? twins.sort((a, b) => b.size * b.files.length - a.size * a.files.length) : [],
  };
}

/* Archives et comparaison */

export function archive(path: string): { entries: Member[]; more: boolean } {
  const node = deck.get(path);
  if (!node.inside) throw new Refusal(400, "bad_archive");
  return { entries: Object.entries(node.inside).map(([p, c]) => ({ path: p, dir: false, size: typeof c === "number" ? c : new Blob([c]).size, modified: new Date(node.modified).toISOString() })), more: false };
}

export function tree(src: string, dir: string) {
  const lines = diskOf(src).tree(dir).filter(([, n]) => !n.dir).map(([p, n]) => [p.slice(dir === "/" ? 1 : dir.length + 1), n.size, n.modified]);
  return new Response([...lines, { done: true, unread: [] }].map((l) => `${JSON.stringify(l)}\n`).join(""));
}

export const speed: Speed = { limit: 0, game: false, active: false };

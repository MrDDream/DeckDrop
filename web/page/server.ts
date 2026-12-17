import type { Favorite, Listing, Place, Remote, Session, Speed, SystemInfo, TrashItem, Usage, UsageItem } from "../src/api";
import { notify } from "../src/ui";
import { addGame, base, CARD, disks, games, HOME, join, launches, modeOf, NAS, NAS_START, parent, picture, Refusal, say, STEAM, type Node } from "./disk";
import { cancel, checkFree, diskOf, forgetServer, freeName, history, jobs, onMoved, pause, relay, restore, retry, start, trash, type Spec } from "./jobs";
import { archive, cover, duplicates, makeSave, restoreSave, saveFolder, saves, shots, speed, tree } from "./library";
import { provide } from "./link";
import { listScripts, readScript, startScript, stopScript, tellScript } from "./scripts";
import { zip } from "./zip";

// Répond à la place de `deckdropd`, dans la page elle-même. Aucune requête ne sort.

const [MB, GB] = [1 << 20, 1 << 30];
const deck = disks.get("deck")!;
let preferences: unknown = {};
let favorites: Favorite[] = [
  { src: "deck", path: `${HOME}/Pictures/Captures`, dir: true },
  { src: NAS, path: `${NAS_START}/Photos`, dir: true, name: say("Photos du NAS", "NAS photos") },
];
let remotes: Remote[] = [{ id: NAS, name: say("NAS de démo", "Demo NAS"), type: "sftp", host: "nas.local", port: 22, user: "demo", start: NAS_START, has_password: true, has_key: false }];

const follow = (src: string, from: string, dst: string, to: string) => {
  favorites = favorites.map((f) => (f.src === src && (f.path === from || f.path.startsWith(`${from}/`)) ? { ...f, src: dst, path: to + f.path.slice(from.length) } : f));
};
onMoved((job) => job.renamed?.forEach((r) => follow(job.src, r.from, job.dst, r.to)));
let trashDays = 0;

const started = [deck.weigh(HOME).bytes, deck.weigh(CARD).bytes];
function system(): SystemInfo {
  const bin = [...trash.values()].reduce((n, i) => n + i.nodes.reduce((m, [, x]) => m + x.size, 0), 0);
  const [own, card] = [deck.weigh(HOME).bytes - started[0]!, deck.weigh(CARD).bytes - started[1]!];
  const sizes = (games: number, gamedata: number, files: number, roms: number, binned: number, other: number) =>
    Object.entries({ games: games * GB, gamedata: gamedata * GB, files: Math.max(0, files), roms: roms * GB, trash: binned, other: other * GB }).map(([id, size]) => ({ id: id as "games", size }));
  return {
    os: "SteamOS", model: say("Steam Deck fictif", "Made-up Steam Deck"), computing: false,
    volumes: [
      { internal: true, path: HOME, total: 475 * GB, free: 131 * GB - own - bin, parts: sizes(236, 31, 42 * GB + own, 18, 3 * GB + bin, 14) },
      { internal: false, name: base(CARD), path: CARD, total: 238 * GB, free: 96 * GB - card, parts: sizes(121, 0, 20 * GB + card, 0, 0, 1) },
    ],
  };
}

const places = (): Place[] => [
  { id: "home", path: HOME }, { id: "downloads", path: `${HOME}/Downloads` }, { id: "desktop", path: `${HOME}/Desktop` }, { id: "steam", path: STEAM },
  { id: "emulation", path: `${HOME}/Emulation` }, { id: "volume", name: base(CARD), path: CARD }, { id: "root", path: "/" },
].filter((p) => deck.nodes.has(p.path)) as Place[];

function listing(src: string, path: string): Listing {
  const dir = path.replace(/\/+$/, "") || (path ? "/" : src === "deck" ? HOME : "/");
  return { src, path: dir, parent: dir === "/" ? undefined : parent(dir), entries: diskOf(src).list(dir) };
}

/* Contenu des fichiers */

async function bytesOf(node: Node): Promise<Blob | undefined> {
  if (typeof node.data !== "string") return node.data ?? (node.size ? undefined : new Blob());
  return (await network(node.data)).blob();
}

const empty = () => notify(say("Fichier fictif : la démo n'a que son nom et sa taille", "Made-up file: the demo only has its name and size"), true);

/** Un clic sur « Télécharger » : le fichier est fabriqué ici, dossiers en ZIP. */
async function download(query: URLSearchParams) {
  const disk = diskOf(query.get("src") ?? "deck");
  const paths = query.getAll("path");
  const single = paths.length === 1 && !disk.get(paths[0]!).dir;
  const files: [string, Blob][] = [];
  for (const path of paths) {
    for (const [p, node] of disk.tree(path)) {
      const data = node.dir ? undefined : await bytesOf(node);
      if (data) files.push([base(path) + p.slice(path.length), data]);
    }
  }
  if (!files.length) return empty();
  const name = single ? base(paths[0]!) : `${base(paths.length === 1 ? paths[0]! : parent(paths[0]!)) || "DeckDrop"}.zip`;
  const url = URL.createObjectURL(single ? files[0]![1] : await zip(files));
  click.call(Object.assign(document.createElement("a"), { href: url, download: name }));
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function partial(node: Node, range: string | null) {
  const data = await bytesOf(node);
  if (!data) {
    empty();
    throw new Refusal(400, "unsupported");
  }
  const from = Number(/^bytes=(\d+)-$/.exec(range ?? "")?.[1] ?? 0);
  const part = data.slice(from);
  return new Response(part, { status: from ? 206 : 200, headers: { "Content-Length": String(part.size), "Last-Modified": new Date(node.modified).toUTCString() } });
}

const MAX_TEXT = 5 * MB;
async function readText(node: Node) {
  if (node.size > MAX_TEXT) throw new Refusal(413, "too_large");
  const data = await bytesOf(node);
  if (!data) throw new Refusal(400, "not_text");
  return new Response(data, { headers: { "X-Content-Version": String(node.modified) } });
}

async function writeText(src: string, path: string, body: BlobPart, version: string | null) {
  const disk = diskOf(src);
  if (String(disk.get(path).modified) !== version) throw new Refusal(409, "changed");
  const data = new Blob([body]);
  const modified = Math.max(Date.now(), Number(version) + 1);
  disk.put(path, { dir: false, size: data.size, modified, data });
  return { version: String(modified) };
}

/* Envois depuis l'appareil du visiteur : le fichier reste dans cette page. */

type Upload = { src: string; dir: string; sub: string; name: string; size: number; modified: number; conflict?: string };
const uploads = new Map<string, { spec: Upload; parts: Blob[]; offset: number }>();
let lastUpload = 0;

const types: Record<string, string> = { svg: "image/svg+xml", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", flac: "audio/flac" };

function checkUpload({ src, dir, sub, name, conflict }: Upload) {
  const there = diskOf(src).nodes.get(join(join(dir, sub), name));
  if (there?.dir) throw new Refusal(409, "bad_target");
  if (there && !conflict) throw new Refusal(409, "exists");
}

function land(spec: Upload, parts: Blob[]) {
  const { src, dir, sub, name, modified, conflict } = spec;
  checkUpload(spec);
  const disk = diskOf(src);
  const folder = join(dir, sub);
  if (conflict === "skip" && disk.nodes.has(join(folder, name))) return {};
  const data = new Blob(parts, { type: types[name.split(".").at(-1)!.toLowerCase()] });
  const path = join(folder, conflict === "rename" ? freeName(src, folder, name, false) : name);
  const node = { dir: false, size: data.size, modified, data };
  if (src !== "deck") return { job: relay(src, path, node).id };
  disk.put(path, node);
  return {};
}

async function batch(head: number, body: Blob) {
  const list = JSON.parse(await body.slice(0, head).text()) as Upload[];
  let at = head;
  return {
    files: list.map((spec) => {
      const part = body.slice(at, (at += spec.size));
      try {
        return land({ ...spec, src: "deck" }, [part]);
      } catch (e) {
        return { error: e instanceof Refusal ? e.code : "unknown" };
      }
    }),
  };
}

/* Recherche et analyse */

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const escape = (text: string) => text.replace(/[.+^${}()|[\]\\]/g, "\\$&");

/** Même réponse que le Deck : une ligne par élément trouvé, puis la fin. */
function search(src: string, dir: string, query: string, hidden: boolean) {
  const disk = diskOf(src);
  const tests = fold(query).split(/\s+/).filter(Boolean).map((w) => {
    const joker = /[*?]/.test(w) && new RegExp(`^${escape(w).replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
    return (name: string) => (joker ? joker.test(name) : name.includes(w));
  });
  const prefix = dir === "/" ? "/" : `${dir}/`;
  const hits = disk.tree(dir).filter(([p]) => p !== dir && (hidden || !p.slice(prefix.length).split("/").some((x) => x.startsWith("."))) && tests.every((test) => test(fold(base(p)))));
  hits.sort(([a], [b]) => a.split("/").length - b.split("/").length);
  const lines = hits.slice(0, 1000).map(([path, n]) => ({ name: base(path), path, dir: n.dir, size: n.size, modified: new Date(n.modified).toISOString() }));
  return new Response([...lines, { done: true, more: hits.length > 1000, unread: 0 }].map((l) => `${JSON.stringify(l)}\n`).join(""));
}

function usage(path: string): Usage {
  const root = [CARD, HOME].find((r) => path === r || path.startsWith(`${r}/`));
  if (!root) throw new Refusal(400, "unsupported");
  const item = (p: string): UsageItem => {
    const node = deck.get(p);
    const { bytes, files } = deck.weigh(p);
    return { name: base(p), path: p, dir: node.dir, size: bytes, files, modified: new Date(node.modified).toISOString() };
  };
  const heavy = (a: UsageItem, b: UsageItem) => b.size - a.size;
  const installed = new Set(games().map((g) => g.id));
  const leftovers = path === HOME && deck.nodes.has(`${STEAM}/compatdata`)
    ? deck.list(`${STEAM}/compatdata`).filter((e) => !installed.has(e.name)).map((e) => ({ ...item(e.path), app: e.name, kind: "prefix" as const })).sort(heavy)
    : [];
  const all = deck.weigh(path);
  return {
    path, root, computing: false, at: new Date().toISOString(), size: all.bytes, files: all.files, leftovers,
    entries: deck.list(path).map((e) => item(e.path)).sort(heavy),
    biggest: deck.tree(path).filter(([, n]) => !n.dir && n.size >= MB).map(([p]) => item(p)).sort(heavy).slice(0, 200),
  };
}

const reportText = () =>
  say(
    `DeckDrop ${__VERSION__}\nDémo dans le navigateur · Steam Deck fictif\n\nServeurs : sftp\n\nDerniers transferts avec erreurs\naucun\n\nJournal\n`,
    `DeckDrop ${__VERSION__}\nDemo in the browser · made-up Steam Deck\n\nServers: sftp\n\nLatest transfers with errors\nnone\n\nLog\n`,
  );

/** Même règle que le Deck pour l'exécution dans le contenu d'un dossier. */
function chmod({ paths, on, off, deep }: { paths: string[]; on: number; off: number; deep: boolean }) {
  for (const top of paths) {
    checkFree("deck", top);
    for (const [path, node] of deep ? deck.tree(top) : [[top, deck.get(top)] as const]) {
      const old = modeOf(node);
      const add = path !== top && !node.dir && !(old & 0o111) ? on & ~0o111 : on;
      const drop = deep && node.dir ? off & ~0o111 : off;
      node.mode = (old & ~drop) | add;
    }
  }
  return { failed: 0 };
}

const launchOptions = new Map([[games()[0]!.id, "mangohud %command%"]]);
const protons = [["proton_experimental", "Proton Experimental"], ["proton_10", "Proton 10.0"]].map(([id, name]) => ({ id, name }));

/* Routes */

const ok = { ok: true };

function name(value: string) {
  if (!value || value === "." || value === ".." || /[/\0]/.test(value) || new TextEncoder().encode(value).length > 255) throw new Refusal(400, "bad_name");
  return value;
}

function create(src: string, dir: string, wanted: string, isDir: boolean) {
  const disk = diskOf(src);
  disk.folder(dir);
  const path = join(dir, name(wanted));
  if (disk.nodes.has(path)) throw new Refusal(409, "exists");
  disk.put(path, { dir: isDir, size: 0, modified: Date.now() });
  return ok;
}

function rename(src: string, from: string, wanted: string) {
  const disk = diskOf(src);
  const to = join(parent(from), name(wanted));
  checkFree(src, from);
  if (to === from) return ok;
  if (disk.nodes.has(to)) throw new Refusal(409, "exists");
  disk.move(from, to);
  follow(src, from, src, to);
  return ok;
}

function star({ on, ...f }: Favorite & { on: boolean }) {
  const same = (x: Favorite) => x.src === f.src && x.path === f.path;
  if (!on) favorites = favorites.filter((x) => !same(x));
  else favorites = favorites.some(same) ? favorites.map((x) => (same(x) ? f : x)) : [...favorites, f];
  return favorites;
}

function saveServer(config: Remote & { password?: string }) {
  const known = remotes.find((r) => r.id === config.id);
  // Personne ne doit croire que la démo s'est connectée à son vrai serveur.
  if (!known) throw new Refusal(502, "remote", { message: say("La démo ne contacte aucun vrai serveur. Essaie plutôt le NAS de démo.", "The demo does not contact any real server. Try the demo NAS instead.") });
  Object.assign(known, { name: config.name || config.host || known.name, start: disks.get(NAS)!.nodes.has(config.start ?? "") ? config.start : NAS_START });
  return known;
}

async function answer(method: string, path: string, query: URLSearchParams, body: BodyInit | null | undefined, headers: Headers): Promise<unknown> {
  const src = query.get("src") ?? "deck";
  const where = query.get("path") ?? "";
  const json = <T>() => JSON.parse(String(body)) as T;
  const [head, id = "", action] = path.split("/");
  switch (`${method} ${head}`) {
    case "GET session": return { authorized: true, auth: false, hostname: "steamdeck", version: __VERSION__, storage: "plugin", scripts: true } satisfies Session;
    case "GET places": return places();
    case "GET system": return system();
    case "GET files": return listing(src, where);
    case "GET size": return diskOf(src).weigh(where);
    case "GET download": return partial(diskOf(src).get(where), headers.get("Range"));
    case "GET content": return readText(diskOf(src).get(where));
    case "PUT content": return writeText(src, where, body as BlobPart, headers.get("X-Content-Version"));
    case "GET speed": return speed;
    case "PUT speed": {
      const wanted = json<Speed>();
      return Object.assign(speed, wanted, { active: wanted.limit > 0 && !wanted.game });
    }
    case "GET screenshots": return shots();
    case "GET duplicates": case "POST duplicates": return duplicates(where, method === "POST");
    case "GET tree": return tree(src, where);
    case "POST archive": return archive(json<{ path: string }>().path);
    case "DELETE games": return cover(id);
    case "POST games": return path.endsWith("/restore") ? restoreSave(id, json<{ name: string }>().name) : makeSave(id, json<{ folders: string[] }>().folders);
    case "GET games":
      if (action === "saves") return path.endsWith("/folder") ? saveFolder(id, where) : saves(id);
      return action === "options" ? { options: launchOptions.get(id) ?? "" } : games();
    case "PUT games":
      if (action === "cover") return cover(id, body as Blob);
      launchOptions.set(id, json<{ options: string }>().options);
      return ok;
    case "POST mode": return chmod(json());
    case "GET scripts": return id ? readScript(id, Number(query.get("after")), query.get("secret") === "1") : listScripts();
    case "POST scripts": {
      if (!id) return startScript(json<{ path: string }>().path);
      const { text = "", secret = false } = json<{ text?: string; secret?: boolean }>();
      action === "stop" ? stopScript(id) : tellScript(id, text, secret);
      return ok;
    }
    case "GET steam": return { windows: /\.exe$/i.test(where), tools: /\.exe$/i.test(where) ? protons : [], known: launches(where)?.name ?? "" };
    case "POST steam": {
      const game = json<{ path: string; name: string }>();
      addGame(game.name, game.path);
      return { app: 1 };
    }
    case "GET jobs": return jobs();
    case "DELETE jobs": return cancel(id), ok;
    case "POST jobs":
      if (!id) return start(json<Spec>());
      if (action === "retry") retry(id);
      else pause(id, action === "pause");
      return ok;
    case "GET search": return search(src, where, query.get("q") ?? "", query.get("hidden") === "1");
    case "GET usage": return usage(where);
    case "GET report": return { text: reportText() };
    case "PUT trash":
      trashDays = json<{ days: number }>().days;
      return { days: trashDays };
    case "GET trash": if (id === "auto") return { days: trashDays }; return [...trash].map(([id, i]): TrashItem => ({ id, name: i.name, from: i.from, deleted: i.deleted, dir: i.nodes[0]![1].dir, size: i.nodes.reduce((n, [, x]) => n + x.size, 0) }));
    case "POST trash": {
      const { ids, conflict } = json<{ ids: string[]; conflict?: string }>();
      if (id === "restore") restore(ids, conflict);
      else ids.forEach((item) => trash.delete(item));
      return ok;
    }
    case "GET favorites": return favorites;
    case "POST favorites": return star(json());
    case "GET preferences": return preferences;
    case "PUT preferences": return (preferences = json()), ok;
    case "GET history": return history;
    case "POST history": return history.unshift({ ...json<(typeof history)[number]>(), ended: new Date().toISOString() }), ok;
    case "DELETE history": return (history.length = 0), ok;
    case "GET remotes": return remotes;
    case "POST remotes": return saveServer(json());
    case "DELETE remotes":
      remotes = remotes.filter((r) => r.id !== id);
      favorites = favorites.filter((f) => f.src !== id);
      forgetServer();
      return ok;
    case "POST folders": case "POST newfile": case "POST rename": {
      const c = json<{ src: string; path: string; name: string }>();
      return head === "rename" ? rename(c.src, c.path, c.name) : create(c.src, c.path, c.name, head === "folders");
    }
    case "POST uploads": {
      if (id === "batch") return batch(Number(query.get("head")), body as Blob);
      if (action === "finish") {
        const { spec, parts } = uploads.get(id)!;
        const done = land(spec, parts);
        uploads.delete(id);
        return done;
      }
      const spec = json<Upload>();
      checkUpload(spec);
      uploads.set(`u${++lastUpload}`, { spec, parts: [], offset: 0 });
      return { id: `u${lastUpload}`, offset: 0, chunk: 8 * MB };
    }
    case "PATCH uploads": {
      const u = uploads.get(id);
      if (!u) throw new Refusal(404, "unknown_upload");
      u.parts.push(body as Blob);
      return { offset: (u.offset += (body as Blob).size) };
    }
    case "DELETE uploads": return uploads.delete(id), ok;
  }
  throw new Refusal(404, "not_found");
}

async function respond(method: string, url: string, body: BodyInit | null | undefined, headers: Headers): Promise<Response> {
  const [path = "", query] = url.slice("/api/".length).split("?");
  try {
    const result = await answer(method, path, new URLSearchParams(query), body, headers);
    return result instanceof Response ? result : Response.json(result);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return Response.json({ error: e.code, ...e.body }, { status: e.status });
  }
}

/* Branchement : les demandes vers /api/ ne quittent jamais la page. */

const network = window.fetch.bind(window);
const click = HTMLAnchorElement.prototype.click;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Le peu de XMLHttpRequest dont l'interface se sert pour suivre ses envois. */
class FakeUpload {
  upload: { onprogress?: (e: { loaded: number }) => void; onload?: () => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  status = 0;
  responseText = "";
  private stopped = false;
  private headers = new Headers();
  private target = ["", ""] as [string, string];
  open(method: string, url: string) {
    this.target = [method, url];
  }
  setRequestHeader(name: string, value: string) {
    this.headers.set(name, value);
  }
  abort() {
    if (this.stopped) return;
    this.stopped = true;
    this.onabort?.();
  }
  async send(data: Blob) {
    const step = 6 * MB; // 100 ms par pas : la progression reste visible
    for (let loaded = 0; loaded < data.size; ) {
      await wait(100);
      if (this.stopped) return;
      this.upload.onprogress?.({ loaded: (loaded = Math.min(data.size, loaded + step)) });
    }
    this.upload.onload?.();
    const response = await respond(...this.target, data, this.headers).catch(() => undefined);
    if (this.stopped) return;
    this.stopped = true;
    if (!response) return this.onerror?.();
    this.status = response.status;
    this.responseText = await response.text();
    this.onload?.();
  }
}

/** Images demandées par leur adresse : vignettes, aperçus, jaquettes et icônes. */
function content(route: string, query: URLSearchParams) {
  const [, id, which] = route.split("/");
  if (id) return picture(id, which!);
  const node = disks.get(query.get("src") ?? "")?.nodes.get(query.get("path") ?? "");
  return node?.data ?? node?.shown;
}

export function installServer() {
  provide(content);
  window.fetch = async (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return network(input, init);
    await wait(40);
    init?.signal?.throwIfAborted();
    return respond(init?.method ?? "GET", input, init?.body, new Headers(init?.headers));
  };
  window.XMLHttpRequest = FakeUpload as unknown as typeof XMLHttpRequest;

  const wanted = (a: HTMLAnchorElement) => /^\/api\/download\?(.*)$/.exec(a.getAttribute("href") ?? "")?.[1];
  const refused = () => notify(say("Cet élément n'existe plus", "This item no longer exists"), true);
  HTMLAnchorElement.prototype.click = function () {
    const query = wanted(this);
    if (query === undefined) return click.call(this);
    download(new URLSearchParams(query)).catch(refused);
  };
  addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.("a");
    const query = a && wanted(a);
    if (query === undefined || query === null) return;
    e.preventDefault();
    download(new URLSearchParams(query)).catch(refused);
  }, true);
}

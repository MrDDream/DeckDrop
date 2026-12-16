import type { HistoryEntry, Job } from "../src/api";
import { numbered } from "../src/diskjobs";
import { archiveFolder } from "../src/media";
import { base, CARD, disks, HOME, join, NAS, parent, pastTransfers, Refusal, say, STEAM, textFile, type Node } from "./disk";

// Faux transferts : le temps passe, puis l'élément apparaît à sa place.

const MB = 1 << 20;
export const history: HistoryEntry[] = [...pastTransfers];
export const trash = new Map<string, { name: string; from: string; deleted: string; nodes: [string, Node][] }>();

export const diskOf = (src: string) => {
  const disk = disks.get(src);
  if (!disk) throw new Refusal(404, "unknown_remote");
  return disk;
};

export function freeName(src: string, dir: string, name: string, isDir: boolean) {
  const taken = (n: string) => diskOf(src).nodes.has(join(dir, n));
  if (!taken(name)) return name;
  for (let i = 1; ; i++) if (!taken(numbered(name, i, isDir))) return numbered(name, i, isDir);
}

type Step = { from?: string; to: string; node: Node };
type Work = { job: Job; speed: number; steps: Step[]; at: number; offset: number; skip: boolean; end?: () => void };
export type Spec = { kind: Job["kind"]; src: string; dst?: string; dir?: string; paths: string[]; conflict?: string };
const works: Work[] = [];
let count = 0;

export const jobs = () => works.map((w) => w.job);

/** Un dossier dont la démo a besoin ne se supprime pas, comme sur le Deck. */
export function checkFree(src: string, path: string) {
  const kept = src === "deck" ? [HOME, `${HOME}/Downloads`, `${HOME}/Desktop`, STEAM, CARD] : [];
  if (path === "/" || kept.some((k) => k === path || k.startsWith(`${path}/`))) throw new Refusal(403, "protected");
}

function begin(spec: Spec, steps: Step[], speed: number, end?: () => void): Job {
  const job: Job = {
    id: `demo${++count}`, kind: spec.kind, src: spec.src, dst: spec.dst ?? "", dir: spec.dir ?? "", paths: spec.paths, state: "running", started: new Date().toISOString(),
    files: steps.length, files_done: 0, bytes: steps.reduce((n, s) => n + s.node.size, 0), bytes_done: 0, skipped: 0, current: "", errors: [],
  };
  works.push({ job, steps, speed, at: 0, offset: 0, skip: spec.conflict === "skip", end });
  wake();
  return job;
}

function finish(w: Work, state: Job["state"]) {
  const { job } = w;
  Object.assign(job, { state, finished: new Date().toISOString(), paused: false, current: "" });
  history.unshift({
    kind: job.kind, name: base(job.paths[0]!), count: job.paths.length, src: job.src, dst: job.dst || undefined, dir: job.dir || undefined, errors: job.errors,
    state: state as HistoryEntry["state"], files: job.files_done, bytes: job.bytes_done, millis: Date.parse(job.finished!) - Date.parse(job.started!), ended: job.finished!,
  });
}

let timer: ReturnType<typeof setInterval> | undefined;
let last = 0;
function wake() {
  if (timer) return;
  last = performance.now();
  timer = setInterval(tick, 100);
}

function tick() {
  const now = performance.now();
  const seconds = (now - last) / 1000;
  last = now;
  const busy = works.filter((w) => w.job.state === "running");
  if (!busy.length) {
    clearInterval(timer);
    timer = undefined;
  }
  for (const w of busy) if (!w.job.paused) advance(w, seconds);
}

function advance(w: Work, seconds: number) {
  const { job } = w;
  let left = w.speed * seconds;
  while (w.at < w.steps.length && left > 0) {
    const { from, to, node } = w.steps[w.at]!;
    job.current = base(to);
    const target = job.dst ? diskOf(job.dst) : undefined;
    const taken = w.skip && target?.nodes.has(to);
    const part = taken ? node.size : Math.min(left, node.size - w.offset);
    w.offset += part;
    job.bytes_done += part;
    left -= taken ? 0 : part + 0.4 * MB; // chaque fichier coûte un peu
    if (w.offset < node.size) return;
    if (taken) job.skipped++;
    else {
      target?.put(to, { ...node });
      if (job.kind === "move" && from) diskOf(job.src).nodes.delete(from);
      job.files_done++;
    }
    w.at++;
    w.offset = 0;
  }
  if (w.at < w.steps.length) return;
  w.end?.();
  finish(w, "done");
}

export function start(spec: Spec): Job {
  const { kind, src, paths, conflict = "" } = spec;
  const from = diskOf(src);
  for (const p of paths) from.get(p);
  if (kind === "trash" || kind === "delete") {
    for (const p of paths) checkFree(src, p);
    return begin(spec, paths.map((p) => ({ to: p, node: { ...from.get(p), size: from.weigh(p).bytes } })), Infinity, () => {
      for (const p of paths) {
        const nodes = from.remove(p);
        if (kind === "trash") trash.set(`t${++count}`, { name: base(p), from: p, deleted: new Date().toISOString(), nodes });
      }
    });
  }
  const dst = spec.dst!;
  const dir = spec.dir!;
  const to = diskOf(dst);
  to.folder(dir);
  if (kind === "extract") return extract(spec, dst, dir);

  const same = src === dst;
  const inside = (p: string) => same && (dir === p || dir.startsWith(`${p}/`));
  if (paths.some((p) => inside(p) || (same && kind === "move" && parent(p) === dir))) throw new Refusal(400, "bad_job");
  if (kind === "move") for (const p of paths) checkFree(src, p);
  const here = (p: string) => same && parent(p) === dir; // copier sur place crée un double
  const names = paths.map(base).filter((n, i) => !here(paths[i]!) && to.nodes.has(join(dir, n)));
  if (names.length && !conflict) throw new Refusal(409, "conflict", { names });

  const steps: Step[] = [];
  const emptied: string[] = [];
  for (const p of paths) {
    const { dir: isDir } = from.get(p);
    const name = here(p) || conflict === "rename" ? freeName(dst, dir, base(p), isDir) : base(p);
    const target = join(dir, name);
    if (to.nodes.has(target) && to.get(target).dir !== isDir) throw new Refusal(409, "bad_target");
    for (const [path, node] of from.tree(p)) {
      const goal = target + path.slice(p.length);
      if (!node.dir) steps.push({ from: path, to: goal, node });
      else if (!to.nodes.has(goal)) to.put(goal, { ...node });
    }
    if (isDir) emptied.push(p);
  }
  // Un déplacement laisse en place ce qui a été ignoré.
  const clean = () => emptied.forEach((p) => kind === "move" && from.nodes.has(p) && !from.weigh(p).files && from.remove(p));
  const speed = !same ? 38 * MB : kind === "move" ? Infinity : 240 * MB;
  return begin(spec, steps, speed, clean);
}

function extract(spec: Spec, dst: string, dir: string): Job {
  const steps: Step[] = [];
  const errors: string[] = [];
  for (const p of spec.paths) {
    const { inside } = disks.get("deck")!.get(p);
    if (!inside) {
      errors.push(`${base(p)} : ${say("la démo n'extrait que mods.zip", "the demo only extracts mods.zip")}`);
      continue;
    }
    const folder = join(dir, freeName(dst, dir, archiveFolder(base(p)), true));
    for (const [name, content] of Object.entries(inside)) {
      steps.push({ to: join(folder, name), node: { dir: false, modified: Date.now(), ...(typeof content === "number" ? { size: content } : textFile(content)) } });
    }
  }
  const job = begin(spec, steps, 30 * MB);
  if (errors.length) {
    job.errors = errors;
    finish(works.at(-1)!, steps.length ? "partial" : "failed");
  }
  return job;
}

/** Reçu par le « Deck », puis envoyé au serveur : la seconde moitié d'un envoi vers le NAS. */
export const relay = (src: string, to: string, node: Node) =>
  begin({ kind: "copy", src: "deck", dst: src, dir: parent(to), paths: [to] }, [{ to, node }], 60 * MB);

const find = (id: string) => {
  const work = works.find((w) => w.job.id === id);
  if (!work) throw new Refusal(404, "not_found");
  return work;
};

export function pause(id: string, paused: boolean) {
  find(id).job.paused = paused;
}

export function retry(id: string) {
  const { job } = find(id);
  start({ kind: job.kind, src: job.src, dst: job.dst, dir: job.dir, paths: job.paths, conflict: "skip" });
  works.splice(works.findIndex((w) => w.job.id === id), 1);
}

/** Annule un travail en cours, ou retire de la liste un travail fini. */
export function cancel(id: string) {
  const work = find(id);
  if (work.job.state === "running") finish(work, "cancelled");
  else works.splice(works.indexOf(work), 1);
}

export function restore(id: string) {
  const item = trash.get(id);
  if (!item) throw new Refusal(404, "not_found");
  const disk = disks.get("deck")!;
  if (disk.nodes.has(item.from)) throw new Refusal(409, "exists");
  for (const [path, node] of item.nodes) disk.put(path, node);
  trash.delete(id);
}

export const forgetServer = () => works.splice(0, works.length, ...works.filter((w) => w.job.src !== NAS && w.job.dst !== NAS));

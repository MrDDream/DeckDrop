import { api, ApiError, errorCode, sendBlob } from "./api";
import { record } from "./history";
import { errorText } from "./i18n";
import type { LocalFile } from "./local";
import { isPaused, resumed, setPaused, thisTurn } from "./pause";
import { createStore } from "./store";

export type Conflict = "fail" | "replace" | "rename";
type Status = "waiting" | "sending" | "reconnecting" | "conflict" | "done" | "error" | "cancelled";
export type Upload = { key: number; name: string; src: string; dir: string; sub: string; size: number; sent: number; status: Status; relayed?: boolean; error?: string };

type Task = Upload & { file: File; conflict: Conflict; abort: AbortController; id?: string; whole?: boolean; batch: Batch };
type Batch = { started: number; tasks: Task[]; noted: boolean };

const PARALLEL = 2;
const MAX_FAILURES = 60; // environ dix minutes sans aucun progrès
const TEMPORARY = ["unreachable", "busy", "offset", "checksum", "interrupted", "unknown_upload"];

// Les petits fichiers voyagent ensemble : trois échanges par fichier coûtent bien plus
// que leur contenu.
const SMALL = 256 << 10;
const GROUP = { files: 150, bytes: 4 << 20 };

let tasks: Task[] = [];
let nextKey = 1;
let scheduled = false;
let working = 0; // envois ou lots en cours
const store = createStore<Upload[]>([]);
const doneListeners = new Set<(src: string, dir: string) => void>();

export const useUploads = store.use;

// Regroupe les rafraîchissements : un dossier peut contenir des milliers de fichiers.
function publish() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    store.set(tasks.map(({ file: _f, abort: _a, conflict: _c, id: _i, whole: _w, batch: _b, ...shown }) => shown));
  }, 60);
}

function update(task: Task, change: Partial<Task>) {
  Object.assign(task, change);
  publish();
  if (change.status) note(task.batch);
}

/** Une fois tout le lot réglé, en garde une ligne dans l'historique. */
function note(batch: Batch) {
  if (batch.noted || batch.tasks.some((x) => isBusy(x) || x.status === "conflict")) return;
  batch.noted = true;
  const done = batch.tasks.filter((x) => x.status === "done");
  const failed = batch.tasks.filter((x) => x.status === "error");
  const first = batch.tasks[0]!;
  const tops = new Set(batch.tasks.map((x) => x.sub.split("/")[0] || x.name));
  record({
    kind: "upload", name: [...tops][0]!, count: tops.size, src: "local", dst: first.src, dir: first.dir,
    state: failed.length ? (done.length ? "partial" : "failed") : done.length ? "done" : "cancelled",
    files: done.length, bytes: done.reduce((n, x) => n + x.size, 0), millis: Math.round(performance.now() - batch.started),
    errors: failed.slice(0, 5).map((x) => `${x.name} : ${errorText(x.error ?? "unknown")}`),
  });
}

export function onUploadDone(listener: (src: string, dir: string) => void) {
  doneListeners.add(listener);
  return () => void doneListeners.delete(listener);
}

export const isBusy = (u: Upload) => u.status === "waiting" || u.status === "sending" || u.status === "reconnecting";

export function addUploads(files: LocalFile[], src: string, dir: string, conflict: Conflict = "fail") {
  const batch: Batch = { started: performance.now(), tasks: [], noted: false };
  for (const { file, sub } of files) {
    batch.tasks.push({
      key: nextKey++, file, src, dir, sub, name: file.name, size: file.size, sent: 0,
      status: "waiting", conflict, abort: new AbortController(), batch,
    });
  }
  tasks.push(...batch.tasks);
  publish();
  pump();
}

export function resolveConflicts(action: "replace" | "rename" | "skip") {
  for (const task of tasks.filter((x) => x.status === "conflict")) {
    if (action === "skip") cancelUpload(task.key);
    else retryUpload(task.key, action);
  }
}

export function retryUpload(key: number, conflict?: Conflict) {
  const task = tasks.find((x) => x.key === key);
  if (!task || isBusy(task)) return;
  update(task, { status: "waiting", error: undefined, whole: false, abort: new AbortController(), conflict: conflict ?? task.conflict });
  pump();
}

/** Relance tout ce qui a échoué. */
export const retryFailed = () => tasks.filter((x) => x.status === "error").forEach((x) => retryUpload(x.key));

export function pauseUploads(on: boolean) {
  setPaused(on);
  pump();
}

export function cancelUpload(key: number) {
  const task = tasks.find((x) => x.key === key);
  if (!task || task.status === "done") return;
  task.abort.abort();
  update(task, { status: "cancelled" });
  if (task.id) void discard(task.id);
  pump();
}

export function clearFinished() {
  tasks = tasks.filter((x) => isBusy(x) || x.status === "conflict");
  publish();
}

// Le serveur peut encore traiter le dernier morceau : on insiste un peu.
async function discard(id: string) {
  for (let i = 0; i < 5; i++) {
    try {
      await api(`uploads/${id}`, { method: "DELETE" });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

function pump() {
  if (isPaused() && !tasks.some(isBusy)) setPaused(false); // rien à reprendre
  if (isPaused()) return;
  for (const task of tasks) {
    if (working >= PARALLEL) return;
    if (task.status !== "waiting") continue;
    const group = together(task);
    for (const x of group) update(x, { status: "sending" });
    working++;
    void (group.length > 1 ? runGroup(group) : run(task)).finally(() => {
      working--;
      pump();
    });
  }
}

/** Petits fichiers en attente pour le même dossier du Deck. Un serveur les reçoit un par un. */
function together(first: Task): Task[] {
  const fits = (x: Task) => x.status === "waiting" && x.size <= SMALL && !x.whole && x.src === first.src && x.dir === first.dir;
  if (first.src !== "deck" || !fits(first)) return [first];
  const group: Task[] = [];
  let bytes = 0;
  for (const x of tasks) {
    if (!fits(x)) continue;
    if (group.length >= GROUP.files || bytes + x.size > GROUP.bytes) break;
    group.push(x);
    bytes += x.size;
  }
  return group;
}

/** Recommence action jusqu'à sa réussite. Renvoie le code d'une erreur définitive. */
async function persist(signal: AbortSignal, action: (turn: AbortSignal) => Promise<void>, show: (status: "sending" | "waiting" | "reconnecting") => void, progress: () => number): Promise<string | undefined> {
  let failures = 0;
  for (;;) {
    if (isPaused()) {
      show("waiting");
      await resumed(signal);
      if (!signal.aborted) show("sending");
    }
    if (signal.aborted) return;
    const turn = thisTurn(signal);
    const before = progress();
    try {
      return void (await action(turn));
    } catch (e) {
      if (signal.aborted) return;
      if (turn.aborted) continue; // mis en pause
      if (e instanceof DOMException) return "unreadable";
      const code = errorCode(e);
      failures = progress() > before ? 1 : failures + 1;
      if (!TEMPORARY.includes(code) || failures > MAX_FAILURES) return code;
      show("reconnecting");
      await pause(Math.min(10_000, 500 * 2 ** Math.min(failures, 5)), turn);
    }
  }
}

async function run(task: Task) {
  const { signal } = task.abort;
  const problem = await persist(signal, (turn) => attempt(task, turn), (status) => update(task, { status }), () => task.sent);
  if (signal.aborted) return;
  if (problem === "exists") return update(task, { status: "conflict" });
  if (problem) return update(task, { status: "error", error: problem });
  update(task, { status: "done", sent: task.size });
  doneListeners.forEach((l) => l(task.src, task.dir));
}

async function runGroup(group: Task[]) {
  const all = new AbortController();
  const check = () => group.every((x) => x.abort.signal.aborted) && all.abort();
  for (const x of group) x.abort.signal.addEventListener("abort", check);
  const parts: ArrayBuffer[] = [];
  const sent: Task[] = [];
  for (const x of group) {
    if (x.abort.signal.aborted) continue;
    const data = await x.file.arrayBuffer().catch(() => undefined);
    if (data?.byteLength !== x.size) update(x, { status: "error", error: "unreadable" });
    else {
      parts.push(data);
      sent.push(x);
    }
  }
  if (!sent.length) return;
  const head = new TextEncoder().encode(
    JSON.stringify(sent.map((x, i) => ({ dir: x.dir, sub: x.sub, name: x.name, size: x.size, modified: x.file.lastModified, conflict: x.conflict, crc: crc32(parts[i]!) }))),
  );
  // Le même numéro à chaque essai : si seule la réponse s'est perdue, le Deck la redonne.
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  const live = () => sent.filter((x) => !x.abort.signal.aborted);
  let files: { error?: string }[] = [];
  let moved = 0;
  const problem = await persist(
    all.signal,
    async (turn) => {
      const answer = await sendBlob<{ files: { error?: string }[] }>("POST", `uploads/batch?id=${id}&head=${head.byteLength}`, new Blob([head, ...parts]), {}, turn, (loaded) => {
        let left = (moved = Math.max(0, loaded - head.byteLength));
        for (const x of sent) {
          x.sent = Math.min(x.size, left);
          left -= x.sent;
        }
        publish();
      });
      files = answer.files;
    },
    (status) => live().forEach((x) => update(x, { status })),
    () => moved,
  );
  if (all.signal.aborted) return;
  sent.forEach((x, i) => {
    const error = problem ?? files[i]?.error;
    // Annulé trop tard, un fichier est quand même arrivé : autant le dire.
    if (!error) update(x, { status: "done", sent: x.size });
    else if (!x.abort.signal.aborted) update(x, error === "exists" ? { status: "conflict", sent: 0 } : { status: "error", error, sent: 0 });
  });
  if (!problem) doneListeners.forEach((l) => l(sent[0]!.src, sent[0]!.dir));
}

async function attempt(task: Task, signal: AbortSignal) {
  if (!task.whole) await sendAll(task, signal);
  // Si la réponse se perd, seule cette demande est refaite : le fichier est peut-être déjà en place.
  task.whole = true;
  try {
    const end = await api<{ job?: string }>(`uploads/${task.id}/finish`, { method: "POST", signal });
    if (end.job) task.relayed = true;
  } catch (e) {
    if (!signal.aborted && !["unreachable", "busy"].includes(errorCode(e))) task.whole = false;
    throw e;
  }
}

async function sendAll(task: Task, signal: AbortSignal) {
  const { file, src, dir, sub, name, size, conflict } = task;
  const state = await api<{ id: string; offset: number; chunk: number }>("uploads", {
    method: "POST",
    json: { src, dir, sub, name, size, modified: file.lastModified, conflict },
    signal,
  });
  task.id = state.id;
  let offset = state.offset;
  update(task, { status: "sending", sent: offset });
  let next: ReturnType<typeof read> | undefined;
  while (offset < size) {
    // Lève une DOMException si le fichier a été modifié ou supprimé entre-temps.
    const chunk = await (next ?? read(file, offset, state.chunk));
    const base = offset;
    const after = base + chunk.data.size;
    // Le morceau suivant se prépare pendant l'envoi de celui-ci.
    next = after < size ? read(file, after, state.chunk) : undefined;
    next?.catch(() => {}); // l'erreur est levée au tour suivant
    const result = await sendBlob<{ offset: number }>("PATCH", `uploads/${state.id}?offset=${base}`, chunk.data, { "X-Chunk-CRC32": chunk.crc }, signal, (sent) =>
      update(task, { sent: Math.min(size, base + sent) }),
    );
    if (result.offset <= base) throw new ApiError("offset", 409);
    if (result.offset !== after) next = undefined;
    offset = result.offset;
  }
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener("online", end);
      signal.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    window.addEventListener("online", end);
    signal.addEventListener("abort", end);
  });
}

/** Le morceau part depuis le fichier lui-même, sans recopie ; sa somme révèle un changement entre-temps. */
async function read(file: File, start: number, length: number) {
  const data = file.slice(start, start + length);
  return { data, crc: crc32(await data.arrayBuffer()) };
}

// Huit tables pour avancer de huit octets à la fois.
const tables = new Uint32Array(8 * 256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  tables[n] = c;
}
for (let n = 256; n < tables.length; n++) tables[n] = (tables[n - 256]! >>> 8) ^ tables[tables[n - 256]! & 0xff]!;

// crypto.subtle n'existe pas en HTTP ; un CRC suffit à détecter une corruption.
function crc32(data: ArrayBuffer): string {
  const T = tables;
  const words = new Uint32Array(data, 0, (data.byteLength >>> 3) * 2);
  const rest = new Uint8Array(data, words.byteLength);
  let c = 0xffffffff;
  for (let i = 0; i < words.length; i += 2) {
    const a = words[i]! ^ c;
    const b = words[i + 1]!;
    c =
      T[1792 + (a & 0xff)]! ^ T[1536 + ((a >>> 8) & 0xff)]! ^ T[1280 + ((a >>> 16) & 0xff)]! ^ T[1024 + (a >>> 24)]! ^
      T[768 + (b & 0xff)]! ^ T[512 + ((b >>> 8) & 0xff)]! ^ T[256 + ((b >>> 16) & 0xff)]! ^ T[b >>> 24]!;
  }
  for (const byte of rest) c = T[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

window.addEventListener("beforeunload", (e) => {
  if (tasks.some(isBusy)) e.preventDefault();
});

import { api, ApiError, errorCode, type Entry, type Job, type Listing } from "./api";
import { client } from "./client";
import { record } from "./history";
import { errorText } from "./i18n";
import { link } from "./link";
import { deleteLocal, existsLocal, guard, joinPath, listLocal, makeFolder, openLocal, overlaps, parentPath, writeLocal } from "./local";
import { createStore } from "./store";

/**
 * Copies vers le disque de cet appareil. Le Deck n'y a pas accès : c'est la page qui
 * travaille, avec la même forme que les travaux du Deck pour l'affichage.
 */
type Conflict = "" | "replace" | "rename" | "skip";
type Request = {
  kind: "copy" | "move" | "sync"; src: string; entries: Entry[]; dir: string; conflict: Conflict; as?: string;
  /** Dossier d'où viennent les fichiers : chacun retrouve son sous-dossier à l'arrivée. */
  from?: string;
};
type Task = {
  job: Job; abort: AbortController; request: Request; beside: Set<Entry>;
  wake?: () => void; // reprend après une pause
  names: Map<Entry, string>; // nom retenu pour chaque élément choisi
  over: Set<Entry>; // éléments entièrement traités
  done: Set<string>; // fichiers déjà arrivés
};

const LOCAL = "local";
let tasks: Task[] = [];
let nextId = 1;
let scheduled = false;
const store = createStore<Job[]>([]);
export const useDiskJobs = store.use;

function publish() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    store.set(tasks.map((t) => ({ ...t.job })));
  }, 80);
}

export const isDiskJob = (j: Job) => j.id.startsWith("disque-");

/** Arrête une copie en cours, ou retire une copie terminée de la liste. */
export function dropDiskJob(id: string) {
  const task = tasks.find((t) => t.job.id === id);
  if (task?.job.state === "running") task.abort.abort();
  else tasks = tasks.filter((t) => t !== task);
  publish();
}

export function pauseDiskJob(id: string, paused: boolean) {
  const task = tasks.find((t) => t.job.id === id);
  if (task?.job.state !== "running") return;
  task.job.paused = paused;
  if (!paused) task.wake?.();
  publish();
}

async function gate(task: Task) {
  while (task.job.paused && !task.abort.signal.aborted) {
    await new Promise<void>((resolve) => {
      task.wake = resolve;
      task.abort.signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }
}

/** Reprend une copie terminée avec des erreurs, sans refaire ce qui est arrivé. */
export function retryDiskJob(id: string) {
  const task = tasks.find((t) => t.job.id === id);
  if (!task || task.job.state === "running" || !task.job.errors.length) return;
  Object.assign(task.job, { state: "running", errors: [], files: 0, files_done: 0, bytes: 0, bytes_done: 0, skipped: 0 });
  task.abort = new AbortController();
  launch(task);
}

const PATIENCE = 10 * 60_000; // sans aucun progrès
const STALL = 20_000;

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    for (const [target, event] of [[window, "online"], [signal, "abort"]] as const) {
      target.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true, signal: event === "online" ? signal : undefined });
    }
  });
}

/** Recommence tant que le Deck est injoignable : Wi-Fi coupé, plugin relancé… */
async function insist<T>(action: () => Promise<T>, signal: AbortSignal): Promise<T> {
  const started = Date.now();
  for (let i = 0; ; i++) {
    signal.throwIfAborted();
    try {
      return await action();
    } catch (e) {
      if (signal.aborted || errorCode(e) !== "unreachable" || Date.now() - started > PATIENCE) throw e;
    }
    await pause(Math.min(5000, 300 * 2 ** i), signal);
  }
}

/** Une coupure Wi-Fi peut laisser une connexion muette : au-delà du délai, elle est perdue. */
function lively<T>(wait: Promise<T>, lost?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const silent = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ApiError("unreachable", 0));
      lost?.();
    }, STALL);
  });
  return Promise.race([wait, silent]).finally(() => clearTimeout(timer));
}

const list = (src: string, path: string, signal: AbortSignal) =>
  src === LOCAL ? listLocal(path) : insist(() => api<Listing>(`files?${new URLSearchParams({ src, path })}`, { signal }), signal).then((l) => l.entries);

async function request(url: string, offset: number, signal: AbortSignal) {
  const abort = new AbortController();
  const headers: HeadersInit = offset ? { Range: `bytes=${offset}-` } : {};
  const response = await lively(fetch(url, { headers, signal: AbortSignal.any([signal, abort.signal]) }), () => abort.abort()).catch((e) => {
    throw signal.aborted ? e : new ApiError("unreachable", 0);
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(String(body.error ?? "unknown"), response.status);
  }
  return response;
}

async function open(src: string, entry: Entry, signal: AbortSignal): Promise<{ data: ReadableStream<Uint8Array> | Blob; size: number }> {
  if (src === LOCAL) {
    const file = await openLocal(entry.path);
    return { data: file, size: file.size };
  }
  const url = link(`download?${new URLSearchParams({ src, path: entry.path })}`);
  const first = await insist(() => request(url, 0, signal), signal);
  const size = Number(first.headers.get("Content-Length") ?? entry.size);
  return { data: resumable(url, first, size, signal), size };
}

/**
 * Suit un téléchargement et le reprend au même octet après une coupure. Le flux ne se
 * termine que complet : un fichier tronqué n'est jamais enregistré.
 */
function resumable(url: string, first: Response, size: number, signal: AbortSignal) {
  const version = first.headers.get("Last-Modified");
  let reader = first.body!.getReader();
  let seen = 0;
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      for (;;) {
        try {
          const { value } = await lively(reader.read());
          if (value) {
            seen += value.byteLength;
            if (seen > size) throw new ApiError("interrupted", 0);
            return out.enqueue(value);
          }
        } catch (e) {
          if (signal.aborted || errorCode(e) === "interrupted") throw e;
        }
        if (seen === size) return out.close();
        void reader.cancel().catch(() => {});
        const next = await insist(() => request(url, seen, signal), signal);
        // Modifié entre-temps, le fichier mélangerait deux versions.
        if (next.status !== 206 || next.headers.get("Last-Modified") !== version) {
          void next.body!.cancel().catch(() => {});
          throw new ApiError("interrupted", 0);
        }
        reader = next.body!.getReader();
      }
    },
    cancel: () => reader.cancel(),
  });
}

export function numbered(name: string, i: number, dir: boolean) {
  const dot = dir ? -1 : name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${i})${name.slice(dot)}` : `${name} (${i})`;
}

async function freeName(dir: string, name: string, isDir: boolean) {
  for (let i = 1; ; i++) {
    const candidate = numbered(name, i, isDir);
    if (!(await existsLocal(dir, candidate))) return candidate;
  }
}

/** Vérifie puis lance la copie. Lève « conflict » avec les noms déjà pris. */
export async function startDiskJob(r: Request) {
  const names: string[] = [];
  const beside = new Set<Entry>();
  if (r.from && r.src === LOCAL && (await guard(overlaps(r.from, r.dir)))) throw new ApiError("bad_job", 400);
  if (!r.from) await guard(
    (async () => {
      for (const e of r.entries) {
        const overlap = r.src === LOCAL && !r.as ? await overlaps(e.path, r.dir) : undefined;
        if (overlap === "inside" || (overlap === "same" && r.kind === "move")) throw new ApiError("bad_job", 400);
        if (overlap === "same") beside.add(e); // copier sur place crée un double
        else if (!r.conflict && (await existsLocal(r.dir, r.as ?? e.name))) names.push(e.name);
      }
    })(),
  );
  if (names.length) throw new ApiError("conflict", 409, { names });

  const job: Job = {
    id: `disque-${nextId++}`, kind: r.kind, src: r.src, dst: LOCAL, dir: r.dir, paths: r.from ? [r.from] : r.entries.map((e) => e.path), state: "running",
    files: 0, files_done: 0, bytes: 0, bytes_done: 0, skipped: 0, current: "", errors: [],
  };
  const task: Task = { job, abort: new AbortController(), request: r, beside, names: new Map(), over: new Set(), done: new Set() };
  tasks = [...tasks, task];
  launch(task);
}

function launch(task: Task) {
  const { job, request: r } = task;
  publish();
  const started = performance.now();
  void run(task).finally(() => {
    job.paused = false;
    job.state = task.abort.signal.aborted ? "cancelled" : !job.errors.length ? "done" : job.files_done ? "partial" : "failed";
    publish();
    void client.invalidateQueries({ queryKey: ["files", LOCAL] });
    record({
      kind: r.kind, name: r.from ? r.from.split("/").at(-1) || "/" : r.entries[0]!.name, count: job.paths.length, src: r.src, dst: LOCAL, dir: r.dir, state: job.state as "done",
      files: job.files_done, bytes: job.bytes_done, millis: Math.round(performance.now() - started), errors: job.errors.slice(0, 5),
    });
  });
}

async function run(task: Task) {
  const { job, request: r, beside } = task;
  const { signal } = task.abort;
  const failed = (name: string, e: unknown) => {
    if (signal.aborted) return;
    console.error(name, e);
    job.errors.push(`${name} : ${errorText(errorCode(e))}`);
    publish();
  };
  const made = new Set<string>();
  const ready = async (sub: string) => {
    let dir = r.dir;
    for (const name of sub.split("/").filter(Boolean)) {
      if (!made.has(joinPath(dir, name))) await guard(makeFolder(dir, name, true));
      made.add((dir = joinPath(dir, name)));
    }
    return dir;
  };
  for (const top of r.entries) {
    if (signal.aborted) return;
    if (task.over.has(top)) continue;
    try {
      const into = r.from ? await ready(parentPath(top.path).slice(r.from.length)) : r.dir;
      const chosen = task.names.get(top);
      let name = chosen ?? r.as ?? top.name;
      const old = await guard(existsLocal(into, name));
      if (chosen && old && (old === "directory") === top.dir) {
        // Suite d'un essai précédent, dans le même dossier d'arrivée.
      } else if (old && (beside.has(top) || r.conflict === "rename")) name = await guard(freeName(r.dir, name, top.dir));
      else if (old && (old === "directory") !== top.dir) throw new ApiError("exists", 409);

      task.names.set(top, name);

      // Inventaire avant toute écriture : la copie ne peut pas se relire elle-même.
      const files: { entry: Entry; dir: string; name: string }[] = [];
      const folders: { dir: string; name: string }[] = [];
      let skipped = 0;
      const walk = async (e: Entry, dir: string, as: string, depth: number): Promise<void> => {
        signal.throwIfAborted();
        if (e.broken || (e.dir && e.link && depth > 0)) {
          skipped++; // suivre un lien vers un dossier pourrait boucler
          return;
        }
        if (!e.dir) {
          files.push({ entry: e, dir, name: as });
          job.files++;
          job.bytes += e.size;
          return publish();
        }
        folders.push({ dir, name: as });
        for (const c of await list(r.src, e.path, signal)) await walk(c, joinPath(dir, as), c.name, depth + 1);
      };
      await walk(top, into, name, 0);
      for (const f of folders) await guard(makeFolder(f.dir, f.name, true));

      const errors = job.errors.length;
      for (const f of files) {
        await gate(task);
        if (signal.aborted) return;
        if (task.done.has(joinPath(f.dir, f.name))) {
          job.files_done++;
          job.bytes_done += f.entry.size;
          continue;
        }
        job.current = f.entry.name;
        let written = 0;
        try {
          if (r.conflict !== "replace" && (await guard(existsLocal(f.dir, f.name)))) {
            skipped++;
            job.bytes_done += f.entry.size;
            continue;
          }
          const { data } = await open(r.src, f.entry, signal);
          const count = (n: number) => {
            written += n;
            job.bytes_done += n;
            publish();
            return gate(task);
          };
          await guard(writeLocal(f.dir, f.name, data, { replace: r.conflict === "replace", signal, onBytes: count }));
          task.done.add(joinPath(f.dir, f.name));
          job.files_done++;
        } catch (e) {
          job.bytes_done -= written;
          failed(f.entry.name, e);
        }
      }
      job.skipped += skipped;
      // La source n'est effacée que si absolument tout est arrivé.
      if (r.kind === "move" && r.src === LOCAL && !signal.aborted && !skipped && job.errors.length === errors) await guard(deleteLocal(top.path));
      if (!signal.aborted && job.errors.length === errors) task.over.add(top);
    } catch (e) {
      failed(top.name, e);
    }
  }
}

addEventListener("beforeunload", (e) => {
  if (tasks.some((t) => t.job.state === "running")) e.preventDefault();
});

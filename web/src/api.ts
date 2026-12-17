import { link } from "./link";

export type Session = { authorized: boolean; auth: boolean; hostname: string; version: string; storage: "plugin" | "browser"; /** Exécution de scripts permise par le plugin. */ scripts: boolean };
export type Place = { id: "home" | "downloads" | "desktop" | "steam" | "emulation" | "volume" | "root"; name?: string; path: string };
export type Entry = { name: string; path: string; dir: boolean; link?: boolean; broken?: boolean; size: number; modified: string; mode?: string };
export type Listing = { src: string; path: string; parent?: string; entries: Entry[] };
export type Remote = {
  id: string; name: string; type: "sftp" | "ftp" | "smb" | "webdav" | "s3";
  host?: string; port?: number; user?: string; start?: string; tls?: string; insecure?: boolean;
  url?: string; region?: string; domain?: string; host_key?: string; has_password: boolean; has_key: boolean;
};
export type Job = {
  id: string; kind: "copy" | "move" | "trash" | "delete" | "extract" | "compress" | "sync"; src: string; dst: string; dir: string; paths: string[];
  state: "queued" | "running" | "done" | "partial" | "failed" | "cancelled";
  files: number; files_done: number; bytes: number; bytes_done: number; skipped: number; current: string; errors: string[];
  started?: string; finished?: string; paused?: boolean; waiting?: boolean;
  name?: string; /** Mot de passe d'archive absent ou incorrect. */ locked?: boolean; renamed?: { from: string; to: string }[];
};
export type HistoryEntry = {
  kind: Job["kind"] | "upload"; name: string; count: number; src: string; dst?: string; dir?: string;
  state: "done" | "partial" | "failed" | "cancelled"; files: number; bytes: number; millis: number; ended: string; errors?: string[];
};
type GameFolder = { id: "install" | "data" | "prefix" | "saves" | "shaders" | "workshop" | "screenshots"; path: string };
export type Game = { id: string; name: string; steam: boolean; size: number; played: string; cover: boolean; wide: boolean; icon: boolean; /** Change avec la jaquette. */ art?: number; /** Sur une carte SD ou un disque externe. */ card: boolean; measuring?: boolean; folders?: GameFolder[] };
export type Shot = { name: string; path: string; size: number; taken: string; app: string; game?: string; /** Clip vidéo : `seconds` sa durée, `thumb` l'image faite par Steam. */ video?: boolean; seconds?: number; thumb?: string };
export type SaveFolder = { path: string; kind: "cloud" | "prefix" | "install" | "home" | "other"; size: number; files: number; modified?: string; chosen: boolean };
export type Backup = { name: string; path: string; size: number; created: string; auto?: boolean };
export type Saves = { folders: SaveFolder[]; backups: Backup[]; dir: string; playing: boolean };
export type Device = { id: string; agent: string; seen: string; current: boolean };
export type Speed = { limit: number; game: boolean; active: boolean };
export type Member = { path: string; dir: boolean; size: number; modified?: string };
export type Duplicates = {
  path: string; computing: boolean; known: boolean; seen: number; read: number; to_read: number; wasted: number; more: boolean;
  groups: { size: number; files: { path: string; modified: string }[] }[];
};
export type Favorite = { src: string; path: string; dir: boolean; name?: string };
export type TrashItem = { id: string; name: string; from: string; deleted: string; dir: boolean; size: number; measuring?: boolean };
export type UsageItem = { name: string; path: string; dir: boolean; size: number; files?: number; modified?: string };
export type Usage = {
  path: string; root: string; computing: boolean; at?: string; size: number; files: number;
  entries: UsageItem[]; biggest: UsageItem[]; leftovers: (UsageItem & { app: string; kind: "prefix" | "shaders" })[];
};
export type StoragePart = { id: "games" | "gamedata" | "files" | "roms" | "trash" | "other"; size: number };
export type Volume = { internal: boolean; name?: string; path: string; total: number; free: number; parts: StoragePart[] };
export type SystemInfo = { os: string; build?: string; model?: string; volumes: Volume[]; computing: boolean };

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly body: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const post = <T = unknown>(path: string, json?: unknown) => api<T>(path, { method: "POST", json: json ?? {} });

export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : "unknown");

type Options = { method?: string; json?: unknown; signal?: AbortSignal };

export async function api<T>(path: string, { method = "GET", json, signal }: Options = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(link(path), {
      method,
      signal,
      headers: { "X-DeckDrop": "1", ...(json === undefined ? {} : { "Content-Type": "application/json" }) },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError("unreachable", 0);
  }
  return parse<T>(response.status, await response.text().catch(() => ""));
}

/** Envoie un contenu binaire. XMLHttpRequest est le seul moyen de suivre la progression d'un envoi. */
export function sendBlob<T>(method: "PATCH" | "POST", path: string, data: Blob, headers: Record<string, string>, signal: AbortSignal, onProgress: (sent: number) => void) {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    // Une coupure Wi-Fi peut laisser la connexion muette : sans progrès, on la recommence.
    let silent = 0;
    const alive = (ms: number) => {
      clearTimeout(silent);
      silent = window.setTimeout(() => {
        finish(() => reject(new ApiError("unreachable", 0)));
        xhr.abort();
      }, ms);
    };
    const finish = (action: () => void) => {
      clearTimeout(silent);
      signal.removeEventListener("abort", abort);
      action();
    };
    xhr.open(method, link(path));
    xhr.setRequestHeader("X-DeckDrop", "1");
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      alive(20_000);
      onProgress(e.loaded);
    };
    xhr.upload.onload = () => alive(60_000); // le Deck écrit, peut-être sur une carte lente
    xhr.onerror = () => finish(() => reject(new ApiError("unreachable", 0)));
    xhr.onabort = () => finish(() => reject(new DOMException("", "AbortError")));
    xhr.onload = () =>
      finish(() => {
        try {
          resolve(parse(xhr.status, xhr.responseText));
        } catch (e) {
          reject(e);
        }
      });
    signal.addEventListener("abort", abort);
    if (signal.aborted) return finish(() => reject(new DOMException("", "AbortError")));
    alive(20_000);
    xhr.send(data);
  });
}

function parse<T>(status: number, text: string): T {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError(status >= 200 && status < 300 ? "unreachable" : "unknown", status);
  }
  if (status >= 200 && status < 300) return body as T;
  const details = body as Record<string, unknown>;
  throw new ApiError(String(details.error ?? "unknown"), status, details);
}

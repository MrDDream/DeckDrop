import { ApiError, type Entry } from "./api";
import { client } from "./client";
import { createStore } from "./store";

/** Fichier de l'appareil, avec ses sous-dossiers éventuels (« a/b »). */
export type LocalFile = { file: File; sub: string };

/* Les fonctions de Chrome et Edge pas encore décrites par TypeScript. */
type Permission = { mode: "read" | "readwrite" };
type Folder = FileSystemDirectoryHandle & {
  queryPermission?: (p: Permission) => Promise<PermissionState>;
  requestPermission?: (p: Permission) => Promise<PermissionState>;
  values(): AsyncIterable<Folder | FileHandle>;
};
type FileHandle = FileSystemFileHandle & { move?: (name: string) => Promise<void> };
type Picker = (o: { mode: string; id: string }) => Promise<Folder>;
const picker = (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;

/** Le navigateur peut ouvrir un dossier du disque : Chrome ou Edge, sur une page HTTPS. */
export const diskAccess = !!picker;

/** Dossiers du disque autorisés par l'utilisateur, affichés à la racine de « Poste ». */
type Disk = { name: string; handle: Folder; granted: boolean };
const disks = createStore<Disk[]>([]);
export const useDisks = disks.use;

// Fichiers choisis un par un ou glissés : lecture seule, oubliés au rechargement.
type Node = Entry & { file?: File; children?: Map<string, Node> };
const folderNode = (name: string, path: string): Node => ({ name, path, dir: true, size: 0, modified: "", children: new Map() });
const root = folderNode("", "/");

const parts = (path: string) => path.split("/").filter(Boolean);
export const joinPath = (dir: string, name: string) => `${dir === "/" ? "" : dir}/${name}`;
export const parentPath = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const changed = () => void client.invalidateQueries({ queryKey: ["files", "local"] });
const missing = () => new ApiError("not_found", 404);

const diskOf = (path: string) => disks.get().find((d) => d.name === parts(path)[0]);

/** Vrai dossier du disque, où l'on peut écrire. */
export const isDisk = (path: string) => !!diskOf(path);
/** Élément situé dans un dossier autorisé, et non ce dossier lui-même. */
export const insideDisk = (path: string) => parts(path).length > 1 && isDisk(path);

/* Mémoire des autorisations : IndexedDB est le seul endroit qui accepte ces accès. */

function database<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("deckdrop", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("disques");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = act(open.result.transaction("disques", mode).objectStore("disques"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  });
}
const remember = () => void database("readwrite", (s) => s.put(disks.get().map(({ name, handle }) => ({ name, handle })), "liste")).catch(() => {});

export async function restoreDisks() {
  if (!picker) return;
  const saved = ((await database("readonly", (s) => s.get("liste")).catch(() => undefined)) ?? []) as Omit<Disk, "granted">[];
  const granted = await Promise.all(saved.map((d) => d.handle.queryPermission?.({ mode: "readwrite" }) ?? "granted"));
  disks.set(saved.map((d, i) => ({ ...d, granted: granted[i] === "granted" })));
  changed();
}

/** Demande un dossier au navigateur. Renvoie son chemin, ou rien si l'utilisateur renonce. */
export async function addDisk(): Promise<string | undefined> {
  if (!picker) return undefined;
  let handle: Folder;
  try {
    handle = await picker.call(window, { mode: "readwrite", id: "deckdrop" });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return undefined;
    throw e;
  }
  for (const d of disks.get()) {
    if (await d.handle.isSameEntry(handle)) {
      setGranted(d, true);
      return `/${d.name}`;
    }
  }
  const taken = new Set([...disks.get().map((d) => d.name), ...root.children!.keys()]);
  // La racine d'un lecteur Windows s'appelle « \ ».
  const base = handle.name.replace(/[/\\]/g, "") || "Disque";
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base} (${i})`;
  disks.set([...disks.get(), { name, handle, granted: true }]);
  remember();
  changed();
  return `/${name}`;
}

function setGranted(disk: Disk, granted: boolean) {
  disks.set(disks.get().map((d) => (d.name === disk.name ? { ...d, granted } : d)));
  changed();
}

/** Après un rechargement, le navigateur redemande l'accord : il faut un clic. */
export async function unlock(path: string): Promise<boolean> {
  const disk = diskOf(path);
  if (!disk || disk.granted) return true;
  const granted = (await disk.handle.requestPermission?.({ mode: "readwrite" })) !== "denied" && (await disk.handle.queryPermission?.({ mode: "readwrite" })) === "granted";
  setGranted(disk, granted);
  return granted;
}

/** Les erreurs du navigateur deviennent des codes que l'interface sait traduire. */
export async function guard<T>(act: Promise<T>): Promise<T> {
  try {
    return await act;
  } catch (e) {
    if (!(e instanceof Error) || e instanceof ApiError || e.name === "AbortError") throw e;
    const code = { NotFoundError: "not_found", NotAllowedError: "local_denied", NoModificationAllowedError: "local_busy", QuotaExceededError: "local_full", TypeMismatchError: "exists", TypeError: "bad_name" }[e.name];
    throw new ApiError(code ?? "local", 0);
  }
}

async function folder(path: string): Promise<Folder> {
  const disk = diskOf(path);
  if (!disk) throw missing();
  if (!disk.granted) throw new ApiError("local_locked", 0);
  let handle = disk.handle;
  for (const name of parts(path).slice(1)) handle = (await handle.getDirectoryHandle(name)) as Folder;
  return handle;
}

async function child(dir: Folder, name: string): Promise<Folder | FileHandle | undefined> {
  for (const get of [() => dir.getFileHandle(name), () => dir.getDirectoryHandle(name)]) {
    try {
      return (await get()) as Folder | FileHandle;
    } catch (e) {
      const kind = e instanceof Error ? e.name : "";
      if (kind !== "NotFoundError" && kind !== "TypeMismatchError") throw e;
    }
  }
  return undefined;
}

const handleAt = async (path: string) => {
  const found = await child(await folder(parentPath(path)), parts(path).at(-1)!);
  if (!found) throw missing();
  return found;
};

/* Lecture */

function findNode(path: string): Node | undefined {
  let node: Node | undefined = root;
  for (const part of parts(path)) node = node?.children?.get(part);
  return node;
}

export async function listLocal(path: string): Promise<Entry[]> {
  if (isDisk(path)) return guard(listDisk(path));
  const children = findNode(path)?.children;
  if (!children) throw missing();
  const chosen = [...children.values()].map(({ file: _f, children: _c, ...entry }) => entry);
  return path === "/" ? [...disks.get().map((d) => ({ name: d.name, path: `/${d.name}`, dir: true, size: 0, modified: "" })), ...chosen] : chosen;
}

async function listDisk(path: string): Promise<Entry[]> {
  const dir = await folder(path);
  const found: (Folder | FileHandle)[] = [];
  for await (const h of dir.values()) found.push(h);
  return Promise.all(
    found.map(async (h): Promise<Entry> => {
      const entry = { name: h.name, path: joinPath(path, h.name), dir: h.kind === "directory", size: 0, modified: "" };
      if (h.kind === "directory") return entry;
      try {
        const file = await h.getFile();
        return { ...entry, size: file.size, modified: new Date(file.lastModified).toISOString() };
      } catch {
        return entry; // fichier verrouillé par le système : visible quand même
      }
    }),
  );
}

async function walk(entry: Entry, sub: string, out: LocalFile[]) {
  if (entry.dir) {
    const inside = [sub, entry.name].filter(Boolean).join("/");
    for (const e of await listLocal(entry.path)) await walk(e, inside, out);
  } else out.push({ file: await openLocal(entry.path), sub });
}

/** Tous les fichiers d'une sélection, dossiers compris. */
export async function collectLocal(entries: Entry[]): Promise<LocalFile[]> {
  const out: LocalFile[] = [];
  for (const e of entries) await guard(walk(e, "", out));
  return out;
}

export async function localSize(entry: Entry) {
  const files = await collectLocal([entry]);
  return { bytes: files.reduce((sum, f) => sum + f.file.size, 0), files: files.length };
}

export async function openLocal(path: string): Promise<File> {
  if (!isDisk(path)) {
    const file = findNode(path)?.file;
    if (!file) throw missing();
    return file;
  }
  const handle = await handleAt(path);
  if (handle.kind !== "file") throw missing();
  return handle.getFile();
}

/* Écriture, dans les dossiers autorisés seulement */

export async function existsLocal(dir: string, name: string): Promise<"file" | "directory" | undefined> {
  return (await child(await folder(dir), name))?.kind;
}

export async function makeFolder(dir: string, name: string, merge = false) {
  const into = await folder(dir);
  const old = await child(into, name);
  if (old && !(merge && old.kind === "directory")) throw new ApiError("exists", 409);
  if (!old) await into.getDirectoryHandle(name, { create: true });
}

/** Écrit un fichier. Le navigateur ne remplace l'ancien qu'une fois l'écriture complète. */
export async function writeLocal(dir: string, name: string, data: ReadableStream<Uint8Array> | Blob, o: { replace: boolean; signal?: AbortSignal; onBytes?: (n: number) => void | Promise<void> }) {
  const into = await folder(dir);
  const old = await child(into, name);
  if (old && (!o.replace || old.kind === "directory")) throw new ApiError("exists", 409);
  const handle = await into.getFileHandle(name, { create: true });
  let out: FileSystemWritableFileStream | undefined;
  try {
    out = await handle.createWritable();
    const reader = (data instanceof Blob ? data.stream() : data).getReader();
    try {
      for (;;) {
        o.signal?.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        await out.write(value as Uint8Array<ArrayBuffer>);
        await o.onBytes?.(value.byteLength);
      }
    } catch (e) {
      void reader.cancel().catch(() => {});
      throw e;
    }
    await out.close();
  } catch (e) {
    await out?.abort().catch(() => {});
    if (!old) await into.removeEntry(name).catch(() => {}); // retire le fichier vide créé au départ
    throw e;
  }
}

export async function deleteLocal(path: string) {
  if (!insideDisk(path)) throw new ApiError("protected", 403);
  await (await folder(parentPath(path))).removeEntry(parts(path).at(-1)!, { recursive: true });
}

/** Renomme un fichier sur place. Faux si le navigateur ne sait pas le faire : il faut alors copier. */
export async function renameLocal(path: string, name: string): Promise<boolean> {
  const handle = await handleAt(path);
  const old = await child(await folder(parentPath(path)), name);
  // Changer seulement la casse désigne le même fichier sous Windows et macOS.
  if (old && !(await old.isSameEntry(handle))) throw new ApiError("exists", 409);
  if (handle.kind === "file" && handle.move) {
    await handle.move(name);
    return true;
  }
  if (old) throw new ApiError("exists", 409);
  return false;
}

/**
 * Deux dossiers autorisés peuvent se recouvrir : « D:\ » et « D:\Photos ». Comparer les
 * chemins ne suffit donc pas pour éviter de copier un élément sur lui-même.
 */
export async function overlaps(source: string, dir: string): Promise<"inside" | "same" | undefined> {
  if (!isDisk(source)) return undefined;
  const target = await folder(dir);
  const handle = insideDisk(source) ? await handleAt(source) : await folder(source);
  if (handle.kind === "directory" && (await handle.resolve(target)) !== null) return "inside";
  return insideDisk(source) && (await (await folder(parentPath(source))).isSameEntry(target)) ? "same" : undefined;
}

/* Liste de fichiers choisis */

export function addLocal(files: LocalFile[]) {
  // Un nom déjà pris par un dossier autorisé masquerait le fichier ajouté.
  const reserved = new Set(disks.get().map((d) => d.name));
  const safe = (name: string) => (reserved.has(name) ? `${name} (2)` : name);
  for (const { file, sub } of files) {
    let node = root;
    for (const [i, part] of parts(sub).entries()) {
      const name = i ? part : safe(part);
      let next = node.children!.get(name);
      if (!next?.children) node.children!.set(name, (next = folderNode(name, joinPath(node.path, name))));
      node = next;
    }
    const name = node === root ? safe(file.name) : file.name;
    node.children!.set(name, { name, path: joinPath(node.path, name), dir: false, size: file.size, modified: new Date(file.lastModified).toISOString(), file });
  }
  changed();
}

/** Retire de la liste, sans jamais toucher au disque. */
export function forgetLocal(paths: string[]) {
  const gone = new Set(paths);
  if (disks.get().some((d) => gone.has(`/${d.name}`))) {
    disks.set(disks.get().filter((d) => !gone.has(`/${d.name}`)));
    remember();
  }
  for (const path of paths) findNode(parentPath(path))?.children?.delete(parts(path).at(-1)!);
  changed();
}

/** Ouvre le sélecteur du système. Les dossiers ne sont pas proposés sur iPhone. */
export function pickFiles(folder: boolean): Promise<LocalFile[]> {
  return new Promise((resolve) => {
    document.querySelector("input[data-testid=picker]")?.remove();
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.hidden = true;
    input.webkitdirectory = folder;
    input.dataset.testid = "picker";
    input.onchange = () => {
      input.remove();
      resolve(Array.from(input.files ?? [], (file) => ({ file, sub: file.webkitRelativePath.split("/").slice(0, -1).join("/") })));
    };
    input.oncancel = () => {
      input.remove();
      resolve([]);
    };
    // Safari ignore un champ absent de la page.
    document.body.append(input);
    input.click();
  });
}

/** Lit un dépôt venant du système, dossiers compris. */
export async function readDrop(transfer: DataTransfer): Promise<LocalFile[]> {
  // Les éléments ne sont plus lisibles après la première attente.
  const entries = Array.from(transfer.items, (i) => i.webkitGetAsEntry()).filter((e) => e !== null);
  const out: LocalFile[] = [];
  const walk = async (entry: FileSystemEntry, sub: string): Promise<void> => {
    if (entry.isFile) {
      out.push({ file: await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)), sub });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const inside = [sub, entry.name].filter(Boolean).join("/");
    for (;;) {
      // Le navigateur rend le contenu par lots de cent.
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!batch.length) return;
      for (const e of batch) await walk(e, inside);
    }
  };
  for (const e of entries) await walk(e, "");
  return out;
}

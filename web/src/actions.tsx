import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import {
  ClipboardPaste, Columns2, Copy, Download, Eye, FileArchive, Gamepad2, ShieldCheck, SquareTerminal, FilePlus2, FileText, FolderSync, LoaderCircle, FolderOpen, FolderPlus, FolderUp, Info, ListX, PackageOpen, PencilLine, Scissors, Send, SquareCheck, Star, StarOff, Trash2, Upload,
} from "lucide-react";
import { api, ApiError, post, type Entry, type Favorite, type Job } from "./api";
import { browseArchive } from "./ArchiveBrowser";
import { compress } from "./archives";
import { showRights } from "./rights";
import { runScript } from "./scripts";
import { addToSteam } from "./steam";
import { client, favorites, moveFavorites, places, refreshAll, remotes, starFavorite } from "./client";
import { startDiskJob } from "./diskjobs";
import type { OpenFile } from "./Editor";
import { errorText, formatDate, formatSize, t } from "./i18n";
import { link } from "./link";
import {
  addDisk, addLocal, collectLocal, deleteLocal, diskAccess, forgetLocal, guard, insideDisk, isDisk, joinPath, localSize, makeFolder, openLocal, parentPath, pickFiles, renameLocal, writeLocal,
} from "./local";
import { archiveFolder, isArchive, isProgram, isScript, mediaKind, previewKind } from "./media";
import { DECK, layout, LOCAL, openBeside, type Loc, type Pane } from "./panes";
import { Preview } from "./Preview";
import { createStore } from "./store";
import { comparable, writable as canWrite } from "./sync";
import { openSync } from "./SyncDialog";
import { looksText, maybeText } from "./text";
import { Button, Confirm, Dialog, NameDialog, notify, notifyError, openDialog, type MenuItem } from "./ui";
import { follow, renamed } from "./undo";
import { addUploads } from "./uploads";

/** Dossier précis : « local », « deck » ou l'identifiant d'un serveur. */
export type Place = { src: string; path: string };
export type Items = { src: string; entries: Entry[] };

export const sourceName = (src: string) =>
  src === LOCAL ? t("place.local") : src === DECK ? t("place.deck") : (remotes().find((r) => r.id === src)?.name ?? "?");

/** Le dossier montré par un panneau, quand il peut recevoir des fichiers. */
export function placeOf(loc: Loc): Place | undefined {
  if (loc.kind === "local") return { src: LOCAL, path: loc.path };
  if (loc.kind !== "files") return undefined;
  if (loc.path) return loc;
  if (loc.src !== DECK) return { src: loc.src, path: remotes().find((r) => r.id === loc.src)?.start || "/" };
  const home = places()[0]?.path;
  return home ? { src: DECK, path: home } : undefined;
}

export const locOf = (place: Place): Loc => (place.src === LOCAL ? { kind: "local", path: place.path } : { kind: "files", ...place });

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || "/";
export const placeLabel = (p: Place) => (p.path === "/" ? sourceName(p.src) : `${sourceName(p.src)} · ${baseName(p.path)}`);
const describe = (entries: Entry[]) => (entries.length === 1 ? entries[0]!.name : t("pane.count", { n: entries.length }));

/* Presse-papiers interne : celui du système est interdit en HTTP. */

export const clipboard = createStore<(Items & { cut: boolean }) | null>(null);

export async function paste(to: Place) {
  const held = clipboard.get();
  if (!held) return;
  if (held.cut) clipboard.set(null);
  await transfer(held.cut ? "move" : "copy", held, to);
}

/* Transferts */

type Conflict = "" | "replace" | "rename" | "skip";

export async function transfer(kind: "copy" | "move", from: Items, to: Place, conflict: Conflict = ""): Promise<void> {
  const paths = from.entries.map((e) => e.path);
  if (!paths.length) return;
  try {
    if (to.src === LOCAL) {
      if (isDisk(to.path)) {
        // Vers le disque, on ne supprime jamais l'original situé ailleurs.
        if (kind === "move" && from.src !== LOCAL) notify(t("local.kept"));
        await startDiskJob({ kind: from.src === LOCAL ? kind : "copy", src: from.src, entries: from.entries, dir: to.path, conflict });
      } else if (from.src !== LOCAL) download(from);
      return;
    }
    if (from.src === LOCAL) return addUploads(await collectLocal(from.entries), to.src, to.path);
    const job = await post<Job>("jobs", { kind, src: from.src, paths, dst: to.src, dir: to.path, conflict });
    if (kind === "move" && conflict !== "replace") follow(job);
    void client.invalidateQueries({ queryKey: ["jobs"] });
  } catch (e) {
    if (e instanceof ApiError && e.code === "conflict") {
      const names = e.body.names as string[];
      openDialog((close) => <ConflictDialog names={names} close={close} choose={(c) => void transfer(kind, from, to, c)} />);
    } else notifyError(e);
  }
}

/** « skip » est la seule autre issue quand rien ne peut être remplacé. */
export function ConflictDialog({ names, choose, close, text = t("dialog.conflictText"), skip = t("dialog.skip"), replace = true }: { names: string[]; choose: (c: Conflict) => void; close: () => void; text?: string; skip?: string; replace?: boolean }) {
  const pick = (c: Conflict) => () => {
    close();
    choose(c);
  };
  return (
    <Dialog title={t("dialog.conflictTitle")} close={close}>
      <ul className="rounded-xl bg-ink p-3 text-sm">
        {names.slice(0, 6).map((n) => <li key={n} className="truncate">{n}</li>)}
        {names.length > 6 && <li className="text-soft">{t("dialog.more", { n: names.length - 6 })}</li>}
      </ul>
      <p className="mt-4 text-sm text-soft">{text}</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button onClick={pick("skip")}>{skip}</Button>
        {replace && <Button onClick={pick("replace")}>{t("dialog.replace")}</Button>}
        <Button tone="accent" onClick={pick("rename")}>{t("dialog.keepBoth")}</Button>
      </div>
    </Dialog>
  );
}

/** Extraction par le Deck, dans un nouveau dossier au nom de l'archive. */
export const extract = (entries: Entry[], to: Place) =>
  void post("jobs", { kind: "extract", src: DECK, paths: entries.map((e) => e.path), dst: to.src, dir: to.path }).then(
    () => client.invalidateQueries({ queryKey: ["jobs"] }),
    notifyError,
  );

export function download({ src, entries }: Items) {
  if (!entries.length) return;
  const query = new URLSearchParams({ src });
  for (const e of entries) query.append("path", e.path);
  const anchor = document.createElement("a");
  anchor.href = link(`download?${query}`);
  anchor.download = "";
  anchor.click();
  notify(t("activity.download"));
}

export async function sendHere(to: Place, folder: boolean) {
  const files = await pickFiles(folder);
  if (to.src === LOCAL) addLocal(files);
  else addUploads(files, to.src, to.path);
}

/* Suppression */

export function remove({ src, entries }: Items, forever = src !== DECK) {
  if (!entries.length) return;
  const paths = entries.map((e) => e.path);
  if (src === LOCAL && !paths.every(insideDisk)) return forgetLocal(paths.filter((p) => !insideDisk(p)));
  const start = (kind: "trash" | "delete") =>
    post<Job>("jobs", { kind, src, paths }).then((job) => (kind === "trash" && follow(job), client.invalidateQueries({ queryKey: ["jobs"] })), notifyError);
  const erase = async () => {
    if (src !== LOCAL) return start("delete");
    for (const path of paths) await guard(deleteLocal(path)).catch(notifyError);
    refreshAll();
  };
  if (!forever) return void start("trash");
  openDialog((close) => (
    <Confirm title={t("dialog.deleteTitle")} text={t("dialog.deleteText", { what: describe(entries) })} action={t("menu.delete")} run={() => void erase()} close={close} />
  ));
}

/* Création et renommage */

const change = async (path: string, body: object) => {
  await post(path, body);
  refreshAll();
};

async function create(to: Place, kind: "folders" | "newfile", name: string) {
  if (to.src !== LOCAL) return change(kind, { ...to, name });
  await guard(kind === "folders" ? makeFolder(to.path, name) : writeLocal(to.path, name, new Blob(), { replace: false }));
  refreshAll();
}

const createIn = (to: Place, kind: "folders" | "newfile") =>
  openDialog((close) => (
    <NameDialog title={t(kind === "folders" ? "menu.newFolder" : "menu.newFile")} action={t("dialog.create")} close={close} save={(name) => create(to, kind, name)} />
  ));

async function changeName(src: string, entry: Entry, name: string) {
  const there = joinPath(parentPath(entry.path), name);
  if (src !== LOCAL) {
    const run = async (from: string, to: string) => {
      await change("rename", { src, path: from, name: baseName(to) });
      moveFavorites(src, from, src, to);
    };
    await run(entry.path, there);
    return renamed(name, () => run(there, entry.path));
  }
  // Le navigateur ne renomme pas les dossiers : copie complète, puis retrait de l'ancien.
  if (await guard(renameLocal(entry.path, name))) renamed(name, () => guard(renameLocal(there, entry.name)));
  else await startDiskJob({ kind: "move", src, entries: [entry], dir: parentPath(entry.path), conflict: "", as: name });
  refreshAll();
}

export const rename = (src: string, entry: Entry) =>
  openDialog((close) => (
    <NameDialog title={t("menu.rename")} action={t("menu.rename")} initial={entry.name} file={!entry.dir} close={close} save={(name) => changeName(src, entry, name)} />
  ));

/* Favoris */

const favoriteOf = (src: string, path: string) => favorites().find((f) => f.src === src && f.path === path);

export const setFavorite = (f: Favorite, on: boolean) => void starFavorite(f, on).catch(notifyError);

export function favoriteItem(f: Favorite): MenuItem {
  const starred = !!favoriteOf(f.src, f.path);
  return { label: t(starred ? "menu.unstar" : "menu.star"), icon: starred ? StarOff : Star, run: () => setFavorite(f, !starred) };
}

/* Éditeur : chargé seulement à la première ouverture */

const Editor = lazy(() => import("./Editor"));

const editable = (src: string, e: Entry, test: (e: Entry) => boolean) => !e.dir && !e.broken && (src !== LOCAL || insideDisk(e.path)) && test(e);

export function editText(src: string, entry: Entry) {
  const file: OpenFile = { src, path: entry.path, name: entry.name };
  openDialog((close) => (
    <Suspense fallback={<LoaderCircle className="fixed inset-0 z-50 m-auto size-10 animate-spin text-accent" />}>
      <Editor file={file} close={close} />
    </Suspense>
  ));
}

export const canPreview = (e: Entry) => !e.dir && !e.broken && !!previewKind(e.name);

/** Montre un fichier ; les autres médias, ou les autres documents, du même dossier restent à portée de flèche. */
export function preview(src: string, entry: Entry, list: Entry[]) {
  const media = !!mediaKind(entry.name);
  const same = list.filter((e) => canPreview(e) && !!mediaKind(e.name) === media);
  const start = same.findIndex((e) => e.path === entry.path);
  openDialog((close) => <Preview src={src} list={start < 0 ? [entry] : same} start={Math.max(0, start)} close={close} />);
}

/** Action d'un double-clic sur un fichier. */
export function openFile(src: string, entry: Entry, list: Entry[]) {
  const kind = entry.broken ? undefined : previewKind(entry.name);
  if (kind && kind !== "text") preview(src, entry, list);
  else if (src === DECK && !entry.broken && isArchive(entry.name)) openDialog((close) => <ExtractDialog entry={entry} close={close} />);
  else if (editable(src, entry, looksText)) editText(src, entry);
  else if (kind) preview(src, entry, list); // trop gros pour l'éditeur
  else if (src !== LOCAL) download({ src, entries: [entry] });
}

function ExtractDialog({ entry, close }: { entry: Entry; close: () => void }) {
  const here = { src: DECK, path: parentPath(entry.path) };
  const done = (run: () => void) => () => {
    close();
    run();
  };
  return (
    <Dialog title={entry.name} subtitle={formatSize(entry.size)} icon={PackageOpen} close={close}>
      <p className="text-sm text-soft">{t("extract.text", { name: archiveFolder(entry.name) })}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button onClick={done(() => download({ src: DECK, entries: [entry] }))}>{t("menu.download")}</Button>
        <Button onClick={done(() => browseArchive(entry))}>{t("archive.look")}</Button>
        <Button tone="accent" onClick={done(() => extract([entry], here))}>{t("menu.extract")}</Button>
      </div>
    </Dialog>
  );
}

const contentUrl = ({ src, path }: Place) => link(`content?${new URLSearchParams({ src, path })}`);
const localVersion = (f: File) => `${f.lastModified}:${f.size}`;

async function request(url: string, init: RequestInit): Promise<Response> {
  const response = await fetch(url, init).catch(() => {
    throw new ApiError("unreachable", 0);
  });
  if (response.ok) return response;
  if (response.status === 401) void client.invalidateQueries({ queryKey: ["session"] });
  const body = await response.json().catch(() => ({}));
  throw new ApiError(String(body.error ?? "unknown"), response.status, body);
}

export async function readContent(file: Place): Promise<{ data: Uint8Array; version: string }> {
  if (file.src === LOCAL) {
    const f = await guard(openLocal(file.path));
    return { data: new Uint8Array(await guard(f.arrayBuffer())), version: localVersion(f) };
  }
  const response = await request(contentUrl(file), { headers: { "X-DeckDrop": "1" } });
  return { data: new Uint8Array(await response.arrayBuffer()), version: response.headers.get("X-Content-Version") ?? "" };
}

/** Lit au plus `max` octets, sans attendre la suite. */
export async function readHead(file: Place, max: number, signal: AbortSignal): Promise<Uint8Array> {
  if (file.src === LOCAL) return new Uint8Array(await guard((await guard(openLocal(file.path))).slice(0, max).arrayBuffer()));
  const response = await request(link(`download?${new URLSearchParams({ src: file.src, path: file.path })}`), { headers: { "X-DeckDrop": "1" }, signal });
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = response.body!.getReader();
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value.subarray(0, max - size));
    size += value.length;
  }
  void reader.cancel().catch(() => {});
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** Enregistre et renvoie la nouvelle version. Lève « changed » si le fichier a bougé depuis. */
export async function writeContent(file: Place, data: Uint8Array<ArrayBuffer>, version: string): Promise<string> {
  if (file.src === LOCAL) {
    if (localVersion(await guard(openLocal(file.path))) !== version) throw new ApiError("changed", 409);
    await guard(writeLocal(parentPath(file.path), baseName(file.path), new Blob([data]), { replace: true }));
    refreshAll();
    return localVersion(await guard(openLocal(file.path)));
  }
  const response = await request(contentUrl(file), { method: "PUT", body: data, headers: { "X-DeckDrop": "1", "X-Content-Version": version } });
  refreshAll();
  return ((await response.json()) as { version: string }).version;
}

/* Propriétés */

const showProperties = (items: Items) => openDialog((close) => <Properties {...items} close={close} />);

function Properties({ src, entries, close }: Items & { close: () => void }) {
  const total = useQuery({
    queryKey: ["size", src, entries.map((e) => e.path)],
    queryFn: async ({ signal }) => {
      let [bytes, files] = [0, 0];
      for (const e of entries) {
        const size =
          src === LOCAL ? await localSize(e)
          : e.dir && !e.link ? await api<{ bytes: number; files: number }>(`size?${new URLSearchParams({ src, path: e.path })}`, { signal })
          : { bytes: e.size, files: 1 };
        bytes += size.bytes;
        files += size.files;
      }
      return { bytes, files };
    },
    gcTime: 0,
  });
  const one = entries.length === 1 ? entries[0]! : undefined;
  const size = total.data ? t("prop.content", { size: formatSize(total.data.bytes), n: total.data.files }) : total.isError ? errorText("unknown") : t("prop.computing");
  const rows: [string, string | undefined][] = [
    [t("prop.type"), one && (one.link ? t("prop.link") : one.dir ? t("prop.folder") : t("prop.file"))],
    [t("pane.size"), size],
    [t("prop.path"), one?.path],
    [t("pane.modified"), one && formatDate(one.modified)],
    [t("prop.rights"), one?.mode],
  ];
  return (
    <Dialog title={describe(entries)} close={close}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-3 text-sm">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-soft">{k}</dt>
            <dd className="break-all">{v}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

/* Menus */

const otherPlaces = (pane: Pane) => {
  const seen = new Set<string>();
  return layout().panes.flatMap((p) => {
    const place = p.id === pane.id ? undefined : placeOf(p.loc);
    const key = `${place?.src}:${place?.path}`;
    if (!place || seen.has(key)) return [];
    seen.add(key);
    return [place];
  });
};

type Tools = { open: (e: Entry) => void; select: () => void; list: Entry[]; reveal?: () => void };

export function entryMenu(pane: Pane, here: Place, entries: Entry[], { open, select, list, reveal }: Tools): (MenuItem | false)[] {
  const { src } = here;
  const one = entries.length === 1 ? entries[0]! : undefined;
  const local = src === LOCAL;
  const disk = local && entries.every((e) => insideDisk(e.path));
  const owned = !local || disk; // modifiable, et pas seulement listé
  const items = { src, entries };
  const targets = otherPlaces(pane).filter((p) => !(p.src === src && p.path === here.path) && (p.src !== LOCAL || isDisk(p.path)));
  const packed = entries.every((e) => !e.dir && !e.broken && isArchive(e.name));
  const archives = packed && src === DECK;
  const plainFile = src === DECK && !!one && !one.dir && !one.broken;
  return [
    !!one && canPreview(one) && { label: t("menu.preview"), icon: Eye, hint: t("key.space"), run: () => preview(src, one, list) },
    !!reveal && { label: t("search.reveal"), icon: FolderOpen, run: reveal },
    !!one?.dir && { label: t("menu.open"), icon: FolderOpen, hint: "↵", run: () => open(one) },
    !!one?.dir && { label: t("menu.beside"), icon: Columns2, run: () => openBeside(locOf({ src, path: one.path }), pane.id) },
    !!one && editable(src, one, maybeText) && { label: t("menu.edit_text"), icon: FileText, run: () => editText(src, one) },
    !!one && plainFile && isScript(one.name) && { label: t("menu.run"), icon: SquareTerminal, run: () => void runScript(one, () => editText(src, one)) },
    !!one && plainFile && isProgram(one.name) && { label: t("menu.steam"), icon: Gamepad2, run: () => addToSteam(one) },
    archives && !!one && { label: t("archive.look"), icon: FolderOpen, run: () => browseArchive(one) },
    archives && { label: t("menu.extract"), icon: PackageOpen, run: () => extract(entries, here) },
    packed && !archives && { label: t("menu.extractFirst"), icon: PackageOpen, disabled: true, run: () => {} },
    ...(archives ? targets.filter((to) => to.src !== LOCAL).map((to) => ({ label: t("menu.extractTo", { to: placeLabel(to) }), icon: PackageOpen, run: () => extract(entries, to) })) : []),
    src === DECK && entries.every((e) => !e.broken) && { label: t("menu.compress"), icon: FileArchive, run: () => compress(entries, here.path) },
    !local && { label: t(one && !one.dir ? "menu.download" : "menu.downloadZip"), icon: Download, run: () => download(items) },
    null,
    ...targets.flatMap((to): MenuItem[] => [
      { label: t(local && to.src !== LOCAL ? "menu.sendTo" : "menu.copyTo", { to: placeLabel(to) }), icon: Send, run: () => void transfer("copy", items, to) },
      ...(local === (to.src === LOCAL) && owned ? [{ label: t("menu.moveTo", { to: placeLabel(to) }), icon: Send, run: () => void transfer("move", items, to) }] : []),
    ]),
    null,
    { label: t("menu.copy"), icon: Copy, hint: "Ctrl C", run: () => clipboard.set({ ...items, cut: false }) },
    owned && { label: t("menu.cut"), icon: Scissors, hint: "Ctrl X", run: () => clipboard.set({ ...items, cut: true }) },
    !!one?.dir && !!clipboard.get() && (!local || isDisk(one.path)) && { label: t("menu.pasteInto"), icon: ClipboardPaste, run: () => void paste({ src, path: one.path }) },
    null,
    !!one && owned && { label: t("menu.rename"), icon: PencilLine, hint: "F2", run: () => rename(src, one) },
    !!one && !local && favoriteItem({ src, path: one.path, dir: one.dir }),
    !!one && { label: t("menu.select"), icon: SquareCheck, run: select },
    src === DECK && entries.every((e) => !e.link && !e.broken) && { label: t("menu.rights"), icon: ShieldCheck, run: () => showRights(entries) },
    { label: t("menu.properties"), icon: Info, run: () => showProperties(items) },
    null,
    !owned && { label: t("local.forget"), icon: ListX, run: () => remove(items) },
    src === DECK && { label: t("menu.trash"), icon: Trash2, danger: true, hint: t("key.delete"), run: () => remove(items) },
    owned && { label: t("menu.delete"), icon: Trash2, danger: true, hint: t(src === DECK ? "key.shiftDelete" : "key.delete"), run: () => remove(items, true) },
  ];
}

/**
 * Choisit un dossier du poste. Sur une page sécurisée de Chrome ou Edge, il s'ouvre en
 * lecture et écriture ; ailleurs, ses fichiers sont seulement listés pour l'envoi.
 */
export async function chooseFolder(here: Place, go: (path: string) => void) {
  if (!diskAccess) return sendHere(here, true);
  const path = await guard(addDisk()).catch((e) => (notifyError(e), undefined));
  if (path) go(path);
}

type FolderTools = { pane: Pane; refresh?: MenuItem; selectAll?: () => void; go: (path: string) => void };

export function folderMenu(here: Place, { pane, refresh, selectAll, go }: FolderTools): (MenuItem | false | undefined)[] {
  const held = clipboard.get();
  const local = here.src === LOCAL;
  const writable = !local || isDisk(here.path);
  return [
    writable && { label: t("menu.newFolder"), icon: FolderPlus, run: () => createIn(here, "folders") },
    writable && { label: t("menu.newFile"), icon: FilePlus2, run: () => createIn(here, "newfile") },
    null,
    !local && { label: t("menu.uploadFiles"), icon: Upload, run: () => void sendHere(here, false) },
    !local && { label: t("menu.uploadFolder"), icon: FolderUp, run: () => void sendHere(here, true) },
    local && { label: t("local.folder"), icon: FolderUp, run: () => void chooseFolder(writable ? { src: LOCAL, path: "/" } : here, go) },
    local && !writable && { label: t("local.files"), icon: Upload, run: () => void sendHere(here, false) },
    null,
    writable && { label: t("menu.paste", { n: held?.entries.length ?? 0 }), icon: ClipboardPaste, hint: "Ctrl V", disabled: !held, run: () => void paste(here) },
    selectAll && { label: t("menu.selectAll"), icon: SquareCheck, hint: "Ctrl A", run: selectAll },
    ...otherPlaces(pane).filter((to) => comparable(here, to) && (canWrite(here) || canWrite(to))).map((to) => ({ label: t("sync.menu", { to: placeLabel(to) }), icon: FolderSync, run: () => openSync(here, to) })),
    refresh,
  ];
}

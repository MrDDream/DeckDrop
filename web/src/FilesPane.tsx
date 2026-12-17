import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ArrowDown, ArrowUp, CornerLeftUp, Download, EllipsisVertical,
  FolderInput, FolderOpen, FolderSearch, FolderUp, Laptop, LayoutGrid, List, ListX, LockKeyhole, PackageOpen, Plus, RefreshCw, SearchX, Trash2, TriangleAlert, Upload, X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { canPreview, chooseFolder, clipboard, download, entryMenu, extract, folderMenu, locOf, openFile, paste, placeOf, preview, remove, rename, sendHere, transfer, type Place } from "./actions";
import { ApiError, errorCode, type Entry, type Listing } from "./api";
import { usePlaces, useRemotes } from "./client";
import { dragged, startDrag, useDropZone } from "./drag";
import { errorText, formatDate, formatSize, pair, t } from "./i18n";
import { addLocal, diskAccess, insideDisk, isDisk, readDrop, unlock, useDisks } from "./local";
import { formatOf, isArchive, previewKind } from "./media";
import { DropHint, PaneFrame } from "./PaneFrame";
import { PathBar, readFolder } from "./PathBar";
import { DECK, LOCAL, navigate, type Pane, setLook, type Sort } from "./panes";
import { useSearch } from "./search";
import { language, useSettings } from "./settings";
import { Thumb } from "./Thumb";
import { below, Button, IconButton, Message, notifyError, openMenu } from "./ui";
import { addUploads } from "./uploads";

const none: Entry[] = [];
const byName: Sort = { by: "name", down: false };
const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";

// Au doigt, un appui ouvre ; à la souris, il sélectionne et le double-clic ouvre.
let touch = false;
addEventListener("pointerdown", (e) => void (touch = e.pointerType === "touch"), true);

export function FilesPane({ pane }: { pane: Pane }) {
  usePlaces();
  const known = useRemotes();
  const disks = useDisks();
  const place = placeOf(pane.loc);
  const local = place?.src === LOCAL;
  const disk = local && isDisk(place.path); // vrai dossier du disque, modifiable
  const locked = local && disks.some((d) => !d.granted && `/${d.name}` === `/${place.path.split("/")[1]}`);
  const { hidden } = useSettings();
  const lang = language();
  const grid = !!pane.grid;
  const listing = useQuery({
    queryKey: ["files", place?.src, place?.path],
    queryFn: ({ signal }): Promise<Listing> => readFolder(place!.src, place!.path, signal),
    // Un serveur gardé par le navigateur doit d'abord être rendu au Deck.
    enabled: !!place && !locked && (local || place.src === DECK || known.isSuccess),
    // Garde l'ancien contenu pendant le chargement, mais jamais celui d'une autre source.
    placeholderData: (old, query) => (query?.queryKey[1] === place?.src ? keepPreviousData(old) : undefined),
  });
  const key = `${place?.src}:${place?.path}`;
  const [typing, setTyping] = useState(false);
  const [filter, setFilter] = useState<string>();
  const [deep, setDeep] = useState(false);
  const sort = pane.sort ?? byName;
  const setSort = (sort: Sort) => setLook(pane.id, { sort });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [cursor, setCursor] = useState<string>();
  const anchor = useRef<string>(undefined);
  const list = useRef<HTMLDivElement>(null);

  // Un autre dossier repart sans sélection ni filtre.
  const [lastKey, setLastKey] = useState(key);
  if (key !== lastKey) {
    setLastKey(key);
    setSelected(new Set());
    setCursor(undefined);
    setFilter(undefined);
    setTyping(false);
    setDeep(false);
  }
  useEffect(() => void (list.current && (list.current.scrollTop = 0)), [key]);

  // Filtre étendu aux sous-dossiers : le Deck cherche, la liste montre ses résultats.
  const found = useSearch(place?.src ?? DECK, place?.path ?? "/", filter ?? "", hidden, deep && !local && !!place);
  const searching = deep && !!filter?.trim();
  const all = searching ? found.entries : (listing.data?.entries ?? none);
  const entries = useMemo(() => {
    const wanted = searching ? undefined : filter?.toLocaleLowerCase(lang);
    const names = new Intl.Collator(lang, { numeric: true, sensitivity: "base" });
    const way = sort.down ? -1 : 1;
    return all
      .filter((e) => (hidden || !e.name.startsWith(".")) && (!wanted || e.name.toLocaleLowerCase(lang).includes(wanted)))
      .sort((a, b) => {
        if (a.dir !== b.dir) return a.dir ? -1 : 1;
        const order = sort.by === "format" ? names.compare(formatOf(a.name), formatOf(b.name)) : sort.by === "size" ? a.size - b.size : sort.by === "modified" ? Date.parse(a.modified) - Date.parse(b.modified) : 0;
        return way * (order || names.compare(a.name, b.name));
      });
  }, [all, filter, searching, hidden, lang, sort]);
  // Un élément disparu ou masqué ne doit jamais rester visé par une action.
  const chosen = entries.filter((e) => selected.has(e.path));

  const drop = useDropZone({
    accepts: (from, folder) => {
      if (!place) return false;
      const to = folder ?? place.path;
      if (from === "system") return !local || !isDisk(to);
      const d = dragged.get()!;
      if (local && !isDisk(to)) return d.src !== LOCAL; // téléchargement classique
      return d.src !== place.src || (d.path !== to && !d.entries.some((e) => to === e.path || to.startsWith(`${e.path}/`)));
    },
    onDrop: (e, folder) => {
      const to = { src: place!.src, path: folder ?? place!.path };
      const from = dragged.get();
      if (from) {
        dragged.set(null);
        void transfer(e.shiftKey || from.pane === pane.id ? "move" : "copy", from, to);
      } else {
        void readDrop(e.dataTransfer).then((files) => {
          if (local) addLocal(to.path === "/" ? files : files.map((f) => ({ ...f, sub: [to.path.slice(1), f.sub].filter(Boolean).join("/") })));
          else addUploads(files, to.src, to.path);
        }, notifyError);
      }
    },
  });

  const go = (path: string) => place && navigate(pane.id, locOf({ src: place.src, path }));
  const open = (e: Entry) => {
    if (e.dir) go(e.path);
    else openFile(place!.src, e, entries);
  };
  const selectAll = () => setSelected(new Set(entries.map((e) => e.path)));
  const choose = (e: Entry, how: "only" | "toggle" | "range") => {
    if (how === "range" && anchor.current) {
      const [a, b] = [entries.findIndex((x) => x.path === anchor.current), entries.indexOf(e)].sort((x, y) => x - y);
      setSelected(new Set(entries.slice(Math.max(0, a!), b! + 1).map((x) => x.path)));
    } else {
      if (how === "toggle") {
        const next = new Set(selected);
        if (!next.delete(e.path)) next.add(e.path);
        setSelected(next);
      } else setSelected(new Set([e.path]));
      anchor.current = e.path;
    }
    setCursor(e.path);
  };

  const showEntryMenu = (at: { x: number; y: number }, e: Entry) => {
    if (!place) return;
    const targets = selected.has(e.path) ? chosen : [e];
    if (!selected.has(e.path) && !touch) choose(e, "only");
    const here = searching && targets.length === 1 ? { src: place.src, path: parentOf(e.path) } : place;
    const reveal = searching && targets.length === 1 ? () => go(here.path) : undefined;
    openMenu(at, entryMenu(pane, here, targets, { open, select: () => choose(e, "toggle"), list: entries, reveal }), targets.length > 1 ? t("pane.selected", { n: targets.length }) : e.name);
  };
  const showFolderMenu = (at: { x: number; y: number }) => {
    if (!place) return;
    const refresh = { label: t("pane.refresh"), icon: RefreshCw, run: () => void listing.refetch() };
    openMenu(at, folderMenu(place, { pane, refresh, go, selectAll: entries.length ? selectAll : undefined }));
  };

  const owned = !local || (chosen.length > 0 && chosen.every((e) => insideDisk(e.path)));
  const onKeyDown = (e: KeyboardEvent) => {
    if (!place || (e.target as Element).closest("button")) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const at = entries.findIndex((x) => x.path === cursor);
    // En vignettes, haut et bas sautent une rangée.
    const row = grid ? getComputedStyle(list.current!.querySelector("[role=rowgroup]") ?? list.current!).gridTemplateColumns.split(" ").length : 1;
    const move = { ArrowDown: at < 0 ? 0 : at + row, ArrowUp: Math.max(0, at - row), ...(grid && { ArrowRight: at + 1, ArrowLeft: Math.max(0, at - 1) }), Home: 0, End: entries.length - 1, PageDown: at + 12, PageUp: Math.max(0, at - 12) }[e.key];
    const items = { src: place.src, entries: chosen };
    if (move !== undefined) {
      const next = entries[Math.min(move, entries.length - 1)];
      if (next) {
        choose(next, e.shiftKey ? "range" : "only");
        list.current?.querySelector(`[data-path="${CSS.escape(next.path)}"]`)?.scrollIntoView({ block: "nearest" });
      }
    } else if (e.key === "Enter" && chosen.length === 1) open(chosen[0]!);
    else if (e.key === " " && chosen.length === 1 && canPreview(chosen[0]!)) preview(place.src, chosen[0]!, entries);
    else if (e.key === "Backspace" && place.path !== "/") go(parentOf(place.path));
    else if (e.key === "Escape") setSelected(new Set());
    else if (e.key === "F2" && chosen.length === 1 && owned) rename(place.src, chosen[0]!);
    else if (e.key === "Delete") remove(items, e.shiftKey || place.src !== DECK);
    else if (ctrl && e.key === "a") selectAll();
    else if (ctrl && e.key === "c" && chosen.length) clipboard.set({ ...items, cut: false });
    else if (ctrl && e.key === "x" && chosen.length && owned) clipboard.set({ ...items, cut: true });
    else if (ctrl && e.key === "v") void paste(place);
    else if (ctrl && e.key === "l") setTyping(true);
    else if (ctrl && e.key === "f") setFilter(filter ?? "");
    else return;
    e.preventDefault();
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const path = (e.target as Element).closest("[data-path]")?.getAttribute("data-path");
    // La touche Menu du clavier vise la sélection.
    const entry = entries.find((x) => x.path === (path ?? (e.button === 0 ? cursor : undefined)));
    if (entry) showEntryMenu({ x: e.clientX, y: e.clientY }, entry);
    else showFolderMenu({ x: e.clientX, y: e.clientY });
  };

  const held = clipboard.use();
  const cut = held?.cut && held.src === place?.src ? new Set(held.entries.map((e) => e.path)) : undefined;
  const refused = listing.isError && !listing.data;
  const detail = listing.error instanceof ApiError && listing.error.code === "remote" ? String(listing.error.body.message ?? "") : "";
  const toLocal = local && !disk && !drop.over?.system && !(drop.over?.folder && isDisk(drop.over.folder));

  return (
    <PaneFrame
      pane={pane}
      filter={filter}
      setFilter={(text) => {
        setFilter(text);
        if (text === undefined) setDeep(false);
      }}
      filterTools={
        !local && place && (
          <div className="flex items-center gap-3 px-3 pt-2 text-xs text-soft">
            <button aria-pressed={deep} onClick={() => setDeep(!deep)} className={`flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm ${deep ? "bg-fill font-semibold text-white" : "bg-raised hover:text-fg"}`}>
              <FolderSearch className="size-4" /> {t("search.deep")}
            </button>
            {searching && (
              <span role="status" className="min-w-0 truncate tabular-nums">
                {found.busy ? t("search.busy") : [t("search.found", { n: found.entries.length }), found.unread > 0 && t("search.unread", { n: found.unread })].filter(Boolean).join(" · ")}
              </span>
            )}
          </div>
        )
      }
      tools={
        <>
          {(!local || disk) && <IconButton label={t("pane.refresh")} icon={RefreshCw} iconClass={listing.isFetching ? "animate-spin" : ""} onClick={() => void listing.refetch()} />}
          {entries.length > 0 && <IconButton label={t(grid ? "pane.list" : "pane.grid")} icon={grid ? List : LayoutGrid} onClick={() => setLook(pane.id, { grid: !grid })} />}
          <IconButton label={t("pane.new")} icon={Plus} aria-haspopup="menu" onClick={(e) => showFolderMenu(below(e))} className="bg-fill text-white! hover:bg-fill! hover:brightness-110" />
        </>
      }
      subheader={
        place && (
          <div className="flex items-center gap-1 border-b border-line px-2 py-1">
            <IconButton label={t("pane.up")} icon={CornerLeftUp} disabled={place.path === "/"} onClick={() => go(parentOf(place.path))} />
            <PathBar place={place} go={go} editing={typing} setEditing={setTyping} />
          </div>
        )
      }
    >
      <div
        ref={list}
        role="grid"
        aria-multiselectable
        aria-label={place?.path}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
        onClick={(e) => !(e.target as Element).closest("[data-path],button") && setSelected(new Set())}
        {...drop.handlers}
        className={`flex min-h-0 flex-1 flex-col overflow-y-auto outline-none ${drop.over && drop.over.folder === undefined ? "bg-accent/10" : ""}`}
      >
        {locked ? (
          <Message icon={LockKeyhole} title={t("local.lockedTitle")}>
            <p className="mt-1 max-w-xs text-sm text-soft">{t("local.lockedText", { name: place.path.split("/")[1]! })}</p>
            <Button tone="accent" className="mt-4" onClick={() => void unlock(place.path).catch(notifyError)}>{t("local.unlock")}</Button>
          </Message>
        ) : searching && found.error && !entries.length ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(found.error))} />
        ) : refused && !searching ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(listing.error))}>
            {detail && <p className="mt-1 max-w-sm break-words text-xs text-soft">{detail}</p>}
            <Button className="mt-4" onClick={() => void listing.refetch()}>{t("pane.retry")}</Button>
          </Message>
        ) : entries.length ? (
          <>
            <Columns sort={sort} setSort={setSort} />
            <div role="rowgroup" className={`${grid ? "grid grid-cols-[repeat(auto-fill,minmax(calc(8.5rem*var(--tile)),1fr))] gap-2 small:gap-1 px-3 pt-1" : "px-1.5"} pb-28 transition-opacity ${listing.isPlaceholderData ? "opacity-50" : ""}`}>
              {entries.map((e) => (
                <Row
                  key={e.path}
                  entry={e}
                  where={searching ? parentOf(e.path).slice(place!.path === "/" ? 1 : place!.path.length + 1) || "." : undefined}
                  src={place!.src}
                  grid={grid}
                  selected={selected.has(e.path)}
                  current={cursor === e.path}
                  faded={!!cut?.has(e.path)}
                  target={drop.over?.folder === e.path}
                  onClick={(ev) => {
                    if (touch && !selected.size) e.dir || !["text", undefined].includes(previewKind(e.name)) ? open(e) : showEntryMenu({ x: ev.clientX, y: ev.clientY }, e);
                    else choose(e, ev.shiftKey ? "range" : ev.ctrlKey || ev.metaKey || touch ? "toggle" : "only");
                  }}
                  onOpen={() => !touch && open(e)}
                  onMenu={(at) => showEntryMenu(at, e)}
                  onDragStart={(ev) => startDrag(ev, { src: place!.src, entries: selected.has(e.path) ? chosen : [e], pane: pane.id, path: place!.path })}
                />
              ))}
              {searching && found.more && <p className="col-span-full px-3 py-4 text-center text-sm text-soft">{t("search.more", { n: found.entries.length })}</p>}
            </div>
          </>
        ) : local && place.path === "/" && listing.data ? (
          <LocalWelcome place={place} go={go} />
        ) : searching && found.busy ? null : listing.data && !listing.isPlaceholderData ? (
          <Message icon={filter ? SearchX : FolderOpen} title={t(filter ? "pane.noMatch" : all.length ? "pane.onlyHidden" : "pane.empty")}>
            {!all.length && <p className="mt-1 text-sm text-soft">{t("pane.emptyHint")}</p>}
          </Message>
        ) : null}
      </div>
      {chosen.length > 0 ? (
        <div className="flex items-center gap-1 border-t border-line bg-panel px-3 py-1.5 text-sm">
          <span className="min-w-0 flex-1 truncate tabular-nums">
            {t("pane.selected", { n: chosen.length })}
            {chosen.every((e) => !e.dir) && <span className="text-soft"> · {formatSize(chosen.reduce((n, e) => n + e.size, 0))}</span>}
          </span>
          {place!.src === DECK && chosen.every((e) => !e.dir && !e.broken && isArchive(e.name)) && (
            <Button tone="accent" className="flex items-center gap-2 py-1.5!" onClick={() => extract(chosen, place!)}>
              <PackageOpen className="size-4" /> {t("menu.extract")}
            </Button>
          )}
          {!local && <IconButton label={t("menu.download")} icon={Download} onClick={() => download({ src: place!.src, entries: chosen })} />}
          <IconButton
            label={t(!owned ? "local.forget" : place!.src === DECK ? "menu.trash" : "menu.delete")}
            icon={owned ? Trash2 : ListX}
            onClick={() => remove({ src: place!.src, entries: chosen })}
          />
          <IconButton label={t("pane.more")} icon={EllipsisVertical} onClick={(e) => showEntryMenu(below(e), chosen[0]!)} />
          <IconButton label={t("pane.clear")} icon={X} onClick={() => setSelected(new Set())} />
        </div>
      ) : (
        entries.length > 0 && <p className="border-t border-line px-5 py-1.5 text-xs tabular-nums text-soft">{t("pane.count", { n: entries.length })}</p>
      )}
      {drop.over && (
        <DropHint
          icon={toLocal ? Download : drop.over.system ? Upload : FolderInput}
          text={t(toLocal ? "pane.dropDownload" : drop.over.system ? (local ? "pane.dropAdd" : "pane.dropUpload") : dragged.get()?.src === LOCAL && !local ? "pane.dropUpload" : dragged.get()?.pane === pane.id ? "pane.dropMove" : "pane.dropCopy")}
        />
      )}
    </PaneFrame>
  );
}

function LocalWelcome({ place, go }: { place: Place; go: (path: string) => void }) {
  return (
    <div className="m-3 flex flex-1 flex-col items-center justify-center rounded-card border-2 border-dashed border-line p-6 text-center">
      <span className="mb-4 flex size-16 items-center justify-center rounded-full bg-accent/15 text-accent">
        <Laptop className="size-8" strokeWidth={1.5} />
      </span>
      <p className="font-semibold">{t("local.title")}</p>
      <p className="mt-2 max-w-sm text-sm text-soft">{t(diskAccess ? "local.help" : "local.helpFiles")}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button tone="accent" className="flex items-center gap-2" onClick={() => void chooseFolder(place, go)}>
          <FolderUp className="size-4" /> {t("local.folder")}
        </Button>
        <Button className="flex items-center gap-2" onClick={() => void sendHere(place, false)}>
          <Upload className="size-4" /> {t("local.files")}
        </Button>
      </div>
      {diskAccess && <p className="mt-5 max-w-sm text-xs text-soft">{t("local.limits")}</p>}
    </div>
  );
}

function Columns({ sort, setSort }: { sort: Sort; setSort: (s: Sort) => void }) {
  const head = (by: Sort["by"], label: string, style: string) => {
    const on = sort.by === by;
    const Arrow = sort.down ? ArrowDown : ArrowUp;
    return (
      <div role="columnheader" aria-sort={on ? (sort.down ? "descending" : "ascending") : "none"} className={style}>
        <button onClick={() => setSort({ by, down: on ? !sort.down : by === "size" || by === "modified" })} className={`inline-flex items-center gap-1 py-1.5 ${on ? "text-fg" : "hover:text-fg"}`}>
          {label} {on && <Arrow className="size-3" />}
        </button>
      </div>
    );
  };
  return (
    <div role="row" className="sticky top-0 z-[1] flex items-center gap-3 bg-panel pl-[4.125rem] pr-3 small:pl-[3.375rem] text-xs font-medium text-soft">
      {head("name", t("pane.name"), "min-w-0 flex-1")}
      {head("format", t("pane.format"), "w-16")}
      {head("size", t("pane.size"), "w-16 text-right @max-sm:hidden")}
      {head("modified", t("pane.modified"), "w-40 text-right @max-xl:hidden")}
      <span className="w-8" />
    </div>
  );
}

type RowProps = {
  src: string; grid: boolean; /** Dossier d'un résultat de recherche. */ where?: string;
  entry: Entry; selected: boolean; current: boolean; faded: boolean; target: boolean;
  onClick: (e: MouseEvent) => void; onOpen: () => void; onMenu: (at: { x: number; y: number }) => void; onDragStart: (e: React.DragEvent) => void;
};

function Row({ src, grid, where, entry, selected, current, faded, target, onClick, onOpen, onMenu, onDragStart }: RowProps) {
  const size = entry.broken ? t("pane.broken") : entry.dir ? "" : formatSize(entry.size);
  const format = entry.dir ? t("prop.folder") : formatOf(entry.name);
  const date = formatDate(entry.modified);
  const common = {
    role: "row", "aria-selected": selected, "data-path": entry.path, "data-folder": entry.dir && !entry.broken ? entry.path : undefined,
    draggable: true, onDragStart, onDragEnd: () => dragged.set(null), onClick, onDoubleClick: onOpen,
  };
  const look = `${target ? "bg-accent/30" : selected ? "bg-accent/15" : "hover:bg-raised/70"} ${current ? "outline outline-1 -outline-offset-1 outline-accent/50" : ""} ${faded || entry.name.startsWith(".") ? "opacity-60" : ""}`;
  const more = (
    <button
      aria-label={pair(t("pane.more"), entry.name)}
      aria-haspopup="menu"
      onClick={(e) => {
        e.stopPropagation();
        onMenu(below(e));
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`flex size-8 items-center justify-center rounded-full opacity-0 transition focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100 pointer-coarse:opacity-100 ${grid ? "absolute right-3 top-3 bg-black/60 text-white small:right-1 small:top-1 small:size-7" : "text-soft hover:bg-line hover:text-fg max-md:size-10 small:size-8"}`}
    >
      <EllipsisVertical className="size-4" />
    </button>
  );
  if (grid) {
    return (
      <div {...common} title={[where, entry.name, format, size, date].filter(Boolean).join(" · ")} className={`group relative select-none rounded-[18px] p-1.5 small:p-1 [contain-intrinsic-size:auto_160px] [content-visibility:auto] ${look}`}>
        <Thumb src={src} entry={entry} big />
        <div role="gridcell" className="px-1.5 pb-1 pt-1.5 small:px-0.5 small:pt-1">
          <span className="block truncate text-sm small:text-xs">{entry.name}</span>
          <span className="block truncate text-xs text-soft">{where ?? [format, size].filter(Boolean).join(" · ")}</span>
        </div>
        <div role="gridcell">{more}</div>
      </div>
    );
  }
  return (
    <div {...common} className={`group flex select-none items-center gap-3 rounded-xl py-1 pl-3 pr-1.5 [contain-intrinsic-size:auto_44px] [content-visibility:auto] max-md:py-1.5 small:gap-2 small:py-0 ${look}`}>
      <Thumb src={src} entry={entry} />
      <div role="gridcell" className="min-w-0 flex-1">
        <span className="block truncate text-sm max-md:text-[15px] small:text-[13px]">{entry.name}</span>
        {where !== undefined && <span className="block truncate text-xs text-soft">{where}</span>}
        <span className="block truncate text-xs text-soft @md:hidden">{[!entry.dir && format, size, date].filter(Boolean).join(" · ")}</span>
      </div>
      <div role="gridcell" title={format} className="w-16 shrink-0 truncate text-xs text-soft @max-md:hidden">{format}</div>
      <div role="gridcell" className="w-16 shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-soft @max-md:hidden">{size}</div>
      <div role="gridcell" className="w-40 whitespace-nowrap shrink-0 text-right text-xs tabular-nums text-soft @max-xl:hidden">{date}</div>
      <div role="gridcell">{more}</div>
    </div>
  );
}

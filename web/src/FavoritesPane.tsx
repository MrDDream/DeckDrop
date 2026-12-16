import { Columns2, EllipsisVertical, FileText, Folder, FolderOpen, PencilLine, Star, StarOff, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { baseName, download, openFile, setFavorite, sourceName } from "./actions";
import { api, errorCode, type Favorite, type Listing } from "./api";
import { starFavorite, useFavorites, useRemotes } from "./client";
import { errorText, pair, t } from "./i18n";
import { parentPath } from "./local";
import { PaneFrame } from "./PaneFrame";
import { navigate, openBeside, type Pane } from "./panes";
import { mediaKind } from "./media";
import { looksText } from "./text";
import { below, IconButton, Message, NameDialog, openDialog, openMenu } from "./ui";

export function FavoritesPane({ pane }: { pane: Pane }) {
  const favorites = useFavorites();
  useRemotes();
  const [filter, setFilter] = useState<string>();
  const label = (f: Favorite) => f.name || baseName(f.path);
  const items = (favorites.data ?? []).filter((f) => !filter || `${label(f)} ${f.path}`.toLowerCase().includes(filter.toLowerCase()));

  const folderOf = (f: Favorite) => ({ kind: "files" as const, src: f.src, path: f.dir ? f.path : parentPath(f.path) });
  const open = async (f: Favorite) => {
    if (f.dir) return navigate(pane.id, folderOf(f));
    // La taille décide entre l'ouverture et le dossier qui contient le fichier.
    const list = await api<Listing>(`files?${new URLSearchParams({ src: f.src, path: parentPath(f.path) })}`).catch(() => undefined);
    const entry = list?.entries.find((e) => e.path === f.path);
    if (list && entry && (looksText(entry) || mediaKind(entry.name))) openFile(f.src, entry, list.entries);
    else navigate(pane.id, folderOf(f));
  };
  const nickname = (f: Favorite) =>
    openDialog((close) => (
      <NameDialog
        title={t("favorites.nickname")}
        action={t("edit.save")}
        initial={f.name}
        hint={t("favorites.nicknameHint", { name: baseName(f.path) })}
        close={close}
        save={(name) => starFavorite({ ...f, name: name.trim() || undefined }, true)}
      />
    ));
  const showMenu = (at: { x: number; y: number }, f: Favorite) =>
    openMenu(at, [
      { label: t("menu.open"), icon: f.dir ? FolderOpen : FileText, run: () => void open(f) },
      { label: t("menu.beside"), icon: Columns2, run: () => openBeside(folderOf(f), pane.id) },
      !f.dir && { label: t("menu.download"), run: () => download({ src: f.src, entries: [{ name: baseName(f.path), path: f.path, dir: false, size: 0, modified: "" }] }) },
      null,
      { label: t("favorites.nickname"), icon: PencilLine, run: () => nickname(f) },
      { label: t("menu.unstar"), icon: StarOff, run: () => setFavorite(f, false) },
    ], label(f));

  return (
    <PaneFrame pane={pane} filter={filter} setFilter={setFilter}>
      <div className="mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-line">
        {favorites.isError ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(favorites.error))} />
        ) : favorites.data && !items.length ? (
          <Message icon={Star} title={t(filter ? "pane.noMatch" : "favorites.empty")}>
            {!filter && <p className="mt-1 max-w-xs text-sm text-soft">{t("favorites.hint")}</p>}
          </Message>
        ) : (
          <ul className="px-1.5 pb-28 pt-1">
            {items.map((f) => {
              const Icon = f.dir ? Folder : FileText;
              return (
                <li
                  key={`${f.src}:${f.path}`}
                  className="flex items-center rounded-xl pr-1 hover:bg-raised/70"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    showMenu({ x: e.clientX, y: e.clientY }, f);
                  }}
                >
                  <button onClick={() => void open(f)} className="flex min-w-0 flex-1 items-center gap-3 py-2 pl-3 text-left">
                    <Icon className="size-5 shrink-0 text-accent" {...(f.dir && { fill: "currentColor", fillOpacity: 0.2 })} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{label(f)}</span>
                      <span className="block truncate text-xs text-soft" title={f.path}>{`${sourceName(f.src)} · ${f.path}`}</span>
                    </span>
                  </button>
                  <IconButton label={pair(t("menu.unstar"), label(f))} icon={Star} iconClass="fill-current" className="text-warn!" onClick={() => setFavorite(f, false)} />
                  <IconButton label={pair(t("pane.more"), label(f))} icon={EllipsisVertical} aria-haspopup="menu" onClick={(e) => showMenu(below(e), f)} />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </PaneFrame>
  );
}

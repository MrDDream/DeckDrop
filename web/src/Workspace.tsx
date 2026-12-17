import { Plus } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import type { Session } from "./api";
import { client, useFavorites, useRemotes } from "./client";
import { Divider } from "./Divider";
import { FavoritesPane } from "./FavoritesPane";
import { FilesPane } from "./FilesPane";
import { GamesPane } from "./GamesPane";
import { t } from "./i18n";
import { locLook, sourceMenu } from "./PaneFrame";
import { activate, MAX_PANES, openBeside, useLayout } from "./panes";
import { resumeScripts } from "./scripts";
import { listenKeys } from "./shortcuts";
import { useSharedSettings } from "./settings";
import { ShotsPane } from "./ShotsPane";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { TrashPane } from "./TrashPane";
import { below, openMenu } from "./ui";
import { UsagePane } from "./UsagePane";

export function Workspace({ session }: { session: Session }) {
  const { panes, active } = useLayout();
  const [menu, setMenu] = useState(false);
  useRemotes();
  useFavorites(); // les menus en ont besoin tout de suite

  useSharedSettings(session.storage === "plugin");

  // L'option du plugin a changé pendant que la page était ouverte.
  const storage = useRef(session.storage);
  useEffect(() => {
    if (storage.current === session.storage) return;
    storage.current = session.storage;
    for (const key of ["remotes", "favorites", "preferences"]) void client.invalidateQueries({ queryKey: [key] });
  }, [session.storage]);

  useEffect(() => void (session.scripts && resumeScripts()), [session.scripts]);

  useEffect(listenKeys, []);

  // Un fichier lâché à côté d'un panneau ne doit pas remplacer la page.
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    addEventListener("dragover", stop);
    addEventListener("drop", stop);
    return () => {
      removeEventListener("dragover", stop);
      removeEventListener("drop", stop);
    };
  }, []);

  const addPane = (e: { currentTarget: Element }) => openMenu(below(e), sourceMenu((loc) => openBeside(loc)), t("pane.add"));
  return (
    <div className="flex h-dvh flex-col md:gap-3 md:p-3">
      <TopBar session={session} onMenu={() => setMenu(true)} onAddPane={panes.length < MAX_PANES ? addPane : undefined} />
      <div role="tablist" className="flex gap-1.5 overflow-x-auto px-3 py-2 [scrollbar-width:none] md:hidden">
        {panes.map((p) => {
          const { name, icon: Icon } = locLook(p.loc);
          return (
            <button
              key={p.id}
              role="tab"
              aria-selected={p.id === active}
              onClick={() => activate(p.id)}
              className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm ${p.id === active ? "bg-fill font-semibold text-white" : "bg-raised"}`}
            >
              <Icon className="size-4" /> {name}
            </button>
          );
        })}
        {panes.length < MAX_PANES && (
          <button aria-label={t("pane.add")} onClick={addPane} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-raised">
            <Plus className="size-4" />
          </button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 md:gap-3">
        <Sidebar open={menu} close={() => setMenu(false)} />
        <main className="flex min-w-0 flex-1 overflow-hidden bg-panel max-md:rounded-t-card md:overflow-x-auto md:rounded-card">
          {panes.map((p, i) => (
            <Fragment key={p.id}>
              {i > 0 && <Divider index={i - 1} />}
              {p.loc.kind === "games" ? <GamesPane pane={p} /> : p.loc.kind === "screenshots" ? <ShotsPane pane={p} /> : p.loc.kind === "favorites" ? <FavoritesPane pane={p} /> : p.loc.kind === "trash" ? <TrashPane pane={p} /> : p.loc.kind === "usage" ? <UsagePane pane={p} /> : <FilesPane pane={p} />}
            </Fragment>
          ))}
        </main>
      </div>
    </div>
  );
}

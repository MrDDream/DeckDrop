import { useQuery } from "@tanstack/react-query";
import { Columns2, Download, EllipsisVertical, FolderOpen, Gamepad2, LayoutGrid, List, SearchX, Terminal, TriangleAlert } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { baseName, download, favoriteItem } from "./actions";
import { api, errorCode, type Game } from "./api";
import { errorText, formatSize, pair, t } from "./i18n";
import { link } from "./link";
import { PaneFrame } from "./PaneFrame";
import { DECK, navigate, openBeside, setLook, type Pane } from "./panes";
import { editLaunchOptions } from "./steam";
import { below, IconButton, Message, notify, openMenu } from "./ui";

let touch = false;
addEventListener("pointerdown", (e) => void (touch = e.pointerType === "touch"), true);

export function GamesPane({ pane }: { pane: Pane }) {
  const games = useQuery({ queryKey: ["games"], queryFn: () => api<Game[]>("games"), refetchInterval: (q) => q.state.data?.some((g) => g.measuring) && 1500 });
  const [filter, setFilter] = useState<string>();
  const [picked, setPicked] = useState<string>();
  const wanted = filter?.toLowerCase();
  const shown = (games.data ?? []).filter((g) => !wanted || g.name.toLowerCase().includes(wanted));

  const folderOf = (g: Game) => g.folders?.find((f) => f.id === "install") ?? g.folders?.[0];
  const open = (g: Game) => {
    const folder = folderOf(g);
    if (folder) navigate(pane.id, { kind: "files", src: DECK, path: folder.path });
    else notify(t("games.noFolder"), true);
  };
  const showMenu = (at: { x: number; y: number }, g: Game) => {
    const main = folderOf(g);
    setPicked(g.id);
    openMenu(at, [
      ...(g.folders ?? []).map((f) => ({ label: t(`games.${f.id}`), icon: FolderOpen, run: () => navigate(pane.id, { kind: "files", src: DECK, path: f.path }) })),
      null,
      { label: t("menu.options"), icon: Terminal, run: () => editLaunchOptions(g) },
      null,
      !!main && { label: t("menu.beside"), icon: Columns2, run: () => openBeside({ kind: "files", src: DECK, path: main.path }, pane.id) },
      !!main && { label: t("menu.downloadZip"), icon: Download, run: () => download({ src: DECK, entries: [{ name: baseName(main.path), path: main.path, dir: true, size: 0, modified: "" }] }) },
      !!main && favoriteItem({ src: DECK, path: main.path, dir: true, name: g.name }),
      !main && { label: t("games.noFolder"), disabled: true, run: () => {} },
    ], g.name);
  };
  const press = (g: Game) => ({
    onClick: () => (touch ? open(g) : setPicked(g.id)),
    onDoubleClick: () => !touch && open(g),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      open(g);
    },
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      showMenu({ x: e.clientX, y: e.clientY }, g);
    },
    "aria-label": g.name,
  });
  const more = (g: Game, look: string) => (
    <button
      aria-label={pair(t("pane.more"), g.name)}
      aria-haspopup="menu"
      onClick={(e) => showMenu(below(e), g)}
      className={`absolute flex size-8 items-center justify-center rounded-full opacity-0 transition focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 ${look}`}
    >
      <EllipsisVertical className="size-4" />
    </button>
  );
  const sizeOf = (g: Game) => (g.measuring ? "…" : g.steam || g.size > 0 ? formatSize(g.size) : "");
  return (
    <PaneFrame
      pane={pane}
      filter={filter}
      setFilter={setFilter}
      tools={shown.length > 0 && <IconButton label={t(pane.list ? "pane.grid" : "pane.list")} icon={pane.list ? LayoutGrid : List} onClick={() => setLook(pane.id, { list: !pane.list })} />}
    >
      <div className="mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-line">
        {games.isError ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(games.error))} />
        ) : games.data && !shown.length ? (
          <Message icon={filter ? SearchX : Gamepad2} title={t(filter ? "pane.noMatch" : "games.empty")}>
            {!filter && <p className="mt-1 text-sm text-soft">{t("games.emptyHint")}</p>}
          </Message>
        ) : pane.list ? (
          <ul className="px-1.5 pb-28 pt-1">
            {shown.map((g) => (
              <li key={g.id} className="group relative">
                <button {...press(g)} className={`flex w-full select-none items-center gap-3 rounded-xl py-1.5 pl-3 pr-11 text-left ${picked === g.id ? "bg-accent/15" : "hover:bg-raised/70"}`}>
                  <Picture game={g} small />
                  <span className="min-w-0 flex-1 truncate text-sm max-md:text-[15px]">{g.name}</span>
                  {!g.steam && <span className="shrink-0 text-xs text-soft">{t("games.nonSteam")}</span>}
                  <span className="w-16 shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-soft">{sizeOf(g)}</span>
                </button>
                {more(g, "right-1.5 top-1/2 -translate-y-1/2 text-soft hover:bg-line hover:text-fg")}
              </li>
            ))}
          </ul>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-4 p-4 pb-28">
            {shown.map((g) => (
              <li key={g.id} className="group relative">
                <button {...press(g)} className="block w-full select-none text-left">
                  <Picture game={g} picked={picked === g.id} />
                  <span className="mt-2 block truncate text-sm font-medium">{g.name}</span>
                  <span className="block truncate text-xs tabular-nums text-soft">{[sizeOf(g), !g.steam && t("games.nonSteam")].filter(Boolean).join(" · ")}</span>
                </button>
                {more(g, "right-2 top-2 bg-black/60 text-white")}
              </li>
            ))}
          </ul>
        )}
      </div>
    </PaneFrame>
  );
}

/** Jaquette, ou petite icône carrée. Sans image, les couleurs viennent du nom. */
function Picture({ game, picked, small }: { game: Game; picked?: boolean; small?: boolean }) {
  const [failed, setFailed] = useState<string[]>([]);
  const hue = [...game.name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  // Une jaquette recadrée vaut mieux qu'un carré vide.
  const shown = [small && game.icon && "icon", game.cover && "cover"].find((k) => k && !failed.includes(k)) || undefined;
  const look = small ? "size-8 shrink-0 rounded-lg" : `aspect-[2/3] rounded-2xl shadow-md ring-2 ring-offset-2 ring-offset-panel transition group-hover:-translate-y-0.5 ${picked ? "ring-accent" : "ring-transparent"}`;
  return (
    <span className={`flex items-center justify-center overflow-hidden ${look}`} style={shown === "icon" ? undefined : { background: `linear-gradient(160deg, hsl(${hue} 45% 38%), hsl(${(hue + 50) % 360} 50% 18%))` }}>
      {shown ? (
        <img key={shown} src={link(`games/${encodeURIComponent(game.id)}/${shown}`)} alt="" loading="lazy" draggable={false} onError={() => setFailed([...failed, shown])} className={`size-full ${shown === "icon" || (game.wide && !small) ? "object-contain" : "object-cover"}`} />
      ) : small ? (
        <Gamepad2 className="size-4 text-white" />
      ) : (
        <span className="line-clamp-4 p-3 text-center text-base font-bold text-white">{game.name}</span>
      )}
    </span>
  );
}

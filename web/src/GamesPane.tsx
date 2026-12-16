import { useQuery } from "@tanstack/react-query";
import { Columns2, Download, EllipsisVertical, FolderOpen, Gamepad2, SearchX, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { baseName, download, favoriteItem } from "./actions";
import { api, errorCode, type Game } from "./api";
import { errorText, formatSize, pair, t } from "./i18n";
import { PaneFrame } from "./PaneFrame";
import { DECK, navigate, openBeside, type Pane } from "./panes";
import { below, Message, notify, openMenu } from "./ui";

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
      !!main && { label: t("menu.beside"), icon: Columns2, run: () => openBeside({ kind: "files", src: DECK, path: main.path }, pane.id) },
      !!main && { label: t("menu.downloadZip"), icon: Download, run: () => download({ src: DECK, entries: [{ name: baseName(main.path), path: main.path, dir: true, size: 0, modified: "" }] }) },
      !!main && favoriteItem({ src: DECK, path: main.path, dir: true, name: g.name }),
      !main && { label: t("games.noFolder"), disabled: true, run: () => {} },
    ], g.name);
  };
  return (
    <PaneFrame pane={pane} filter={filter} setFilter={setFilter}>
      <div className="mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-line">
        {games.isError ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(games.error))} />
        ) : games.data && !shown.length ? (
          <Message icon={filter ? SearchX : Gamepad2} title={t(filter ? "pane.noMatch" : "games.empty")}>
            {!filter && <p className="mt-1 text-sm text-soft">{t("games.emptyHint")}</p>}
          </Message>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-4 p-4 pb-28">
            {shown.map((g) => (
              <li key={g.id} className="group relative">
                <button
                  onClick={() => (touch ? open(g) : setPicked(g.id))}
                  onDoubleClick={() => !touch && open(g)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    open(g);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    showMenu({ x: e.clientX, y: e.clientY }, g);
                  }}
                  aria-label={g.name}
                  className="block w-full select-none text-left"
                >
                  <Cover game={g} picked={picked === g.id} />
                  <span className="mt-2 block truncate text-sm font-medium">{g.name}</span>
                  <span className="block truncate text-xs tabular-nums text-soft">{g.steam ? formatSize(g.size) : [g.measuring ? "…" : g.size > 0 && formatSize(g.size), t("games.nonSteam")].filter(Boolean).join(" · ")}</span>
                </button>
                <button
                  aria-label={pair(t("pane.more"), g.name)}
                  aria-haspopup="menu"
                  onClick={(e) => showMenu(below(e), g)}
                  className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                >
                  <EllipsisVertical className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PaneFrame>
  );
}

function Cover({ game, picked }: { game: Game; picked: boolean }) {
  const [failed, setFailed] = useState(false);
  const hue = [...game.name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span
      className={`flex aspect-[2/3] items-center justify-center overflow-hidden rounded-2xl shadow-md ring-2 ring-offset-2 ring-offset-panel transition group-hover:-translate-y-0.5 ${picked ? "ring-accent" : "ring-transparent"}`}
      style={{ background: `linear-gradient(160deg, hsl(${hue} 45% 38%), hsl(${(hue + 50) % 360} 50% 18%))` }}
    >
      {game.cover && !failed ? (
        <img src={`/api/games/${encodeURIComponent(game.id)}/cover`} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} className={`size-full ${game.wide ? "object-contain" : "object-cover"}`} />
      ) : (
        <span className="line-clamp-4 p-3 text-center text-base font-bold text-white">{game.name}</span>
      )}
    </span>
  );
}

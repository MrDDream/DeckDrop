import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Camera, Check, Columns2, Download, Eye, FolderOpen, Gamepad2, ListFilter, SearchX, SquareCheck, TriangleAlert, X } from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import { download, preview } from "./actions";
import { api, errorCode, type Entry, type Shot } from "./api";
import { errorText, formatDate, formatDay, formatSize, formatTime, t } from "./i18n";
import { parentPath } from "./local";
import { PaneFrame } from "./PaneFrame";
import { DECK, navigate, openBeside, setLook, type Pane } from "./panes";
import { Thumb } from "./Thumb";
import { below, Button, IconButton, Message, openMenu } from "./ui";

const entryOf = (s: Shot): Entry => ({ name: s.name, path: s.path, dir: false, size: s.size, modified: s.taken });
/** Image à montrer : celle de Steam pour une vidéo, sinon la capture elle-même. */
const pictureOf = (s: Shot): Entry => (s.thumb ? { ...entryOf(s), name: "thumbnail.jpg", path: s.thumb } : entryOf(s));
const gameOf = (s: Shot) => s.game ?? t("games.unknown", { id: s.app });
const STEP = 300; // des milliers de vignettes ralentiraient la page

/** Captures d'écran et vidéos de tous les jeux Steam, réunies. Steam tient leur liste : ici, on ne supprime rien. */
export function ShotsPane({ pane }: { pane: Pane }) {
  const shots = useQuery({ queryKey: ["screenshots"], queryFn: () => api<Shot[]>("screenshots") });
  const [filter, setFilter] = useState<string>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [limit, setLimit] = useState(STEP);
  const byGame = !!pane.byGame;
  const wanted = filter?.toLowerCase();
  const both = !!shots.data?.some((s) => s.video) && shots.data.some((s) => !s.video);
  const media = both ? (pane.media ?? "all") : "all";
  const all = useMemo(() => (shots.data ?? []).filter((s) => (media === "all" || !!s.video === (media === "videos")) && (!wanted || `${gameOf(s)} ${s.name}`.toLowerCase().includes(wanted))), [shots.data, wanted, media]);
  const groups = useMemo(() => {
    const found = new Map<string, Shot[]>();
    for (const s of all) {
      const key = byGame ? s.app : new Date(s.taken).toDateString();
      const list = found.get(key);
      if (list) list.push(s);
      else found.set(key, [s]);
    }
    return [...found.entries()];
  }, [all, byGame]);
  const order = groups.flatMap(([, list]) => list);
  const chosen = order.filter((s) => selected.has(s.path)); // jamais une capture masquée

  const toggle = (paths: string[], on: boolean) => {
    const next = new Set(selected);
    for (const p of paths) on ? next.add(p) : next.delete(p);
    setSelected(next);
  };
  const look = (s: Shot) => preview(DECK, entryOf(s), order.map(entryOf));
  const showMenu = (e: MouseEvent, s: Shot) => {
    e.preventDefault();
    const list = selected.has(s.path) && chosen.length > 1 ? chosen : [s];
    const folder = { kind: "files" as const, src: DECK, path: parentPath(s.path) };
    openMenu({ x: e.clientX, y: e.clientY }, [
      list.length === 1 && { label: t("menu.preview"), icon: Eye, run: () => look(s) },
      { label: t(list.length === 1 ? "menu.download" : "menu.downloadZip"), icon: Download, run: () => download({ src: DECK, entries: list.map(entryOf) }) },
      { label: t("menu.select"), icon: SquareCheck, run: () => toggle([s.path], !selected.has(s.path)) },
      null,
      { label: t("search.reveal"), icon: FolderOpen, run: () => navigate(pane.id, folder) },
      { label: t("menu.beside"), icon: Columns2, run: () => openBeside(folder, pane.id) },
    ], list.length === 1 ? gameOf(s) : t("pane.selected", { n: list.length }));
  };

  let left = limit;
  return (
    <PaneFrame
      pane={pane}
      filter={filter}
      setFilter={setFilter}
      tools={<>
        {both && <IconButton label={t("shots.show")} icon={ListFilter} aria-haspopup="menu" className={media === "all" ? "" : "text-accent!"} onClick={(e) => openMenu(below(e), (["all", "images", "videos"] as const).map((id) => ({ label: t(`shots.${id}`), checked: media === id, run: () => setLook(pane.id, { media: id }) })), t("shots.show"))} />}
        {order.length > 0 && <IconButton label={t(byGame ? "shots.byDate" : "shots.byGame")} icon={byGame ? CalendarDays : Gamepad2} onClick={() => setLook(pane.id, { byGame: !byGame })} />}
      </>}
    >
      <div className="mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-line">
        {shots.isError && !shots.data ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(shots.error))} />
        ) : shots.data && !order.length ? (
          <Message icon={filter ? SearchX : Camera} title={t(filter ? "pane.noMatch" : "shots.empty")}>
            {!filter && <p className="mt-1 text-sm text-soft">{t("shots.emptyHint")}</p>}
          </Message>
        ) : (
          <div className="px-3 pb-28">
            {groups.map(([key, list]) => {
              if (left <= 0) return null;
              const shown = list.slice(0, left);
              left -= shown.length;
              const name = byGame ? gameOf(list[0]!) : formatDay(list[0]!.taken);
              const full = list.every((s) => selected.has(s.path));
              return (
                <section key={key} aria-label={name}>
                  <header className="sticky top-0 z-[1] flex items-center gap-2 bg-panel py-2 pl-1">
                    <h3 className="min-w-0 truncate text-sm font-semibold first-letter:uppercase">{name}</h3>
                    <span className="flex-1 text-xs tabular-nums text-soft">{list.length}</span>
                    <button aria-pressed={full} onClick={() => toggle(list.map((s) => s.path), !full)} className="shrink-0 rounded-full px-3 py-1 text-xs font-medium text-soft hover:bg-raised hover:text-fg">
                      {t(full ? "pane.clear" : "shots.pickAll")}
                    </button>
                  </header>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(calc(9.5rem*var(--tile)),1fr))] gap-3 small:gap-2 px-1 pt-1">
                    {shown.map((s) => {
                      const on = selected.has(s.path);
                      const label = `${gameOf(s)}, ${formatTime(s.taken)}`;
                      return (
                        <li key={s.path} className="group relative" onContextMenu={(e) => showMenu(e, s)}>
                          <button onClick={() => (selected.size ? toggle([s.path], !on) : look(s))} aria-label={s.video ? t("shots.clip", { name: label }) : label} className={`block w-full overflow-hidden rounded-2xl text-left ring-2 ring-offset-2 ring-offset-panel ${on ? "ring-accent" : "ring-transparent"}`}>
                            <Thumb src={DECK} entry={pictureOf(s)} big seconds={s.video ? s.seconds : undefined} />
                          </button>
                          <p className="mt-1.5 truncate px-1 text-xs tabular-nums text-soft">{byGame ? formatDate(s.taken) : label}</p>
                          <button
                            role="checkbox"
                            aria-checked={on}
                            aria-label={t("shots.pick", { name: label })}
                            onClick={() => toggle([s.path], !on)}
                            className={`absolute left-2 top-2 flex size-7 items-center justify-center rounded-full border border-white/60 text-white transition ${on ? "bg-fill" : "bg-black/50 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"}`}
                          >
                            {on && <Check className="size-4" />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
            {order.length > limit && <Button className="mx-auto mt-5 block" onClick={() => setLimit(limit + STEP)}>{t("shots.more", { n: order.length - limit })}</Button>}
          </div>
        )}
      </div>
      {chosen.length > 0 ? (
        <div className="flex items-center gap-1 border-t border-line bg-panel px-3 py-1.5 text-sm">
          <span className="min-w-0 flex-1 truncate tabular-nums">
            {t("pane.selected", { n: chosen.length })}
            <span className="text-soft"> · {formatSize(chosen.reduce((n, s) => n + s.size, 0))}</span>
          </span>
          <Button tone="accent" className="flex items-center gap-2 py-1.5!" onClick={() => download({ src: DECK, entries: chosen.map(entryOf) })}>
            <Download className="size-4" /> {t("menu.download")}
          </Button>
          <IconButton label={t("pane.clear")} icon={X} onClick={() => setSelected(new Set())} />
        </div>
      ) : (
        order.length > 0 && <p className="border-t border-line px-5 py-1.5 text-xs tabular-nums text-soft">{t("shots.count", { n: order.length, size: formatSize(order.reduce((n, s) => n + s.size, 0)) })}</p>
      )}
    </PaneFrame>
  );
}

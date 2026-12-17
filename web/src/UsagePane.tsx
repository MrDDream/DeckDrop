import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Columns2, File, Folder, FolderOpen, Gamepad2, HardDrive, LoaderCircle, RefreshCw, SearchX, Trash2, TriangleAlert, EllipsisVertical } from "lucide-react";
import { useState } from "react";
import { baseName, remove } from "./actions";
import { api, errorCode, type SystemInfo, type Usage, type UsageItem } from "./api";
import { client, usePlaces } from "./client";
import { errorText, formatCount, formatDate, formatSize, formatTime, pair, t } from "./i18n";
import { parentPath } from "./local";
import { PaneFrame } from "./PaneFrame";
import { DECK, navigate, openBeside, type Pane } from "./panes";
import { Twins } from "./Twins";
import { below, IconButton, Message, notifyError, openMenu } from "./ui";

type Tab = "folders" | "biggest" | "twins" | "leftovers";
const fetchUsage = (path: string, again = false) => api<Usage>(`usage?${new URLSearchParams({ path, ...(again && { again: "1" }) })}`);

/** Ce qui prend de la place, dossier par dossier. Les tailles sont celles du disque. */
export function UsagePane({ pane }: { pane: Pane }) {
  const home = usePlaces().data?.find((p) => p.id === "home")?.path;
  const path = (pane.loc.kind === "usage" && pane.loc.path) || home;
  const key = ["usage", path];
  const usage = useQuery({
    queryKey: key,
    queryFn: () => fetchUsage(path!),
    enabled: !!path,
    refetchInterval: (q) => q.state.data?.computing && 1000,
  });
  const volumes = useQuery({ queryKey: ["system"], queryFn: () => api<SystemInfo>("system") }).data?.volumes ?? [];
  const [filter, setFilter] = useState<string>();
  const [wanted, setTab] = useState<Tab>("folders");
  const data = usage.data;
  const root = !!data && data.path === data.root;
  const tab = wanted === "leftovers" && (!root || !data.leftovers.length) ? "folders" : wanted;
  const all: (UsageItem & { label?: string; kind?: "prefix" | "shaders" })[] = !data
    ? []
    : tab === "folders"
      ? data.entries
      : tab === "biggest"
        ? data.biggest
        : data.leftovers.map((l) => ({ ...l, label: t("usage.app", { id: l.app }) }));
  const items = all.filter((i) => !filter || `${i.label ?? ""} ${i.name}`.toLowerCase().includes(filter.toLowerCase()));
  const largest = items[0]?.size || 1;

  const go = (to: string) => navigate(pane.id, { kind: "usage", path: to });
  const show = (i: UsageItem) => ({ kind: "files" as const, src: DECK, path: i.dir ? i.path : parentPath(i.path) });
  const showMenu = (at: { x: number; y: number }, i: UsageItem) => {
    const target = { src: DECK, entries: [{ name: i.name, path: i.path, dir: i.dir, size: i.size, modified: i.modified ?? "" }] };
    openMenu(at, [
      { label: t("usage.open"), icon: FolderOpen, run: () => navigate(pane.id, show(i)) },
      { label: t("menu.beside"), icon: Columns2, run: () => openBeside(show(i), pane.id) },
      null,
      { label: t("menu.trash"), icon: Trash2, danger: true, run: () => remove(target) },
      { label: t("menu.delete"), icon: Trash2, danger: true, run: () => remove(target, true) },
    ], i.name);
  };
  const again = () => void fetchUsage(path!, true).then((next) => client.setQueryData(key, next), notifyError);

  const tabs: [Tab, string][] = [["folders", t("usage.folders")], ["biggest", t("usage.biggest")], ["twins", t("twins.tab")]];
  if (root && data.leftovers.length) tabs.push(["leftovers", t("usage.leftovers")]);
  const walked = data ? data.path.slice(data.root.length).split("/").filter(Boolean) : [];
  return (
    <PaneFrame
      pane={pane}
      filter={filter}
      setFilter={setFilter}
      tools={<IconButton label={t("usage.again")} icon={RefreshCw} iconClass={data?.computing ? "animate-spin" : ""} disabled={!data || data.computing} onClick={again} />}
      subheader={
        data && (
          <div className="border-b border-line px-3 pb-2 pt-1">
            <nav aria-label={t("path.label")} className="flex items-center overflow-x-auto whitespace-nowrap text-sm [scrollbar-width:none]">
              {(volumes.length ? volumes : [{ path: data.root, name: undefined, internal: true }]).map((v) => {
                const here = v.path === data.root;
                return (
                  <button key={v.path} aria-current={here && root ? "location" : undefined} onClick={() => go(v.path)} className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ${here ? "font-medium" : "text-soft hover:text-fg"}`}>
                    <HardDrive className="size-3.5" /> {v.name ?? t("storage.internal")}
                  </button>
                );
              })}
            </nav>
            {walked.length > 0 && (
              <div className="flex items-center overflow-x-auto whitespace-nowrap text-sm [scrollbar-width:none]">
                {walked.map((part, i) => (
                  <span key={i} className="flex items-center">
                    <ChevronRight className="size-3.5 shrink-0 text-soft/60" />
                    <button onClick={() => go(`${data.root}/${walked.slice(0, i + 1).join("/")}`)} className={`rounded-full px-2 py-1 ${i === walked.length - 1 ? "font-medium" : "text-soft hover:text-fg"}`}>{part}</button>
                  </span>
                ))}
              </div>
            )}
            <p className="px-2.5 pt-1 text-xs tabular-nums text-soft" role="status">
              {[formatSize(data.size), t("history.files", { n: formatCount(data.files) }), data.computing ? t("usage.computing") : data.at && t("usage.measured", { time: formatTime(data.at) })].filter(Boolean).join(" · ")}
            </p>
            <div role="tablist" className="mt-2 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
              {tabs.map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm ${tab === id ? "bg-fill font-semibold text-white" : "bg-raised text-soft hover:text-fg"}`}>{label}</button>
              ))}
            </div>
          </div>
        )
      }
    >
      <div className={`flex min-h-0 flex-1 flex-col ${tab === "twins" ? "" : "overflow-y-auto"}`}>
        {data && tab === "twins" ? (
          <Twins key={data.path} pane={pane} path={data.path} root={data.root} filter={filter} />
        ) : usage.isError && !data ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(usage.error))} />
        ) : !data ? (
          <LoaderCircle className="m-auto size-8 animate-spin text-accent" />
        ) : !items.length ? (
          <Message icon={filter ? SearchX : FolderOpen} title={t(filter ? "pane.noMatch" : tab === "biggest" ? "usage.noBiggest" : "pane.empty")} />
        ) : (
          <>
            {tab === "leftovers" && <p className="mx-3 mt-3 rounded-2xl bg-raised/60 px-4 py-3 text-sm text-soft">{t("usage.leftoversHelp")} {t("usage.trashHint")}.</p>}
            <ul className="px-1.5 pb-28 pt-1">
              {items.map((i) => {
                const Icon = i.kind ? Gamepad2 : i.dir ? Folder : File;
                const enter = () => (i.dir && tab === "folders" ? go(i.path) : navigate(pane.id, show(i)));
                const note = i.kind ? t(i.kind === "prefix" ? "games.prefix" : "games.shaders") : tab === "biggest" ? parentPath(i.path).slice(data.root.length + 1) || baseName(data.root) : "";
                return (
                  <li
                    key={i.path}
                    className="group relative"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      showMenu({ x: e.clientX, y: e.clientY }, i);
                    }}
                  >
                    <button onClick={enter} title={i.path} className="flex w-full items-center gap-3 rounded-xl py-1.5 pl-3 pr-12 text-left hover:bg-raised/70">
                      <Icon className={`size-5 shrink-0 ${i.dir ? "text-accent" : "text-soft"}`} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-3 text-sm">
                          <span className="min-w-0 flex-1 truncate">{i.label ?? i.name}</span>
                          <span className="shrink-0 text-xs tabular-nums text-soft">{formatSize(i.size)}</span>
                        </span>
                        {note && <span className="block truncate text-xs text-soft">{[note, i.kind && i.modified && formatDate(i.modified)].filter(Boolean).join(" · ")}</span>}
                        <span className="mt-1 block h-1 overflow-hidden rounded-full bg-raised">
                          <span className="block h-full rounded-full bg-accent" style={{ width: `${(i.size / largest) * 100}%` }} />
                        </span>
                      </span>
                    </button>
                    <IconButton label={pair(t("pane.more"), i.label ?? i.name)} icon={EllipsisVertical} aria-haspopup="menu" onClick={(e) => showMenu(below(e), i)} className="absolute right-1.5 top-1/2 -translate-y-1/2" />
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </PaneFrame>
  );
}

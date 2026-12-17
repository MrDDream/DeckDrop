import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, CircleSlash, Copy, FileArchive, FolderOpen, History, LoaderCircle, PackageOpen, Scissors, Search, SearchX, Trash2, Upload, type LucideIcon, FolderSync } from "lucide-react";
import { useState } from "react";
import { baseName, locOf, sourceName } from "./actions";
import { api, type HistoryEntry } from "./api";
import { client } from "./client";
import { deckText, formatDay, formatDuration, formatRate, formatSize, formatTime, pair, t } from "./i18n";
import { openFromMenu } from "./panes";
import { Confirm, Dialog, IconButton, Message, notifyError, openDialog } from "./ui";

type Kind = HistoryEntry["kind"];
const icons: Record<Kind, LucideIcon> = { upload: Upload, sync: FolderSync, copy: Copy, move: Scissors, extract: PackageOpen, compress: FileArchive, trash: Trash2, delete: Trash2 };
const order = Object.keys(icons) as Kind[];

const haystack = (e: HistoryEntry) => [e.name, e.dir, sourceName(e.src), e.dst && sourceName(e.dst), t(`history.${e.kind}`), ...(e.errors ?? []).map(deckText)].join(" ").toLowerCase();

export function HistoryDialog({ close }: { close: () => void }) {
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState<Kind | "problem">();
  const list = useQuery({ queryKey: ["history"], queryFn: () => api<HistoryEntry[]>("history"), refetchInterval: 5000 }).data;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const problem = (e: HistoryEntry) => e.state === "failed" || e.state === "partial";
  const shown = (list ?? []).filter((e) => (!only || (only === "problem" ? problem(e) : e.kind === only)) && words.every((w) => haystack(e).includes(w)));
  const days = groupByDay(shown);
  const bytes = shown.reduce((n, e) => n + e.bytes, 0);

  const clear = () =>
    openDialog((done) => (
      <Confirm
        title={t("history.clearTitle")}
        text={t("history.clearText")}
        action={t("history.clear")}
        close={done}
        run={() => void api("history", { method: "DELETE" }).then(() => client.setQueryData(["history"], []), notifyError)}
      />
    ));
  const chip = (id: typeof only, label: string, count: number) => (
    <button
      key={id ?? "all"}
      aria-pressed={only === id}
      onClick={() => setOnly(id)}
      className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm transition ${only === id ? "bg-fill font-semibold text-white" : "bg-raised text-soft hover:text-fg"}`}
    >
      {label} <span className="text-xs tabular-nums opacity-70">{count}</span>
    </button>
  );
  return (
    <Dialog
      title={t("history.title")}
      subtitle={list && t("history.summary", { n: shown.length, size: formatSize(bytes) })}
      icon={History}
      size="xl"
      tall
      close={close}
      tools={!!list?.length && <IconButton label={t("history.clear")} icon={Trash2} onClick={clear} />}
    >
      {!list ? (
        <LoaderCircle className="m-auto size-8 animate-spin text-accent" />
      ) : !list.length ? (
        <Message icon={History} title={t("history.empty")} />
      ) : (
        <>
          <label className="relative block">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-soft" />
            <input
              type="search"
              autoFocus={matchMedia("(pointer: fine)").matches}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={t("history.search")}
              placeholder={t("history.search")}
              className="w-full rounded-full border border-line bg-ink py-2.5 pl-11 pr-4 text-base placeholder:text-soft/70 sm:text-sm"
            />
          </label>
          <div className="-mx-4 sm:-mx-6 mt-3 flex gap-2 overflow-x-auto px-4 sm:px-6 pb-1 [scrollbar-width:none]">
            {chip(undefined, t("history.all"), list.length)}
            {order.filter((k) => list.some((e) => e.kind === k)).map((k) => chip(k, t(`history.${k}`), list.filter((e) => e.kind === k).length))}
            {list.some(problem) && chip("problem", t("history.problems"), list.filter(problem).length)}
          </div>
          <div className="-mx-4 sm:-mx-6 mt-3 min-h-0 flex-1 overflow-y-auto px-4 sm:px-6">
            {!shown.length && <Message icon={SearchX} title={t("pane.noMatch")} />}
            {[...days].map(([day, entries]) => (
              <section key={day} className="mb-4">
                <h3 className="sticky top-0 z-[1] bg-panel py-2 text-xs font-semibold uppercase tracking-wide text-soft">{day}</h3>
                <ul className="space-y-2">{entries.map((e, i) => <Line key={`${e.ended}${e.name}${i}`} entry={e} close={close} />)}</ul>
              </section>
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}

function groupByDay(list: HistoryEntry[]) {
  const days = new Map<string, HistoryEntry[]>();
  for (const e of list) days.set(formatDay(e.ended), [...(days.get(formatDay(e.ended)) ?? []), e]);
  return days;
}

function Line({ entry: e, close }: { entry: HistoryEntry; close: () => void }) {
  const Icon = icons[e.kind];
  const color = { done: "text-accent", partial: "text-warn", failed: "text-danger", cancelled: "text-soft" }[e.state];
  const place = (src: string, dir?: string) => (dir && dir !== "/" ? `${sourceName(src)} · ${baseName(dir)}` : sourceName(src));
  const measured = e.bytes > 0 && e.millis > 0;
  const figures: [string, string | false][] = [
    [t("history.size"), e.bytes > 0 && formatSize(e.bytes)],
    [t("history.time"), measured && formatDuration(e.millis / 1000)],
    [t("history.speed"), measured && formatRate((e.bytes / e.millis) * 1000)],
  ];
  return (
    <li data-state={e.state} className="rounded-[18px] bg-raised/50 p-3 [contain-intrinsic-size:auto_72px] [content-visibility:auto]">
      <div className="flex items-center gap-3">
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-full bg-fg/10 ${color}`}>
          <Icon className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" title={e.name}>
            {pair(t(`history.${e.kind}`), e.name)}
            {e.count > 1 && <span className="font-normal text-soft"> {t("dialog.more", { n: e.count - 1 })}</span>}
          </p>
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-soft" title={e.dir}>
            <span className="shrink-0 tabular-nums">{formatTime(e.ended)}</span> ·
            {e.kind !== "extract" && <span className="shrink-0">{sourceName(e.src)}</span>}
            {e.dst && e.kind !== "extract" && <ArrowRight className="size-3 shrink-0" />}
            {e.dst && <span className="truncate">{place(e.dst, e.dir)}</span>}
            {e.files > 1 && <span className="shrink-0">· {t("history.files", { n: e.files })}</span>}
          </p>
          {measured && <p className="text-xs tabular-nums text-soft sm:hidden">{figures.map(([, v]) => v).join(" · ")}</p>}
        </div>
        {figures.map(([label, value]) => (
          <span key={label} className="w-20 shrink-0 text-right max-sm:hidden">
            {value && (
              <>
                <span className="block text-[11px] text-soft">{label}</span>
                <span className="block text-sm font-medium tabular-nums">{value}</span>
              </>
            )}
          </span>
        ))}
        <span className="w-9 shrink-0">
          {e.dst && e.dir && (
            <IconButton
              label={pair(t("history.open"), e.name)}
              icon={FolderOpen}
              onClick={() => {
                close();
                openFromMenu(locOf({ src: e.dst!, path: e.dir! }));
              }}
            />
          )}
        </span>
      </div>
      {e.state !== "done" && (
        <div className={`mt-2 flex gap-2 pl-[3.25rem] text-xs ${color}`}>
          {e.state === "cancelled" ? <CircleSlash className="size-4 shrink-0" /> : <CircleAlert className="size-4 shrink-0" />}
          <div className="min-w-0 break-words">
            <p className="font-medium">{t(`activity.${e.state}`)}</p>
            {e.errors?.map((x, i) => <p key={i}>{deckText(x)}</p>)}
          </div>
        </div>
      )}
    </li>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Check, File, Folder, RotateCcw, SquareCheck, Timer, Trash2, TriangleAlert, X } from "lucide-react";
import { useState, type MouseEvent } from "react";
import { ConflictDialog, remove } from "./actions";
import { api, ApiError, errorCode, post, type TrashItem } from "./api";
import { client, refreshAll } from "./client";
import { dragged, useDropZone } from "./drag";
import { errorText, formatDate, formatSize, pair, t } from "./i18n";
import { DropHint, PaneFrame } from "./PaneFrame";
import { DECK, type Pane } from "./panes";
import { below, Button, Confirm, IconButton, Message, notifyError, openDialog, openMenu } from "./ui";

const delays = [0, 7, 30, 90]; // les mêmes que côté Deck

async function restore(ids: string[], conflict = "") {
  try {
    await post("trash/restore", { ids, conflict });
  } catch (e) {
    if (e instanceof ApiError && e.code === "conflict") {
      const names = e.body.names as string[];
      openDialog((close) => (
        <ConflictDialog names={names} close={close} replace={false} text={t("trash.conflictText")} skip={t("trash.leave")} choose={(c) => void restore(ids, c)} />
      ));
    } else notifyError(e);
  }
  refreshAll();
}

const purge = (targets: TrashItem[]) =>
  openDialog((close) => (
    <Confirm
      title={t("dialog.deleteTitle")}
      text={t("dialog.deleteText", { what: targets.length === 1 ? targets[0]!.name : t("pane.count", { n: targets.length }) })}
      action={t("menu.delete")}
      close={close}
      run={() => void post("trash/purge", { ids: targets.map((i) => i.id) }).catch(notifyError).finally(refreshAll)}
    />
  ));

export function TrashPane({ pane }: { pane: Pane }) {
  const trash = useQuery({ queryKey: ["trash"], queryFn: () => api<TrashItem[]>("trash"), refetchInterval: (q) => q.state.data?.some((i) => i.measuring) && 1000 });
  const auto = useQuery({ queryKey: ["trash", "auto"], queryFn: () => api<{ days: number }>("trash/auto") }).data?.days ?? 0;
  const [filter, setFilter] = useState<string>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const all = trash.data ?? [];
  const items = all.filter((i) => !filter || i.name.toLowerCase().includes(filter.toLowerCase()));
  const chosen = items.filter((i) => selected.has(i.id)); // jamais un élément masqué ou disparu
  const total = (list: TrashItem[]) => formatSize(list.reduce((n, i) => n + i.size, 0)) + (list.some((i) => i.measuring) ? "…" : "");
  const drop = useDropZone({
    accepts: (from) => from === "pane" && dragged.get()?.src === DECK,
    onDrop: () => {
      const from = dragged.get();
      dragged.set(null);
      if (from) remove(from, false);
    },
  });

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  };
  const setDelay = (days: number) => {
    const save = () =>
      void api("trash/auto", { method: "PUT", json: { days } }).then(() => {
        client.setQueryData(["trash", "auto"], { days });
        refreshAll();
      }, notifyError);
    if (!days || (auto > 0 && days >= auto)) return save();
    const now = all.filter((i) => Date.parse(i.deleted) > 0 && Date.now() - Date.parse(i.deleted) >= days * 86400e3).length;
    openDialog((close) => <Confirm title={t("trash.autoTitle", { n: days })} text={t("trash.autoText", { n: days, now })} action={t("trash.autoRun")} close={close} run={save} />);
  };
  const chooseDelay = (e: MouseEvent) =>
    openMenu(
      below(e),
      delays.map((days) => ({ label: days ? t("trash.after", { n: days }) : t("trash.never"), icon: days === auto ? Check : undefined, run: () => setDelay(days) })),
      t("trash.auto"),
    );
  return (
    <PaneFrame
      pane={pane}
      filter={filter}
      setFilter={setFilter}
      tools={
        <>
          <IconButton label={auto ? pair(t("trash.auto"), t("trash.after", { n: auto })) : t("trash.auto")} icon={Timer} aria-haspopup="menu" onClick={chooseDelay} className={auto ? "text-accent!" : ""} />
          {all.length > 0 && !filter && <Button className="mx-1 py-1.5!" aria-label={t("trash.purgeAll")} onClick={() => purge(all)}>{t("trash.purgeShort")}</Button>}
        </>
      }
    >
      <div {...drop.handlers} className={`mt-1 flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-line ${drop.over ? "bg-accent/10" : ""}`}>
        {trash.isError ? (
          <Message icon={TriangleAlert} title={errorText(errorCode(trash.error))} />
        ) : trash.data && !items.length ? (
          <Message icon={Trash2} title={t(filter ? "pane.noMatch" : "trash.empty")} />
        ) : (
          <ul className="px-1.5 pb-28 pt-1">
            {items.map((i) => {
              const Icon = i.dir ? Folder : File;
              const on = selected.has(i.id);
              return (
                <li key={i.id} className={`flex items-center gap-3 rounded-xl py-2 pl-3 pr-1 ${on ? "bg-accent/15" : "hover:bg-raised/70"}`}>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                    <input type="checkbox" aria-label={t("trash.select", { name: i.name })} checked={on} onChange={() => toggle(i.id)} className="size-4 shrink-0 accent-fill" />
                    <Icon className="size-5 shrink-0 text-soft" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{i.name}</span>
                      <span className="block truncate text-xs text-soft" title={i.from}>
                        {[formatDate(i.deleted), i.measuring ? "…" : formatSize(i.size), t("trash.from", { path: i.from })].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </label>
                  <IconButton label={pair(t("menu.restore"), i.name)} icon={RotateCcw} onClick={() => void restore([i.id])} />
                  <IconButton label={pair(t("menu.delete"), i.name)} icon={Trash2} onClick={() => purge([i])} />
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {chosen.length > 0 ? (
        <div className="flex items-center gap-1 border-t border-line bg-panel px-3 py-1.5 text-sm">
          <span className="min-w-0 flex-1 truncate tabular-nums">
            {t("pane.selected", { n: chosen.length })}
            <span className="text-soft"> · {total(chosen)}</span>
          </span>
          {chosen.length < items.length && <IconButton label={t("menu.selectAll")} icon={SquareCheck} onClick={() => setSelected(new Set(items.map((i) => i.id)))} />}
          <IconButton label={t("menu.restore")} icon={RotateCcw} onClick={() => void restore(chosen.map((i) => i.id))} />
          <IconButton label={t("menu.delete")} icon={Trash2} onClick={() => purge(chosen)} />
          <IconButton label={t("pane.clear")} icon={X} onClick={() => setSelected(new Set())} />
        </div>
      ) : (
        items.length > 0 && <p className="border-t border-line px-5 py-1.5 text-xs tabular-nums text-soft">{[t("pane.count", { n: items.length }), total(items), auto > 0 && t("trash.autoOn", { n: auto })].filter(Boolean).join(" · ")}</p>
      )}
      {drop.over && <DropHint icon={Trash2} text={t("pane.dropTrash")} />}
    </PaneFrame>
  );
}

import { useQuery } from "@tanstack/react-query";
import { File, Folder, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { post, api, errorCode, type TrashItem } from "./api";
import { refreshAll } from "./client";
import { dragged, useDropZone } from "./drag";
import { errorText, formatDate, formatSize, pair, t } from "./i18n";
import { remove } from "./actions";
import { DropHint, PaneFrame } from "./PaneFrame";
import { DECK, type Pane } from "./panes";
import { Button, Confirm, IconButton, Message, notifyError, openDialog } from "./ui";

export function TrashPane({ pane }: { pane: Pane }) {
  const trash = useQuery({ queryKey: ["trash"], queryFn: () => api<TrashItem[]>("trash") });
  const [filter, setFilter] = useState<string>();
  const items = (trash.data ?? []).filter((i) => !filter || i.name.toLowerCase().includes(filter.toLowerCase()));
  const drop = useDropZone({
    accepts: (from) => from === "pane" && dragged.get()?.src === DECK,
    onDrop: () => {
      const from = dragged.get();
      dragged.set(null);
      if (from) remove(from, false);
    },
  });
  const act = (action: "restore" | "purge", ids: string[]) => post(`trash/${action}`, { ids }).catch(notifyError).finally(refreshAll);
  const purge = (targets: TrashItem[]) =>
    openDialog((close) => (
      <Confirm
        title={t("dialog.deleteTitle")}
        text={t("dialog.deleteText", { what: targets.length === 1 ? targets[0]!.name : t("pane.count", { n: targets.length }) })}
        action={t("menu.delete")}
        close={close}
        run={() => void act("purge", targets.map((i) => i.id))}
      />
    ));
  return (
    <PaneFrame
      pane={pane}
      filter={filter}
      setFilter={setFilter}
      tools={!!trash.data?.length && !filter && <Button className="mx-1 py-1.5!" onClick={() => purge(trash.data)}>{t("trash.purgeAll")}</Button>}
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
              return (
                <li key={i.id} className="flex items-center gap-3 rounded-xl py-2 pl-3 pr-1 hover:bg-raised/70">
                  <Icon className="size-5 shrink-0 text-soft" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{i.name}</p>
                    <p className="truncate text-xs text-soft" title={i.from}>
                      {[formatDate(i.deleted), !i.dir && formatSize(i.size), t("trash.from", { path: i.from })].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <IconButton label={pair(t("menu.restore"), i.name)} icon={RotateCcw} onClick={() => void act("restore", [i.id])} />
                  <IconButton label={pair(t("menu.delete"), i.name)} icon={Trash2} onClick={() => purge([i])} />
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {drop.over && <DropHint icon={Trash2} text={t("pane.dropTrash")} />}
    </PaneFrame>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Copy, FolderOpen, LoaderCircle, SearchX, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { baseName, remove } from "./actions";
import { api, errorCode, post, type Duplicates } from "./api";
import { client } from "./client";
import { errorText, formatCount, formatDate, formatSize, pair, t } from "./i18n";
import { parentPath } from "./local";
import { DECK, navigate, type Pane } from "./panes";
import { Button, IconButton, Message, notifyError } from "./ui";

type Twin = Duplicates["groups"][number]["files"][number];

/** Fichiers identiques. Lire tous les fichiers est long : la recherche ne part qu'à la demande. */
export function Twins({ pane, path, root, filter }: { pane: Pane; path: string; root: string; filter?: string }) {
  const key = ["duplicates", path];
  const route = `duplicates?${new URLSearchParams({ path })}`;
  const found = useQuery({ queryKey: key, queryFn: () => api<Duplicates>(route), refetchInterval: (q) => q.state.data?.computing && 1000 });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const data = found.data;
  const start = () => void post<Duplicates>(route).then((now) => (setSelected(new Set()), client.setQueryData(key, now)), notifyError);

  if (!data) return found.isError ? <Message icon={TriangleAlert} title={errorText(errorCode(found.error))} /> : <LoaderCircle className="m-auto size-8 animate-spin text-accent" />;
  if (data.computing) {
    return (
      <div role="status" className="m-auto w-full max-w-xs p-6 text-center text-sm text-soft">
        <LoaderCircle className="mx-auto mb-3 size-8 animate-spin text-accent" />
        {data.to_read ? t("twins.reading", { done: formatSize(data.read), total: formatSize(data.to_read) }) : t("twins.listing", { n: formatCount(data.seen) })}
        {data.to_read > 0 && (
          <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-raised">
            <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.min(100, (data.read / data.to_read) * 100)}%` }} />
          </span>
        )}
      </div>
    );
  }
  if (!data.known || !data.groups.length) {
    return (
      <Message icon={data.known ? SearchX : Copy} title={t(data.known ? "twins.none" : "twins.tab")}>
        <p className="mt-2 max-w-md text-sm text-soft">{t("twins.help")}</p>
        <Button tone="accent" className="mt-5" onClick={start}>{t(data.known ? "twins.again" : "twins.start")}</Button>
      </Message>
    );
  }

  const words = filter?.toLowerCase();
  const groups = data.groups.filter((g) => !words || g.files.some((f) => f.path.toLowerCase().includes(words)));
  // Même si la liste vient de changer, un exemplaire de chaque groupe est épargné.
  const chosen = groups.flatMap((g) => {
    const on = g.files.filter((f) => selected.has(f.path));
    return on.length < g.files.length ? on.map((f) => ({ ...f, size: g.size })) : [];
  });
  const toggle = (f: Twin) => {
    const next = new Set(selected);
    if (!next.delete(f.path)) next.add(f.path);
    setSelected(next);
  };
  const keepOldest = () =>
    setSelected(new Set(groups.flatMap((g) => {
      const oldest = g.files.reduce((a, b) => (Date.parse(b.modified) < Date.parse(a.modified) ? b : a));
      return g.files.filter((f) => f !== oldest).map((f) => f.path);
    })));
  const erase = () => remove({ src: DECK, entries: chosen.map((f) => ({ name: baseName(f.path), path: f.path, dir: false, size: f.size, modified: f.modified })) });
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
        <div className="flex flex-wrap items-center gap-2 py-3">
          <p className="w-full text-sm">
            <span className="font-semibold">{t("twins.wasted", { size: formatSize(data.wasted) })}</span>
            <span className="block text-xs text-soft">{t("twins.keepOne")}</span>
          </p>
          <Button className="py-1.5!" onClick={start}>{t("twins.again")}</Button>
          <Button className="py-1.5!" onClick={keepOldest}>{t("twins.oldest")}</Button>
        </div>
        {!groups.length && <p className="py-8 text-center text-sm text-soft">{t("pane.noMatch")}</p>}
        {groups.map((g) => {
          const free = g.files.filter((f) => !selected.has(f.path)).length;
          return (
            <section key={g.files[0]!.path} className="mb-3 rounded-2xl bg-raised/50 p-2">
              <h3 className="px-2 pb-1 text-xs tabular-nums text-soft">{t("twins.copies", { n: g.files.length, size: formatSize(g.size) })}</h3>
              <ul>
                {g.files.map((f) => {
                  const on = selected.has(f.path);
                  return (
                    <li key={f.path} className="flex items-center rounded-xl hover:bg-raised">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-2 py-1.5 text-sm">
                        <input type="checkbox" aria-label={pair(t("menu.select"), f.path)} checked={on} disabled={!on && free <= 1} onChange={() => toggle(f)} className="size-4 shrink-0 accent-fill disabled:opacity-40" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{baseName(f.path)}</span>
                          <span className="block truncate text-xs text-soft" title={f.path}>{[parentPath(f.path).slice(root.length + 1) || baseName(root), formatDate(f.modified)].filter(Boolean).join(" · ")}</span>
                        </span>
                      </label>
                      <IconButton label={pair(t("usage.open"), f.path)} icon={FolderOpen} onClick={() => navigate(pane.id, { kind: "files", src: DECK, path: parentPath(f.path) })} />
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {data.more && <p className="text-center text-xs text-soft">{t("twins.more", { n: data.groups.length })}</p>}
      </div>
      {chosen.length > 0 && (
        <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate tabular-nums text-soft">{formatSize(chosen.reduce((n, f) => n + f.size, 0))}</span>
          <Button tone="accent" className="flex items-center gap-2 py-1.5!" onClick={erase}>
            <Trash2 className="size-4" /> {t("twins.trash", { n: chosen.length })}
          </Button>
        </div>
      )}
    </>
  );
}

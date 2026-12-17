import { useQuery } from "@tanstack/react-query";
import { FolderSync, LoaderCircle, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { baseName, placeLabel, sourceName, type Place } from "./actions";
import { ApiError, errorCode, post } from "./api";
import { client, remotes } from "./client";
import { startDiskJob } from "./diskjobs";
import { errorText, formatCount, formatSize, pair, t } from "./i18n";
import { openLocal, parentPath } from "./local";
import { LOCAL } from "./panes";
import { Choice, Switch } from "./SettingsDialog";
import { compare, entryAt, readTree, writable, type Difference, type Kind, type Way } from "./sync";
import { Button, Dialog, Message, notify, notifyError, openDialog } from "./ui";
import { addUploads } from "./uploads";

export const openSync = (a: Place, b: Place) => openDialog((close) => <SyncDialog a={a} b={b} close={close} />);

const SHOWN = 100;
const kinds: Kind[] = ["new", "changed", "unsure", "older"];
const safe = (kind: Kind) => kind === "new" || kind === "changed"; // coché d'office
// Ces protocoles ne gardent pas la date d'un fichier envoyé.
const datesKept = (p: Place) => !["webdav", "s3"].includes(remotes().find((r) => r.id === p.src)?.type ?? "");

/** Copie les fichiers choisis d'un côté vers l'autre. Les nouveaux ne remplacent jamais rien. */
async function copy(from: Place, to: Place, files: Difference[]) {
  for (const replace of [false, true]) {
    const list = files.filter((f) => (f.kind !== "new") === replace);
    if (!list.length) continue;
    if (to.src === LOCAL) {
      await startDiskJob({ kind: "sync", src: from.src, entries: list.map((f) => entryAt(from.path, f.path, f.size)), dir: to.path, conflict: replace ? "replace" : "skip", from: from.path });
    } else if (from.src === LOCAL) {
      const found = [];
      for (const f of list) {
        const { path } = entryAt(from.path, f.path, f.size);
        found.push({ file: await openLocal(path), sub: parentPath(`/${f.path}`).slice(1) });
      }
      addUploads(found, to.src, to.path, replace ? "replace" : "fail");
    } else {
      await post("jobs", { kind: "sync", src: from.src, paths: [from.path], dst: to.src, dir: to.path, only: list.map((f) => f.path), conflict: replace ? "replace" : "skip" });
      void client.invalidateQueries({ queryKey: ["jobs"] });
    }
  }
}

function SyncDialog({ a, b, close }: { a: Place; b: Place; close: () => void }) {
  const [seen, setSeen] = useState({ a: 0, b: 0 });
  const [way, setWay] = useState<Way>(writable(b) ? "ab" : "ba");
  const [dates, setDates] = useState(datesKept(a) && datesKept(b));
  const [marks, setMarks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busy, setBusy] = useState(false);
  const trees = useQuery({
    queryKey: ["compare", a, b],
    queryFn: ({ signal }) =>
      Promise.all([readTree(a.src, a.path, signal, (n) => setSeen((s) => ({ ...s, a: n }))), readTree(b.src, b.path, signal, (n) => setSeen((s) => ({ ...s, b: n })))]),
    // La liste ne doit pas changer sous la souris pendant le choix.
    gcTime: 0, staleTime: Infinity, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const found = useMemo(() => trees.data && compare(...trees.data, way, dates, { a: a.src === LOCAL, b: b.src === LOCAL }), [trees.data, way, dates]);

  const isOn = (d: Difference) => marks.get(d.path) ?? safe(d.kind);
  const mark = (list: Difference[], on: boolean) => setMarks(new Map([...marks, ...list.map((d) => [d.path, on] as const)]));
  const chosen = found?.list.filter(isOn) ?? [];
  const replaced = chosen.filter((d) => d.kind !== "new").length;
  // Le nom du dossier suffit, sauf s'il est le même des deux côtés.
  const short = (p: Place) => (p.path === "/" ? placeLabel(p) : baseName(p.path));
  const names = short(a) === short(b) ? { a: sourceName(a.src), b: sourceName(b.src) } : { a: short(a), b: short(b) };
  const unread = trees.data?.flatMap((x) => x.unread) ?? [];
  const ways: [Way, string][] = [];
  if (writable(b)) ways.push(["ab", t("sync.to", { name: names.b })]);
  if (writable(a)) ways.push(["ba", t("sync.to", { name: names.a })]);
  if (ways.length === 2) ways.push(["both", t("sync.both")]);

  const start = async () => {
    setBusy(true);
    try {
      await copy(a, b, chosen.filter((d) => d.from === "a"));
      await copy(b, a, chosen.filter((d) => d.from === "b"));
      notify(t("sync.started"));
      close();
    } catch (e) {
      notifyError(e);
      setBusy(false);
    }
  };
  const tooMany = trees.error instanceof ApiError && trees.error.code === "too_many_files";
  return (
    <Dialog title={t("sync.title")} subtitle={`${placeLabel(a)} ↔ ${placeLabel(b)}`} icon={FolderSync} size="xl" tall close={close}>
      {trees.isError ? (
        <Message icon={TriangleAlert} title={tooMany ? t("sync.tooMany") : errorText(errorCode(trees.error))} />
      ) : !found ? (
        <p role="status" className="m-auto flex flex-col items-center gap-3 text-sm tabular-nums text-soft">
          <LoaderCircle className="size-8 animate-spin text-accent" /> {t("sync.reading", { n: formatCount(seen.a + seen.b) })}
        </p>
      ) : (
        <>
          <div className="shrink-0 space-y-3">
            <Choice label={t("sync.way")} value={way} options={ways} onChange={(w) => (setWay(w), setMarks(new Map()))} />
            <div title={t("sync.datesHelp")}>
              <Switch label={t("sync.dates")} checked={dates} onChange={(on) => (setDates(on), setMarks(new Map()))} />
              {!dates && <p className="mt-1 text-xs text-soft">{t("sync.datesHelp")}</p>}
            </div>
          </div>
          {unread.length > 0 && <p role="alert" className="mt-3 truncate rounded-2xl bg-warn/15 px-4 py-2.5 text-xs">{t("sync.partial", { names: unread.slice(0, 5).join(", ") })}</p>}
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-2xl bg-ink p-2">
            {!found.list.length && <p className="py-10 text-center text-sm text-soft">{t(found.only.length ? "sync.nothingWay" : "sync.nothing")}</p>}
            {kinds.map((kind) => {
              const list = found.list.filter((d) => d.kind === kind);
              if (!list.length) return null;
              const on = list.filter(isOn).length;
              const help = kind === "older" ? t("sync.olderHelp") : kind === "unsure" ? t("sync.unsureHelp", { name: names.a }) : "";
              return (
                <section key={kind} aria-label={t(`sync.${kind}`)} className="mb-3">
                  <label className="flex cursor-pointer items-center gap-3 px-2 py-1.5 text-sm font-semibold">
                    <input type="checkbox" checked={on === list.length} ref={(box) => void (box && (box.indeterminate = on > 0 && on < list.length))} onChange={() => mark(list, on < list.length)} className="size-4 shrink-0 accent-fill" />
                    <span className="flex-1">{t(`sync.${kind}`)}</span>
                    <span className="text-xs font-normal tabular-nums text-soft">{formatCount(list.length)} · {formatSize(list.reduce((n, d) => n + d.size, 0))}</span>
                  </label>
                  {help && <p className="px-2 pb-1 pl-9 text-xs text-soft">{help}</p>}
                  <ul>
                    {list.slice(0, SHOWN).map((d) => (
                      <li key={d.path}>
                        <label className="flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1 text-sm hover:bg-raised/60">
                          <input type="checkbox" aria-label={pair(t("menu.select"), d.path)} checked={isOn(d)} onChange={(e) => mark([d], e.target.checked)} className="size-4 shrink-0 accent-fill" />
                          <span className="min-w-0 flex-1 truncate" title={d.path}>{d.path}</span>
                          {way === "both" && <span className="max-w-40 shrink-0 truncate text-xs text-soft">→ {d.from === "a" ? names.b : names.a}</span>}
                          <span className="w-16 shrink-0 text-right text-xs tabular-nums text-soft">{formatSize(d.size)}</span>
                        </label>
                      </li>
                    ))}
                    {list.length > SHOWN && <li className="px-9 py-1 text-xs text-soft">{t("sync.rest", { n: formatCount(list.length - SHOWN) })}</li>}
                  </ul>
                </section>
              );
            })}
            {found.only.length > 0 && (
              <details className="px-2 pb-2 text-sm">
                <summary className="cursor-pointer py-1.5 text-soft">{t("sync.only", { name: way === "ab" ? names.b : names.a })} · {formatCount(found.only.length)}</summary>
                <p className="text-xs text-soft">{t("sync.onlyHelp")}</p>
                <ul className="mt-1 text-soft">
                  {found.only.slice(0, SHOWN).map((path) => <li key={path} className="truncate">{path}</li>)}
                  {found.only.length > SHOWN && <li className="text-xs">{t("sync.rest", { n: formatCount(found.only.length - SHOWN) })}</li>}
                </ul>
              </details>
            )}
          </div>
          <div className="mt-3 flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-2">
            <span className="mr-auto text-xs tabular-nums text-soft">{[t("sync.same", { n: formatCount(found.same) }), replaced > 0 && t("sync.replace", { n: formatCount(replaced) })].filter(Boolean).join(" · ")}</span>
            <Button tone="accent" disabled={busy || !chosen.length} onClick={() => void start()} className="flex items-center gap-2">
              {busy && <LoaderCircle className="size-4 animate-spin" />}
              {t("sync.run", { n: formatCount(chosen.length), size: formatSize(chosen.reduce((n, d) => n + d.size, 0)) })}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

import { useQuery } from "@tanstack/react-query";
import { ChevronRight, File, FileArchive, Folder, LoaderCircle, PackageOpen } from "lucide-react";
import { useMemo, useState } from "react";
import { errorCode, post, type Entry, type Member } from "./api";
import { client } from "./client";
import { errorText, formatCount, formatDate, formatSize, pair, t } from "./i18n";
import { parentPath } from "./local";
import { archiveFolder } from "./media";
import { DECK } from "./panes";
import { Button, Dialog, input, notifyError, openDialog } from "./ui";

/** Contenu d'une archive du Deck, sans l'extraire. On peut n'en sortir que quelques fichiers. */
export const browseArchive = (entry: Entry) => openDialog((close) => <ArchiveBrowser entry={entry} close={close} />);

const SHOWN = 500;
const up = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Dossiers et contenus. Une archive ne cite pas toujours les dossiers de ses fichiers. */
function treeOf(entries: Member[]) {
  const all = new Map<string, Member>();
  const children = new Map<string, Member[]>([["", []]]);
  const add = (m: Member) => {
    const old = all.get(m.path);
    if (old) return void Object.assign(old, m.dir ? {} : m);
    const dir = up(m.path);
    if (dir && !all.has(dir)) add({ path: dir, dir: true, size: 0 });
    const own = { ...m };
    all.set(m.path, own);
    children.get(dir)?.push(own);
    if (m.dir) children.set(m.path, []);
  };
  entries.forEach(add);
  // La taille d'un dossier est celle de ce qu'il contient.
  for (const m of entries) if (!m.dir) for (let dir = up(m.path); dir; dir = up(dir)) all.get(dir)!.size += m.size;
  const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  for (const list of children.values()) list.sort((a, b) => Number(b.dir) - Number(a.dir) || names.compare(a.path, b.path));
  return { all, children };
}

function ArchiveBrowser({ entry, close }: { entry: Entry; close: () => void }) {
  const [password, setPassword] = useState("");
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState("");
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const content = useQuery({
    queryKey: ["archive", entry.path, entry.modified, password],
    queryFn: () => post<{ entries: Member[]; more: boolean }>("archive", { path: entry.path, password }),
    gcTime: 0, staleTime: Infinity, retry: false, refetchOnWindowFocus: false,
  });
  const { all, children } = useMemo(() => treeOf(content.data?.entries ?? []), [content.data]);

  const isOn = (path: string) => {
    for (let p = path; p; p = up(p)) if (picked.has(p)) return true;
    return false;
  };
  const toggle = (path: string) => {
    const next = new Set(picked);
    if (!isOn(path)) {
      for (const p of next) if (p.startsWith(`${path}/`)) next.delete(p); // compris dans le dossier
      next.add(path);
    } else {
      // Retirer un élément d'un dossier choisi : ses voisins restent choisis.
      for (let p = path; p && !next.delete(p); p = up(p)) {
        for (const beside of children.get(up(p)) ?? []) if (beside.path !== p) next.add(beside.path);
      }
    }
    setPicked(next);
  };
  const chosen = useMemo(() => {
    const files = picked.size ? [...all.values()].filter((m) => !m.dir && isOn(m.path)) : [];
    return { n: files.length, size: files.reduce((n, m) => n + m.size, 0) };
  }, [picked, all]);
  const total = useMemo(() => [...all.values()].reduce((n, m) => (m.dir ? n : { n: n.n + 1, size: n.size + m.size }), { n: 0, size: 0 }), [all]);

  const start = async () => {
    setBusy(true);
    try {
      // Le plus long dossier commun à la sélection n'est pas recréé.
      const dirs = [...picked].map(up);
      const base = dirs.reduce((a, b) => {
        while (a && b !== a && !b.startsWith(`${a}/`)) a = up(a);
        return a;
      }, dirs[0] ?? "");
      await post("jobs", { kind: "extract", src: DECK, dst: DECK, paths: [entry.path], dir: parentPath(entry.path), password, ...(picked.size > 0 && { only: [...picked], base }) });
      void client.invalidateQueries({ queryKey: ["jobs"] });
      close();
    } catch (e) {
      notifyError(e);
      setBusy(false);
    }
  };

  const code = content.isError ? errorCode(content.error) : "";
  if (code === "archive_locked" || code === "archive_password") {
    return (
      <Dialog title={t("archive.title")} subtitle={entry.name} icon={FileArchive} close={close}>
        <form onSubmit={(e) => (e.preventDefault(), setPassword(typed))}>
          <p className="text-sm text-soft">{t("archive.locked")}</p>
          <input type="password" autoFocus autoComplete="off" aria-label={t("password.field")} value={typed} onChange={(e) => setTyped(e.target.value)} className={`mt-4 ${input}`} />
          {code === "archive_password" && <p role="alert" className="mt-3 text-sm text-danger">{t("password.wrong")}</p>}
          <div className="mt-6 flex justify-end gap-2">
            <Button onClick={close}>{t("dialog.cancel")}</Button>
            <Button type="submit" tone="accent" disabled={!typed || typed === password}>{t("archive.unlock")}</Button>
          </div>
        </form>
      </Dialog>
    );
  }
  const words = filter.trim().toLowerCase();
  const list = words ? [...all.values()].filter((m) => m.path.toLowerCase().includes(words)) : (children.get(at) ?? []);
  const walked = at ? at.split("/") : [];
  return (
    <Dialog title={t("archive.title")} subtitle={[entry.name, total.n > 0 && t("archive.summary", { n: total.n, size: formatSize(total.size) })].filter(Boolean).join(" · ")} icon={FileArchive} size="lg" tall close={close}>
      {content.isPending ? (
        <p role="status" className="m-auto flex flex-col items-center gap-3 text-sm text-soft">
          <LoaderCircle className="size-8 animate-spin text-accent" /> {t("archive.reading")}
        </p>
      ) : content.isError ? (
        <p role="alert" className="m-auto text-sm text-danger">{errorText(code)}</p>
      ) : (
        <>
          <input type="search" aria-label={t("pane.filter")} placeholder={t("pane.filter")} value={filter} onChange={(e) => setFilter(e.target.value)} className={`${input} shrink-0 py-2!`} />
          <nav aria-label={t("path.label")} className="mt-2 flex shrink-0 items-center overflow-x-auto whitespace-nowrap text-sm [scrollbar-width:none]">
            <button onClick={() => (setAt(""), setFilter(""))} className={`max-w-56 truncate rounded-full px-2 py-1 ${at ? "text-soft hover:text-fg" : "font-medium"}`}>{entry.name}</button>
            {walked.map((part, i) => (
              <span key={i} className="flex items-center">
                <ChevronRight className="size-3.5 shrink-0 text-soft/60" />
                <button onClick={() => (setAt(walked.slice(0, i + 1).join("/")), setFilter(""))} className={`rounded-full px-2 py-1 ${i === walked.length - 1 ? "font-medium" : "text-soft hover:text-fg"}`}>{part}</button>
              </span>
            ))}
          </nav>
          <ul className="mt-1 min-h-0 flex-1 overflow-y-auto rounded-2xl bg-ink">
            {list.slice(0, SHOWN).map((m) => {
              const Icon = m.dir ? Folder : File;
              const name = leaf(m.path);
              const body = (
                <>
                  <Icon className={`size-5 shrink-0 ${m.dir ? "text-accent" : "text-soft"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{name}</span>
                    {words && up(m.path) && <span className="block truncate text-xs text-soft">{up(m.path)}</span>}
                  </span>
                  {!m.dir && m.modified && <span className="shrink-0 text-xs tabular-nums text-soft max-sm:hidden">{formatDate(m.modified)}</span>}
                  <span className="w-16 shrink-0 text-right text-xs tabular-nums text-soft">{formatSize(m.size)}</span>
                </>
              );
              const row = "flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 pr-3 text-left text-sm";
              const id = `m-${m.path}`;
              return (
                <li key={m.path} className="flex items-center gap-3 border-line pl-3.5 not-first:border-t hover:bg-raised/60">
                  <input id={id} type="checkbox" aria-label={pair(t("menu.select"), m.path)} checked={isOn(m.path)} onChange={() => toggle(m.path)} className="size-4 shrink-0 accent-fill" />
                  {m.dir ? <button className={row} aria-label={name} onClick={() => (setAt(m.path), setFilter(""))}>{body}</button> : <label htmlFor={id} className={row}>{body}</label>}
                </li>
              );
            })}
            {list.length > SHOWN && <li className="px-4 py-3 text-center text-xs text-soft">{t("search.more", { n: SHOWN })}</li>}
            {!list.length && <li className="px-4 py-8 text-center text-sm text-soft">{t(words ? "pane.noMatch" : "pane.empty")}</li>}
          </ul>
          <p className="mt-3 text-xs text-soft">
            {content.data.more ? `${t("archive.more", { n: formatCount(content.data.entries.length) })} ` : ""}
            {t("archive.where", { name: archiveFolder(entry.name) })}
          </p>
          <div className="mt-3 flex shrink-0 flex-wrap items-center justify-end gap-2">
            {chosen.n > 0 && <span className="mr-auto text-xs tabular-nums text-soft">{formatSize(chosen.size)}</span>}
            <Button tone="accent" disabled={busy} onClick={() => void start()} className="flex items-center gap-2">
              <PackageOpen className="size-4" /> {picked.size ? t("archive.picked", { n: chosen.n }) : t("archive.all")}
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

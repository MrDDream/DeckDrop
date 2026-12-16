import { useQuery } from "@tanstack/react-query";
import { ChevronRight, PencilLine } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { sourceName, type Place } from "./actions";
import { api, ApiError, errorCode, type Listing } from "./api";
import { client, usePlaces } from "./client";
import { errorText, t } from "./i18n";
import { listLocal, parentPath } from "./local";
import { DECK, LOCAL } from "./panes";
import { deckPlaceName } from "./Sidebar";
import { IconButton } from "./ui";

export const readFolder = async (src: string, path: string, signal?: AbortSignal): Promise<Listing> =>
  src === LOCAL ? { src, path, entries: await listLocal(path) } : api<Listing>(`files?${new URLSearchParams({ src, path })}`, { signal });

type Props = { place: Place; go: (path: string) => void; editing: boolean; setEditing: (on: boolean) => void };

/** Chemin cliquable. Un clic à côté des noms, ou Ctrl L, permet de l'écrire. */
export function PathBar({ place, go, editing, setEditing }: Props) {
  if (editing) return <PathField place={place} go={go} close={() => setEditing(false)} />;
  return (
    <>
      <Breadcrumbs place={place} go={go} edit={() => setEditing(true)} />
      <IconButton label={t("path.edit")} icon={PencilLine} onClick={() => setEditing(true)} iconClass="size-4!" />
    </>
  );
}

function PathField({ place, go, close }: { place: Place; go: (path: string) => void; close: () => void }) {
  const [text, setText] = useState(place.path);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useId();
  const home = usePlaces().data?.find((p) => p.id === "home")?.path;

  /** « ~ », « .. » et les chemins relatifs au dossier affiché sont compris. */
  const resolve = (typed: string) => {
    let path = typed.trim();
    if (place.src === DECK && home && /^~(\/|$)/.test(path)) path = home + path.slice(1);
    if (!path.startsWith("/")) path = `${place.path}/${path}`;
    const out: string[] = [];
    for (const part of path.split("/")) {
      if (part === "..") out.pop();
      else if (part && part !== ".") out.push(part);
    }
    return `/${out.join("/")}`;
  };
  // Dossiers proposés : ceux du dernier dossier complet écrit.
  const typedDir = text.slice(0, text.lastIndexOf("/") + 1);
  const parent = resolve(typedDir || ".");
  const inside = useQuery({ queryKey: ["files", place.src, parent], queryFn: ({ signal }) => readFolder(place.src, parent, signal), retry: false, staleTime: 10_000 }).data;

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const submit = async () => {
    const path = resolve(text);
    setBusy(true);
    const open = (p: string) => client.fetchQuery({ queryKey: ["files", place.src, p], queryFn: () => readFolder(place.src, p), retry: false });
    try {
      await open(path);
      close();
      go(path);
    } catch (e) {
      // Chemin d'un fichier : on montre le dossier qui le contient.
      const up = parentPath(path);
      const found = path === "/" ? undefined : await open(up).catch(() => undefined);
      if (found?.entries.some((x) => x.path === path && !x.dir)) {
        close();
        go(up);
        return;
      }
      setError(e instanceof ApiError && e.code === "not_found" ? t("path.missing") : errorText(errorCode(e)));
      setBusy(false);
      field.current?.focus();
    }
  };
  return (
    <form
      className="relative min-w-0 flex-1"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <input
        ref={field}
        aria-label={t("path.label")}
        aria-invalid={!!error}
        value={text}
        list={list}
        readOnly={busy}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="go"
        onChange={(e) => {
          setText(e.target.value);
          setError(undefined);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") close();
        }}
        onBlur={() => !busy && close()}
        className={`w-full rounded-full border bg-ink px-4 py-1.5 text-base outline-none sm:text-sm ${error ? "border-danger" : "border-accent"}`}
      />
      <datalist id={list}>{inside?.entries.filter((e) => e.dir).slice(0, 200).map((e) => <option key={e.path} value={`${typedDir}${e.name}`} />)}</datalist>
      {error && <p role="alert" className="absolute left-3 top-full z-10 mt-1 rounded-full bg-danger px-3 py-1 text-xs font-medium text-ink shadow-lg">{error}</p>}
    </form>
  );
}

function Breadcrumbs({ place, go, edit }: { place: Place; go: (path: string) => void; edit: () => void }) {
  const places = usePlaces().data ?? [];
  const end = useRef<HTMLButtonElement>(null);
  const { src, path } = place;
  useEffect(() => {
    // Accolades nécessaires : Chrome récent renvoie une promesse, que React prendrait pour un nettoyage.
    void end.current?.scrollIntoView({ block: "nearest", inline: "end" });
  }, [path]);
  const base = src === DECK ? places.filter((p) => path === p.path || path.startsWith(p.path === "/" ? "/" : `${p.path}/`)).sort((a, b) => b.path.length - a.path.length)[0] : undefined;
  const root = base?.path ?? "/";
  const crumbs = [{ name: base ? deckPlaceName(base) : sourceName(src), path: root }];
  let walked = root === "/" ? "" : root;
  for (const part of path.slice(walked.length).split("/").filter(Boolean)) {
    walked += `/${part}`;
    crumbs.push({ name: part, path: walked });
  }
  return (
    <div
      title={path}
      onClick={(e) => !(e.target as Element).closest("button") && edit()}
      className="flex min-w-0 flex-1 cursor-text items-center overflow-x-auto whitespace-nowrap rounded-full py-0.5 transition [scrollbar-width:none] hover:bg-raised/60"
    >
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        return (
          <span key={c.path} className="flex items-center">
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-soft/60" />}
            <button
              ref={last ? end : undefined}
              onClick={() => (last ? edit() : go(c.path))}
              aria-current={last ? "location" : undefined}
              className={`rounded-full px-2 py-1 text-sm ${last ? "cursor-text font-medium" : "text-soft hover:text-fg"}`}
            >
              {c.name}
            </button>
          </span>
        );
      })}
    </div>
  );
}

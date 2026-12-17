import { useQuery } from "@tanstack/react-query";
import { CirclePlay, Download, FolderOpen, FolderPlus, LoaderCircle, RotateCcw, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { download, remove } from "./actions";
import { api, errorCode, post, type Backup, type Game, type SaveFolder, type Saves } from "./api";
import { client, refreshAll } from "./client";
import { errorText, formatDate, formatSize, pair, t } from "./i18n";
import { DECK } from "./panes";
import { Button, Confirm, Dialog, IconButton, input, notify, openDialog } from "./ui";

/** Sauvegardes d'un jeu : ses dossiers, copiés dans une archive datée que le Deck sait remettre. */
export const openSaves = (game: Game, go: (path: string) => void) => openDialog((close) => <SavesDialog game={game} go={go} close={close} />);

const entryOf = (b: Backup) => ({ name: b.name, path: b.path, dir: false, size: b.size, modified: b.created });

function SavesDialog({ game, go, close }: { game: Game; go: (path: string) => void; close: () => void }) {
  const route = `games/${encodeURIComponent(game.id)}/saves`;
  const key = ["saves", game.id];
  const saves = useQuery({ queryKey: key, queryFn: () => api<Saves>(route), refetchInterval: 10_000 });
  const [added, setAdded] = useState<SaveFolder[]>([]);
  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState<"make" | "restore" | "add">();
  const [error, setError] = useState("");
  const known = saves.data?.folders ?? [];
  const folders = [...known, ...added.filter((a) => !known.some((f) => f.path === a.path))];
  const picked = folders.filter((f) => marks[f.path] ?? f.chosen);

  const run = async (kind: "make" | "restore" | "add", action: () => Promise<void>) => {
    setBusy(kind);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(errorText(errorCode(e)));
    }
    setBusy(undefined);
  };
  const reload = () => {
    refreshAll();
    return client.invalidateQueries({ queryKey: key });
  };
  const add = () =>
    run("add", async () => {
      const found = await api<SaveFolder>(`${route}/folder?${new URLSearchParams({ path: path.trim() })}`);
      setAdded([...added.filter((a) => a.path !== found.path), found]);
      setMarks({ ...marks, [found.path]: true });
      setPath("");
    });
  const make = () =>
    run("make", async () => {
      const made = await post<Backup>(route, { folders: picked.map((f) => f.path) });
      await reload();
      notify(t("saves.made", { name: made.name }));
    });
  const restore = (b: Backup) =>
    openDialog((done) => (
      <Confirm
        title={t("saves.restoreTitle")}
        text={t("saves.restoreText", { name: game.name, date: formatDate(b.created) })}
        action={t("saves.restore")}
        close={done}
        run={() =>
          void run("restore", async () => {
            await post(`${route}/restore`, { name: b.name });
            await reload();
            notify(t("saves.restored"));
          })
        }
      />
    ));
  return (
    <Dialog
      title={t("saves.title")}
      subtitle={game.name}
      icon={Save}
      size="lg"
      close={close}
      tools={!!saves.data?.backups.length && <IconButton label={t("saves.open")} icon={FolderOpen} onClick={() => (close(), go(saves.data!.dir))} />}
    >
      {saves.isPending ? (
        <LoaderCircle className="mx-auto my-10 size-8 animate-spin text-accent" />
      ) : !saves.data ? (
        <p role="alert" className="text-sm text-danger">{errorText(errorCode(saves.error))}</p>
      ) : (
        <>
          {saves.data.playing && (
            <p className="mb-4 flex items-start gap-3 rounded-2xl bg-warn/15 p-3.5 text-sm">
              <CirclePlay className="mt-0.5 size-4 shrink-0 text-warn" /> {t("saves.playing")}
            </p>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">{t("saves.where")}</legend>
            {!folders.length && <p className="text-sm text-soft">{t("saves.none")}</p>}
            <ul className="max-h-56 overflow-y-auto rounded-2xl bg-ink">
              {folders.map((f) => (
                <li key={f.path} className="border-line not-first:border-t">
                  <label className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5 text-sm">
                    <input type="checkbox" checked={marks[f.path] ?? f.chosen} onChange={(e) => setMarks({ ...marks, [f.path]: e.target.checked })} className="size-4 shrink-0 accent-fill" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate" title={f.path}>
                        {/* La fin du chemin est la partie parlante. */}
                        {f.path.split("/").slice(-2).join("/")}
                      </span>
                      <span className="block truncate text-xs tabular-nums text-soft">
                        {[t(`saves.${f.kind}`), t("archive.summary", { n: f.files, size: formatSize(f.size) }), f.modified && formatDate(f.modified)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (path.trim() && !busy) void add();
            }}
          >
            <input value={path} onChange={(e) => setPath(e.target.value)} aria-label={t("saves.add")} placeholder={t("saves.add")} autoComplete="off" autoCapitalize="off" spellCheck={false} className={`${input} py-2!`} />
            <IconButton type="submit" label={t("saves.addButton")} icon={FolderPlus} disabled={!path.trim() || !!busy} className="size-10!" />
          </form>
          {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
          <Button tone="accent" disabled={!picked.length || !!busy} onClick={() => void make()} className="mt-4 flex w-full items-center justify-center gap-2">
            {busy === "make" || busy === "restore" ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
            {t(busy === "make" ? "saves.making" : busy === "restore" ? "saves.restoring" : "saves.make")}
          </Button>
          <h3 className="mb-1 mt-6 text-sm font-semibold">{t("saves.list")}</h3>
          {!saves.data.backups.length && <p className="text-sm text-soft">{t("saves.listEmpty")}</p>}
          <ul>
            {saves.data.backups.map((b) => (
              <li key={b.name} className="flex items-center gap-1 border-line py-1.5 not-first:border-t">
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block truncate">{formatDate(b.created)}</span>
                  <span className="block truncate text-xs tabular-nums text-soft">{[formatSize(b.size), b.auto && t("saves.auto")].filter(Boolean).join(" · ")}</span>
                </span>
                <Button aria-label={pair(t("saves.restore"), formatDate(b.created))} disabled={!!busy || saves.data.playing} onClick={() => restore(b)} className="flex items-center gap-2 py-1.5!">
                  <RotateCcw className="size-4" /> <span className="max-sm:hidden">{t("saves.restore")}</span>
                </Button>
                <IconButton label={pair(t("menu.download"), b.name)} icon={Download} onClick={() => download({ src: DECK, entries: [entryOf(b)] })} />
                <IconButton label={pair(t("menu.trash"), b.name)} icon={Trash2} disabled={!!busy} onClick={() => remove({ src: DECK, entries: [entryOf(b)] })} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

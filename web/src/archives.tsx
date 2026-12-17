import { FileArchive, KeyRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, errorCode, post, type Entry, type Job } from "./api";
import { client } from "./client";
import { errorText, t } from "./i18n";
import { archiveFormats } from "./media";
import { DECK } from "./panes";
import { Button, Dialog, input, notifyError, openDialog } from "./ui";

/** Création d'archives et mot de passe demandé à l'extraction. */
type Format = (typeof archiveFormats)[number];
type Conflict = "" | "replace" | "rename";
const refreshJobs = () => void client.invalidateQueries({ queryKey: ["jobs"] });

export const compress = (entries: Entry[], dir: string) => openDialog((close) => <CompressDialog entries={entries} dir={dir} close={close} />);

function CompressDialog({ entries, dir, close }: { entries: Entry[]; dir: string; close: () => void }) {
  const only = entries.length === 1 ? entries[0]! : undefined;
  const folder = dir.slice(dir.lastIndexOf("/") + 1);
  const [name, setName] = useState(only ? (only.dir ? only.name : only.name.replace(/(.)\.[^.]+$/, "$1")) : folder || "DeckDrop");
  const [format, setFormat] = useState<Format>("zip");
  const [taken, setTaken] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.select(), []);
  const start = async (conflict: Conflict) => {
    setBusy(true);
    setError("");
    try {
      await post("jobs", { kind: "compress", src: DECK, dst: DECK, dir, paths: entries.map((e) => e.path), name: `${name.trim()}.${format}`, conflict });
      refreshJobs();
      close();
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === "conflict") setTaken(true);
      else setError(errorText(errorCode(e)));
    }
  };
  return (
    <Dialog title={t("compress.title")} subtitle={only ? only.name : t("pane.count", { n: entries.length })} icon={FileArchive} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !taken) void start("");
        }}
      >
        <label className="block text-sm font-medium" htmlFor="archive">{t("compress.name")}</label>
        <div className="mt-2 flex items-center gap-2">
          <input id="archive" ref={field} value={name} autoComplete="off" spellCheck={false} onChange={(e) => (setName(e.target.value), setTaken(false))} className={input} />
          <span className="shrink-0 text-sm text-soft">.{format}</span>
        </div>
        <div role="radiogroup" aria-label={t("compress.format")} className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-ink p-1">
          {archiveFormats.map((f) => (
            <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => (setFormat(f), setTaken(false))} className={`rounded-full py-2 text-sm ${format === f ? "bg-fill font-semibold text-white" : "text-soft hover:text-fg"}`}>
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-soft">{t(format === "zip" ? "compress.zip" : "compress.zst")}</p>
        {(error || taken) && <p role="alert" className="mt-3 text-sm text-danger">{error || t("error.exists")}</p>}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button onClick={close}>{t("dialog.cancel")}</Button>
          {taken ? (
            <>
              <Button disabled={busy} onClick={() => void start("replace")}>{t("dialog.replace")}</Button>
              <Button tone="accent" disabled={busy} onClick={() => void start("rename")}>{t("dialog.keepBoth")}</Button>
            </>
          ) : (
            <Button type="submit" tone="accent" disabled={!name.trim() || busy}>{t("compress.run")}</Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

const asking = new Set<string>();

/** Demande le mot de passe d'une extraction arrêtée. Une seule fenêtre par travail. */
export function askPassword(job: Job) {
  if (asking.has(job.id)) return;
  asking.add(job.id);
  openDialog((close) => <PasswordDialog job={job} close={close} />);
}

function PasswordDialog({ job, close }: { job: Job; close: () => void }) {
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      asking.delete(job.id);
    };
  }, [job.id]);

  /** Vrai dès que l'archive s'ouvre : le mot de passe se vérifie avant la première écriture. */
  const opened = async () => {
    while (shown.current) {
      await new Promise((done) => setTimeout(done, 250));
      const now = (await api<Job[]>("jobs")).find((j) => j.id === job.id);
      // Refusé seulement une fois le travail arrêté : avant, un nouvel essai serait ignoré.
      if (!now || (now.state !== "queued" && now.state !== "running")) return !now?.locked;
      if (now.files > 0) return true;
    }
    return true;
  };
  const submit = async () => {
    setBusy(true);
    setWrong(false);
    try {
      await post(`jobs/${job.id}/retry`, { password });
      const right = await opened();
      refreshJobs();
      if (right) return close();
      setWrong(true);
    } catch (e) {
      notifyError(e);
    }
    setBusy(false);
  };
  const path = job.paths[0]!;
  return (
    <Dialog title={t("password.title")} icon={KeyRound} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (password && !busy) void submit();
        }}
      >
        <p className="break-words text-sm text-soft">{t("password.text", { name: path.slice(path.lastIndexOf("/") + 1) })}</p>
        <input type="password" autoFocus autoComplete="off" aria-label={t("password.field")} value={password} onChange={(e) => setPassword(e.target.value)} className={`mt-4 ${input}`} />
        {wrong && <p role="alert" className="mt-3 text-sm text-danger">{t("password.wrong")}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={close}>{t("dialog.cancel")}</Button>
          <Button type="submit" tone="accent" disabled={!password || busy}>{t("password.run")}</Button>
        </div>
      </form>
    </Dialog>
  );
}

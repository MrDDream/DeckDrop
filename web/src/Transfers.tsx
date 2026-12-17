import { useQuery } from "@tanstack/react-query";
import { Check, CircleAlert, KeyRound, LoaderCircle, Pause, Play, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { baseName, sourceName } from "./actions";
import { api, post, type HistoryEntry, type Job } from "./api";
import { askPassword } from "./archives";
import { client, moveFavorites, refreshAll } from "./client";
import { dropDiskJob, isDiskJob, pauseDiskJob, retryDiskJob, useDiskJobs } from "./diskjobs";
import { deckText, errorText, formatDuration, formatPercent, formatRate, formatSize, pair, t } from "./i18n";
import { usePaused } from "./pause";
import { useSpeed } from "./SettingsDialog";
import { useProgress } from "./progress";
import { notify, notifyError } from "./ui";
import { finished } from "./undo";
import { cancelUpload, clearFinished, isBusy, onUploadDone, pauseUploads, resolveConflicts, retryFailed, retryUpload, useUploads, type Upload } from "./uploads";

const running = (j: Job) => j.state === "queued" || j.state === "running";
const pausable = (j: Job) => running(j) && (j.kind === "copy" || j.kind === "move" || j.kind === "extract" || j.kind === "compress" || j.kind === "sync");
const refreshJobs = () => void client.invalidateQueries({ queryKey: ["jobs"] });

const pauseJob = (j: Job, on: boolean) => (isDiskJob(j) ? pauseDiskJob(j.id, on) : void post(`jobs/${j.id}/${on ? "pause" : "resume"}`).then(refreshJobs, notifyError));
const retryJob = (j: Job) => (isDiskJob(j) ? retryDiskJob(j.id) : void post(`jobs/${j.id}/retry`).then(refreshJobs, notifyError));
const millisOf = (j: Job) => (j.started && j.finished ? Math.max(0, Date.parse(j.finished) - Date.parse(j.started)) : undefined);
const SHOWN = 60;

/** Envois de cet appareil et travaux du Deck : un bloc dans la barre du haut, le détail dessous. */
export function Transfers() {
  const uploads = useUploads();
  const uploadsPaused = usePaused();
  const speed = useSpeed();
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  /** Date de fin de chaque travail, vide tant qu'il tourne : un nouvel essai très court change la date. */
  const ended = useRef(new Map<string, string>());
  const diskJobs = useDiskJobs();
  const jobs = useQuery({
    queryKey: ["jobs"],
    queryFn: () => api<Job[]>("jobs"),
    refetchInterval: (q) => (q.state.data?.some(running) ? 600 : 5000),
  }).data;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = onUploadDone((src) => {
      if (src !== "deck") return void client.invalidateQueries({ queryKey: ["jobs"] });
      timer ??= setTimeout(() => {
        timer = undefined;
        refreshAll();
      }, 400);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!jobs) return;
    const first = ended.current.size === 0 && !ended.current.has("");
    ended.current.set("", "");
    let changed = false;
    const fresh = new Set<string>();
    for (const j of jobs) {
      const before = ended.current.get(j.id);
      const end = running(j) ? "" : j.finished || "?";
      if (end && before !== end && !first) {
        changed = true;
        if (!finished(j) && j.kind === "trash" && j.state === "done") notify(t("trash.moved"));
        for (const r of j.renamed ?? []) moveFavorites(j.src, r.from, j.dst, r.to);
        if (j.locked) askPassword(j);
      }
      // L'historique d'une visite précédente n'est pas réaffiché.
      if (before === undefined && (!first || running(j))) fresh.add(j.id);
      ended.current.set(j.id, end);
    }
    if (fresh.size) setSeen((s) => new Set([...s, ...fresh]));
    if (changed) refreshAll();
  }, [jobs]);

  // Une mise à la corbeille réussie n'a besoin que d'un message.
  const deckJobs = (jobs ?? []).filter((j) => (seen.has(j.id) || running(j)) && !((j.kind === "trash" || j.kind === "delete") && j.state === "done"));
  const shownJobs = [...deckJobs, ...diskJobs].reverse();
  const { moving, progress } = useProgress([
    ...uploads.filter((u) => u.status !== "cancelled").map((u) => ({ id: `u${u.key}`, total: u.size, done: u.sent, active: isBusy(u) && !uploadsPaused })),
    ...shownJobs.map((j) => ({ id: j.id, total: j.bytes, done: j.bytes_done, active: running(j) && !j.paused, millis: millisOf(j) })),
  ]);
  const troubles = uploads.filter((u) => u.status === "conflict" || u.status === "error").length + shownJobs.filter((j) => j.errors.length > 0 && !running(j)).length;
  const trouble = troubles > 0;
  // Tout ce qui reste est en pause : rien n'avance, mais rien n'est fini.
  const halted = !moving && (shownJobs.some(running) || uploads.some(isBusy));
  const troublesBefore = useRef(0);

  // Le bloc reste un moment après la fin, et s'ouvre de lui-même si une réponse est attendue.
  useEffect(() => {
    if (!moving && !progress) return;
    setRecent(true);
    if (moving) return;
    const timer = setTimeout(() => setRecent(false), 8000);
    return () => clearTimeout(timer);
  }, [moving, progress]);
  useEffect(() => {
    if (troubles > troublesBefore.current) setOpen(true);
    troublesBefore.current = troubles;
  }, [troubles]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.("dialog,[role=menu]")) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", escape);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", escape);
    };
  }, [open]);

  const visible = (uploads.length > 0 || shownJobs.length > 0) && (moving || halted || recent || trouble || open);
  if (!visible) return null;

  const pageWork = uploads.some(isBusy) || diskJobs.some(running);
  const conflicts = uploads.filter((u) => u.status === "conflict").length;
  const active = shownJobs.filter(running);
  const sending = uploads.filter(isBusy);
  const title =
    halted ? t("activity.paused")
    : active.length + (sending.length ? 1 : 0) > 1 ? t("activity.several", { n: active.length + (sending.length ? 1 : 0) })
    : active[0] ? shortTitle(active[0].kind, nameOf(active[0]), active[0].name ? 1 : active[0].paths.length)
    : sending[0] ? shortTitle("upload", sending[0].name, 1)
    : trouble ? t("activity.attention")
    : [...uploads.map((u) => u.status), ...shownJobs.map((j) => j.state)].every((s) => s === "cancelled") ? t("activity.cancelled")
    : t("activity.finished", { time: formatDuration(progress?.seconds ?? 0) });
  const share = progress?.total ? Math.min(1, progress.done / progress.total) : 0;
  const left = progress && progress.rate > 0 ? (progress.total - progress.done) / progress.rate : 0;
  const files = active.length === 1 && !sending.length ? [active[0]!.files_done, active[0]!.files] : sending.length && !active.length ? [uploads.filter((u) => u.status === "done").length, uploads.filter((u) => u.status !== "cancelled").length] : [0, 0];
  const details = [
    !!progress?.total && (moving || halted ? `${formatSize(progress.done)} / ${formatSize(progress.total)}` : formatSize(progress.done)),
    !halted && !!progress?.rate && formatRate(progress.rate),
    moving && left >= 1 && t("activity.left", { time: formatDuration(left) }),
    moving && files[1]! > 1 && t("activity.files", { done: files[0]!, total: files[1]! }),
  ].filter(Boolean);
  // Ce qui demande une attention passe devant.
  const rank = { conflict: 0, error: 1, reconnecting: 2, sending: 3, waiting: 4, done: 5, cancelled: 6 };
  const sorted = [...uploads].sort((a, b) => rank[a.status] - rank[b.status] || a.key - b.key);

  const clear = async () => {
    setOpen(false);
    setRecent(false);
    clearFinished();
    await Promise.all(shownJobs.filter((j) => !running(j)).map((j) => (isDiskJob(j) ? dropDiskJob(j.id) : api(`jobs/${j.id}`, { method: "DELETE" }).catch(notifyError))));
    void client.invalidateQueries({ queryKey: ["jobs"] });
  };
  const pauseAll = (on: boolean) => {
    pauseUploads(on && sending.length > 0);
    for (const j of active) if (pausable(j) && !!j.paused !== on) pauseJob(j, on);
  };
  const canPause = (sending.length > 0 && !uploadsPaused) || active.some((j) => pausable(j) && !j.paused);
  const canResume = (sending.length > 0 && uploadsPaused) || active.some((j) => j.paused);
  const failedJobs = shownJobs.filter((j) => !running(j) && j.state !== "cancelled" && !j.locked && j.errors.length > 0);
  const retryAll = () => {
    retryFailed();
    failedJobs.forEach(retryJob);
  };
  return (
    <div ref={box} className="max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(3.75rem+env(safe-area-inset-bottom))] max-md:z-30 md:relative md:shrink-0">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={pair(t("activity.title"), title)}
        data-testid="transfert"
        className="block w-full rounded-2xl border border-transparent bg-raised px-3.5 py-1 text-left shadow-sm transition hover:border-accent/60 max-md:border-line max-md:bg-panel max-md:py-2.5 max-md:shadow-2xl md:w-64 lg:w-80"
      >
        <span className="flex items-center gap-2 text-xs font-semibold">
          {moving ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-accent" /> : halted ? <Pause className="size-3.5 shrink-0 text-accent" /> : trouble ? <CircleAlert className="size-3.5 shrink-0 text-warn" /> : <Check className="size-3.5 shrink-0 text-good" />}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {(moving || halted) && !!progress?.total && <span className="tabular-nums text-accent">{formatPercent(Math.floor(share * 100) / 100)}</span>}
        </span>
        {(moving || halted) && (
          <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-line">
            <span key={progress?.total ? "mesure" : "attente"} className={`block h-full rounded-full bg-accent transition-[width] duration-500 ${progress?.total ? "" : "w-full! animate-pulse"}`} style={{ width: `${share * 100}%` }} />
          </span>
        )}
        <span className="mt-0.5 block truncate text-[11px] tabular-nums text-soft">{details.join(" · ") || "\u00a0"}</span>
      </button>
      {open && (
        <section
          aria-label={t("activity.title")}
          className="absolute z-40 overflow-hidden rounded-card border border-line bg-panel shadow-2xl max-md:inset-x-0 max-md:bottom-full max-md:mb-2 md:right-0 md:top-full md:mt-2 md:w-96"
        >
          <header className="flex items-center gap-2 py-2 pl-5 pr-3">
            <h2 className="flex-1 text-sm font-semibold">{t("activity.title")}</h2>
            {canPause ? <RowButton label={t("activity.pauseAll")} icon={Pause} onClick={() => pauseAll(true)} /> : canResume && <RowButton label={t("activity.resumeAll")} icon={Play} onClick={() => pauseAll(false)} />}
            <RowButton label={t("activity.clear")} icon={X} onClick={() => void clear()} />
          </header>
          {(failedJobs.length > 0 || uploads.some((u) => u.status === "error")) && (
            <button onClick={retryAll} className="flex w-full items-center gap-2.5 border-t border-line px-5 py-3 text-left text-xs font-semibold hover:bg-raised">
              <RotateCw className="size-4 shrink-0 text-warn" />
              {t("activity.retryFailed")}
            </button>
          )}
          {conflicts > 1 && (
            <div className="border-t border-line px-5 py-3 text-xs">
              <p className="mb-2 text-soft">{t("upload.forAll", { n: conflicts })}</p>
              <ConflictButtons choose={resolveConflicts} />
            </div>
          )}
          <ul className="max-h-[50dvh] overflow-y-auto border-t border-line">
            {shownJobs.map((j) => <JobRow key={`j${j.id}`} job={j} />)}
            {sorted.slice(0, SHOWN).map((u) => <UploadRow key={u.key} upload={u} single={conflicts === 1} paused={uploadsPaused} />)}
            {sorted.length > SHOWN && <li className="px-5 py-3 text-xs text-soft">{t("activity.others", { n: sorted.length - SHOWN })}</li>}
          </ul>
          {speed?.active && <p className="border-t border-line px-5 py-2 text-xs text-soft">{t("speed.active", { n: speed.limit })}</p>}
          {pageWork && <p className="border-t border-line px-5 py-2 text-xs text-soft">{t("upload.keepOpen")}</p>}
        </section>
      )}
    </div>
  );
}

/** Le bloc est étroit : le nom passe avant la destination, donnée dans le détail. */
const shortTitle = (kind: HistoryEntry["kind"], name: string, count: number) => `${pair(t(`history.${kind}`), name)}${count > 1 ? ` ${t("dialog.more", { n: count - 1 })}` : ""}`;

const placeName = (src: string, dir: string) => (dir === "/" ? sourceName(src) : `${sourceName(src)} · ${baseName(dir)}`);

/** L'archive créée, sinon le premier élément. */
const nameOf = (j: Job) => j.name || baseName(j.paths[0]!);

function jobTitle(j: Job) {
  const title = j.kind === "trash" || j.kind === "delete" ? t(`activity.${j.kind}`) : t(`activity.${j.kind}`, { to: placeName(j.dst, j.dir) });
  return j.paths.length === 1 || j.name ? pair(title, nameOf(j)) : title;
}

const RowButton = ({ label, icon: Icon, onClick }: { label: string; icon: typeof X; onClick: () => void }) => (
  <button onClick={onClick} aria-label={label} title={label} className="rounded-full p-2 text-soft hover:bg-raised hover:text-fg">
    <Icon className="size-4" />
  </button>
);

const ConflictButtons = ({ choose }: { choose: (a: "replace" | "rename" | "skip") => void }) => (
  <div className="flex gap-2 text-xs font-medium">
    <button onClick={() => choose("rename")} className="rounded-full bg-raised px-3 py-2">{t("dialog.keepBoth")}</button>
    <button onClick={() => choose("replace")} className="rounded-full bg-raised px-3 py-2">{t("dialog.replace")}</button>
    <button onClick={() => choose("skip")} className="rounded-full px-3 py-2 text-soft">{t("dialog.skip")}</button>
  </div>
);

function Row({ status, title, details, actions, progress, warn, children }: { status: string; title: string; details: string; actions?: ReactNode; progress?: number; warn?: boolean; children?: ReactNode }) {
  return (
    <li className="px-5 py-3" data-status={status}>
      <div className="flex items-center gap-3">
        {status === "done" ? (
          <Check className="size-4 shrink-0 text-good" />
        ) : ["error", "conflict", "failed", "partial"].includes(status) ? (
          <CircleAlert className="size-4 shrink-0 text-warn" />
        ) : status === "paused" ? (
          <Pause className="size-4 shrink-0 text-soft" />
        ) : (
          <LoaderCircle className={`size-4 shrink-0 text-soft ${status === "sending" || status === "running" ? "animate-spin" : ""}`} />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm">{title}</p>
          <p className="text-xs tabular-nums text-soft">{details}</p>
        </div>
        {actions}
      </div>
      {children}
      {progress !== undefined && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised">
          <div className={`h-full rounded-full transition-[width] ${warn ? "bg-warn" : "bg-accent"}`} style={{ width: `${progress * 100}%` }} />
        </div>
      )}
    </li>
  );
}

function JobRow({ job: j }: { job: Job }) {
  const rate = useRate(j.bytes_done);
  const live = running(j);
  const details = [
    j.paused ? t("activity.paused") : j.waiting && t("activity.waiting"),
    live && (j.state === "running" || j.bytes_done > 0) ? (j.bytes ? `${formatSize(j.bytes_done)} / ${formatSize(j.bytes)}` : j.current) : t(`activity.${j.state === "running" ? "queued" : j.state}`),
    j.files > 0 && t("activity.files", { done: j.files_done, total: j.files }),
    j.skipped > 0 && t("activity.skipped", { n: j.skipped }),
    live && !j.paused && rate > 0 && formatRate(rate),
  ].filter(Boolean);
  const stop = () => isDiskJob(j) ? dropDiskJob(j.id) : void api(`jobs/${j.id}`, { method: "DELETE" }).then(() => client.invalidateQueries({ queryKey: ["jobs"] }), notifyError);
  return (
    <Row
      status={j.paused ? "paused" : j.state}
      title={jobTitle(j)}
      warn={j.waiting}
      details={details.join(" · ")}
      progress={live ? (j.bytes ? Math.min(1, j.bytes_done / j.bytes) : 0) : undefined}
      actions={
        live ? (
          <>
            {pausable(j) && <RowButton label={t(j.paused ? "activity.resume" : "activity.pause")} icon={j.paused ? Play : Pause} onClick={() => pauseJob(j, !j.paused)} />}
            <RowButton label={t("activity.cancel")} icon={X} onClick={stop} />
          </>
        ) : (
          j.locked ? <RowButton label={t("password.enter")} icon={KeyRound} onClick={() => askPassword(j)} />
          : j.state !== "cancelled" && j.errors.length > 0 && <RowButton label={t("pane.retry")} icon={RotateCw} onClick={() => retryJob(j)} />
        )
      }
    >
      {j.errors.length > 0 && (
        <ul className="ml-7 mt-1.5 max-h-24 overflow-y-auto break-words text-xs text-danger">
          {j.errors.map((e, i) => <li key={i}>{deckText(e)}</li>)}
        </ul>
      )}
    </Row>
  );
}

/** Débit lissé, mesuré ici : l'horloge du Deck peut différer. */
function useRate(bytes: number) {
  const last = useRef({ bytes, time: 0, rate: 0 });
  const [rate, setRate] = useState(0);
  useEffect(() => {
    const now = performance.now();
    const l = last.current;
    if (l.time && now - l.time > 300) {
      const current = Math.max(0, bytes - l.bytes) / ((now - l.time) / 1000);
      last.current = { bytes, time: now, rate: l.rate ? l.rate * 0.6 + current * 0.4 : current };
      setRate(last.current.rate);
    } else if (!l.time) last.current = { bytes, time: now, rate: 0 };
  }, [bytes]);
  return rate;
}

function UploadRow({ upload: u, single, paused }: { upload: Upload; single: boolean; paused: boolean }) {
  const halted = paused && isBusy(u);
  const details = {
    waiting: t("upload.waiting"),
    sending: `${formatSize(u.sent)} / ${formatSize(u.size)}`,
    reconnecting: t("upload.reconnecting"),
    conflict: t("upload.exists"),
    done: t(u.relayed ? "upload.relayed" : "upload.done"),
    cancelled: t("upload.cancelled"),
    error: u.error === "unreadable" ? t("upload.unreadable") : errorText(u.error ?? ""),
  }[u.status];
  return (
    <Row
      status={halted ? "paused" : u.status}
      title={u.sub ? `${u.sub}/${u.name}` : u.name}
      details={halted ? `${t("activity.paused")}${u.sent ? ` · ${formatSize(u.sent)} / ${formatSize(u.size)}` : ""}` : details}
      warn={u.status === "reconnecting"}
      progress={u.status === "sending" || u.status === "reconnecting" || (halted && u.sent > 0) ? (u.size ? u.sent / u.size : 1) : undefined}
      actions={
        <>
          {(u.status === "error" || u.status === "cancelled") && <RowButton label={t("pane.retry")} icon={RotateCw} onClick={() => retryUpload(u.key)} />}
          {isBusy(u) && <RowButton label={t("upload.cancel")} icon={X} onClick={() => cancelUpload(u.key)} />}
        </>
      }
    >
      {u.status === "conflict" && single && (
        <div className="mt-2.5">
          <ConflictButtons choose={resolveConflicts} />
        </div>
      )}
    </Row>
  );
}

import { ChevronLeft, ChevronRight, Download, FileAudio, FileImage, FileText, FileVideo, FileX2, LoaderCircle, Music, PencilLine } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type SyntheticEvent } from "react";
import { download, editText, readHead } from "./actions";
import { errorCode, type Entry } from "./api";
import { errorText, formatClock, formatSize, t } from "./i18n";
import { link } from "./link";
import { guard, insideDisk, openLocal } from "./local";
import { mediaKind, previewKind } from "./media";
import { LOCAL } from "./panes";
import { decodeText, MAX_TEXT, wholeChars } from "./text";
import { Button, Dialog, IconButton, Message } from "./ui";

const Pdf = lazy(() => import("./Pdf"));

/** Images, sons, vidéos, PDF et textes dans une fenêtre. Les flèches passent au suivant du dossier. */
export function Preview({ src, list, start, close }: { src: string; list: Entry[]; start: number; close: () => void }) {
  const [at, setAt] = useState(start);
  const [length, setLength] = useState<{ of: Entry; seconds: number }>(); // le lecteur cache la durée après quelques secondes
  const entry = list[at]!;
  const kind = previewKind(entry.name);
  const paper = kind === "pdf" || kind === "text";
  const step = (by: number) => setAt((i) => Math.max(0, Math.min(list.length - 1, i + by)));
  // Même taille d'un fichier à l'autre, pour que les flèches restent sous la souris.
  const onlySound = list.every((e) => mediaKind(e.name) === "audio");
  return (
    <Dialog
      title={entry.name}
      subtitle={[length?.of === entry && formatClock(length.seconds), formatSize(entry.size), list.length > 1 && `${at + 1} / ${list.length}`].filter(Boolean).join(" · ")}
      icon={kind === "audio" ? FileAudio : kind === "video" ? FileVideo : paper ? FileText : FileImage}
      tools={
        <>
          {/* Sur une page de texte, des flèches posées dessus cacheraient la lecture. */}
          {paper && list.length > 1 && (
            <>
              <IconButton label={t("preview.previous")} icon={ChevronLeft} disabled={at === 0} onClick={() => step(-1)} />
              <IconButton label={t("preview.next")} icon={ChevronRight} disabled={at === list.length - 1} onClick={() => step(1)} />
            </>
          )}
          {kind === "text" && entry.size <= MAX_TEXT && (src !== LOCAL || insideDisk(entry.path)) && <IconButton label={t("menu.edit_text")} icon={PencilLine} onClick={() => (close(), editText(src, entry))} />}
          {src !== LOCAL && <IconButton label={t("menu.download")} icon={Download} onClick={() => download({ src, entries: [entry] })} />}
        </>
      }
      size={onlySound ? "md" : "xl"}
      close={close}
      onKeyDown={(e) => {
        // Dans un lecteur, les flèches avancent dans la vidéo.
        if ((e.target as Element).closest("video,audio")) return;
        if (e.key === "ArrowLeft") step(-1);
        if (e.key === "ArrowRight") step(1);
      }}
    >
      {paper ? (
        <div className="relative flex h-[min(74dvh,48rem)] overflow-hidden rounded-2xl bg-ink">
          <Paper key={`${src}:${entry.path}`} src={src} entry={entry} pdf={kind === "pdf"} />
        </div>
      ) : (
        <div className={`relative flex items-center justify-center overflow-hidden rounded-2xl bg-black/85 ${onlySound ? "h-72" : "h-[min(66dvh,40rem)] max-sm:h-[60dvh]"}`}>
          <Media key={`${src}:${entry.path}`} src={src} entry={entry} onLength={(seconds) => setLength({ of: entry, seconds })} />
          {at > 0 && <IconButton label={t("preview.previous")} icon={ChevronLeft} className={`absolute left-2 ${arrow}`} onClick={() => step(-1)} />}
          {at < list.length - 1 && <IconButton label={t("preview.next")} icon={ChevronRight} className={`absolute right-2 ${arrow}`} onClick={() => step(1)} />}
        </div>
      )}
    </Dialog>
  );
}

const arrow = "size-10! bg-black/60 text-white! hover:bg-fill!";

const MAX_READ = 512 << 10; // le début d'un long journal suffit à un aperçu
const MAX_PDF = 200 << 20;

/** Lit le fichier, en entier pour un PDF, sinon seulement son début. */
function Paper({ src, entry, pdf }: { src: string; entry: Entry; pdf: boolean }) {
  const [data, setData] = useState<Uint8Array>();
  const [text, setText] = useState<string>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    const abort = new AbortController();
    if (pdf && entry.size > MAX_PDF) return setProblem(t("preview.big"));
    readHead({ src, path: entry.path }, pdf ? MAX_PDF : MAX_READ, abort.signal)
      .then((read) => {
        if (pdf) setData(read);
        else setText(decodeText(read.length < entry.size ? wholeChars(read) : read).text);
      })
      .catch((e) => !abort.signal.aborted && setProblem(errorText(errorCode(e))));
    return () => abort.abort();
  }, [src, entry.path, entry.size, pdf]);
  const waiting = <LoaderCircle className="m-auto size-9 animate-spin text-accent" />;
  if (problem) {
    return (
      <Message icon={FileX2} title={problem}>
        {src !== LOCAL && <Button tone="accent" className="mt-4" onClick={() => download({ src, entries: [entry] })}>{t("menu.download")}</Button>}
      </Message>
    );
  }
  if (data) return <Suspense fallback={waiting}><Pdf data={data} fail={setProblem} /></Suspense>;
  if (text === undefined) return waiting;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <pre tabIndex={0} autoFocus aria-label={entry.name} className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-words p-4 text-[13px] leading-relaxed outline-none">{text}</pre>
      {entry.size > MAX_READ && <p className="border-t border-line px-4 py-2 text-xs text-soft">{t("preview.cut", { size: formatSize(MAX_READ) })}</p>}
    </div>
  );
}

function Media({ src, entry, onLength }: { src: string; entry: Entry; onLength: (seconds: number) => void }) {
  const kind = mediaKind(entry.name);
  const [url, setUrl] = useState(src === LOCAL ? undefined : link(`preview?${new URLSearchParams({ src, path: entry.path })}`));
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    if (src !== LOCAL) return;
    let made: string | undefined;
    let gone = false;
    guard(openLocal(entry.path)).then(
      (file) => {
        if (!gone) setUrl((made = URL.createObjectURL(file)));
      },
      (e) => setProblem(errorText(errorCode(e))),
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [src, entry.path]);

  if (problem) {
    return (
      <div className="flex px-12 text-white">
        <Message icon={FileX2} title={problem}>
          {src !== LOCAL && <Button tone="accent" className="mt-4" onClick={() => download({ src, entries: [entry] })}>{t("menu.download")}</Button>}
        </Message>
      </div>
    );
  }
  const common = { src: url, onError: () => setProblem(t("preview.unsupported")) };
  const player = { ...common, controls: true, autoPlay: true, onLoadedMetadata: (e: SyntheticEvent<HTMLMediaElement>) => (setReady(true), onLength(e.currentTarget.duration)) };
  return (
    <>
      {!ready && <LoaderCircle className="absolute size-9 animate-spin text-white/70" />}
      {!url ? null : kind === "image" ? (
        <img {...common} alt={entry.name} onLoad={() => setReady(true)} className="max-h-full max-w-full object-contain" />
      ) : kind === "video" ? (
        <video {...player} playsInline className="size-full object-contain" />
      ) : (
        <div className="flex w-full max-w-md flex-col items-center gap-6 px-6">
          <span className="flex size-32 items-center justify-center rounded-[2rem] bg-white/10 text-white">
            <Music className="size-14" strokeWidth={1.5} />
          </span>
          <audio {...player} className="w-full" />
        </div>
      )}
    </>
  );
}

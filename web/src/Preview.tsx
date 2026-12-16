import { ChevronLeft, ChevronRight, Download, FileAudio, FileImage, FileVideo, FileX2, LoaderCircle, Music } from "lucide-react";
import { useEffect, useState } from "react";
import { download } from "./actions";
import { errorCode, type Entry } from "./api";
import { errorText, formatSize, t } from "./i18n";
import { link } from "./link";
import { guard, openLocal } from "./local";
import { mediaKind } from "./media";
import { LOCAL } from "./panes";
import { Button, Dialog, IconButton, Message } from "./ui";

/** Images, sons et vidéos dans une fenêtre. Les flèches passent au suivant du dossier. */
export function Preview({ src, list, start, close }: { src: string; list: Entry[]; start: number; close: () => void }) {
  const [at, setAt] = useState(start);
  const entry = list[at]!;
  const kind = mediaKind(entry.name);
  const step = (by: number) => setAt((i) => Math.max(0, Math.min(list.length - 1, i + by)));
  // Même taille d'un fichier à l'autre, pour que les flèches restent sous la souris.
  const onlySound = list.every((e) => mediaKind(e.name) === "audio");
  return (
    <Dialog
      title={entry.name}
      subtitle={[formatSize(entry.size), list.length > 1 && `${at + 1} / ${list.length}`].filter(Boolean).join(" · ")}
      icon={kind === "audio" ? FileAudio : kind === "video" ? FileVideo : FileImage}
      tools={src !== LOCAL && <IconButton label={t("menu.download")} icon={Download} onClick={() => download({ src, entries: [entry] })} />}
      size={onlySound ? "md" : "xl"}
      close={close}
      onKeyDown={(e) => {
        // Dans un lecteur, les flèches avancent dans la vidéo.
        if ((e.target as Element).closest("video,audio")) return;
        if (e.key === "ArrowLeft") step(-1);
        if (e.key === "ArrowRight") step(1);
      }}
    >
      <div className={`relative flex items-center justify-center overflow-hidden rounded-2xl bg-black/85 ${onlySound ? "h-72" : "h-[min(66dvh,40rem)] max-sm:h-[60dvh]"}`}>
        <Media key={`${src}:${entry.path}`} src={src} entry={entry} />
        {at > 0 && <IconButton label={t("preview.previous")} icon={ChevronLeft} className={`absolute left-2 ${arrow}`} onClick={() => step(-1)} />}
        {at < list.length - 1 && <IconButton label={t("preview.next")} icon={ChevronRight} className={`absolute right-2 ${arrow}`} onClick={() => step(1)} />}
      </div>
    </Dialog>
  );
}

const arrow = "size-10! bg-black/60 text-white! hover:bg-fill!";

function Media({ src, entry }: { src: string; entry: Entry }) {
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
  const player = { ...common, controls: true, autoPlay: true, onLoadedMetadata: () => setReady(true) };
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

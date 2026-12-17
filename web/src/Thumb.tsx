import { File, FileArchive, FileAudio, FileImage, FileText, FileVideo, Folder, Play, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Entry } from "./api";
import { formatClock } from "./i18n";
import { link } from "./link";
import { openLocal } from "./local";
import { isPacked, mediaKind } from "./media";
import { DECK, LOCAL } from "./panes";

const kinds: [(name: string) => boolean, LucideIcon, string][] = [
  [(n) => mediaKind(n) === "image", FileImage, "text-pink-500"],
  [(n) => mediaKind(n) === "video" || /\.avi$/i.test(n), FileVideo, "text-violet-500"],
  [(n) => mediaKind(n) === "audio", FileAudio, "text-emerald-500"],
  [isPacked, FileArchive, "text-amber-500"],
  [(n) => /\.(txt|md|json|ya?ml|ini|cfg|conf|log|sh|xml|vdf|acf)$/i.test(n), FileText, "text-soft"],
];

const address = (route: string, src: string, e: Entry) => link(`${route}?${new URLSearchParams({ src, path: e.path, v: `${e.modified}-${e.size}` })}`);
const MAX_LOCAL = 40 << 20;

/** Ce que la vignette doit charger, ou rien si l'icône suffit. */
function pictureOf(src: string, e: Entry, big: boolean): { kind: "image" | "video"; url?: string } | undefined {
  const kind = e.dir || e.broken || !e.size ? undefined : mediaKind(e.name);
  if (kind === "image") {
    if (src === LOCAL) return e.size <= MAX_LOCAL ? { kind } : undefined;
    // Le Deck réduit les formats courants ; les autres sont légers ou illisibles pour lui.
    if (!/\.(svg|ico|avif)$/i.test(e.name)) return { kind, url: address("thumb", src, e) };
    return e.size <= 3 << 20 ? { kind, url: address("preview", src, e) } : undefined;
  }
  // Une image de la vidéo, seulement en grand : le navigateur doit en lire le début.
  if (kind === "video" && big && (src === DECK || src === LOCAL)) return { kind, url: src === LOCAL ? undefined : address("preview", src, e) };
  return undefined;
}

/** Icône du type de fichier, remplacée par son contenu pour les images et les vidéos. */
export function Thumb({ src, entry, big = false, seconds }: { src: string; entry: Entry; big?: boolean; /** Durée déjà connue d'une vidéo. */ seconds?: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [made, setMade] = useState<string>();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [measured, setMeasured] = useState<number>();
  const picture = pictureOf(src, entry, big);
  const wanted = !!picture && !failed;
  const fromDisk = wanted && visible && !picture.url;
  const version = `${entry.path}:${entry.modified}:${entry.size}`;

  useEffect(() => {
    setReady(false);
    setFailed(false);
    setMeasured(undefined);
  }, [version]);
  useEffect(() => {
    if (!wanted || visible) return;
    const watch = new IntersectionObserver((seen) => seen.some((s) => s.isIntersecting) && setVisible(true), { rootMargin: "150px" });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, [wanted, visible]);
  useEffect(() => {
    if (!fromDisk) return;
    let url: string | undefined;
    let gone = false;
    openLocal(entry.path).then(
      (file) => {
        if (!gone) setMade((url = URL.createObjectURL(file)));
      },
      () => setFailed(true),
    );
    return () => {
      gone = true;
      setMade(undefined);
      if (url) URL.revokeObjectURL(url);
    };
  }, [fromDisk, version]);

  const [, Icon, color] = entry.dir ? [null, Folder, "text-accent"] : (kinds.find(([test]) => test(entry.name)) ?? [null, File, "text-soft"]);
  const url = picture?.url ?? made;
  const time = formatClock(seconds ?? measured);
  const style = `absolute inset-0 size-full ${big && picture?.kind === "image" ? "object-contain" : "object-cover"} transition-opacity ${ready ? "" : "opacity-0"}`;
  return (
    <span ref={box} data-thumb={ready && wanted ? "ready" : undefined} className={`relative flex shrink-0 items-center justify-center overflow-hidden ${big ? "aspect-[4/3] w-full rounded-2xl bg-ink/50" : "size-9 rounded-lg small:size-7"}`}>
      {!(wanted && ready) && <Icon className={`${big ? "size-12 small:size-9" : "size-5 small:size-4"} ${color}`} strokeWidth={big ? 1.4 : 2} {...(entry.dir && { fill: "currentColor", fillOpacity: 0.2 })} />}
      {wanted && visible && url && (picture.kind === "image" ? (
        <img src={url} alt="" decoding="async" draggable={false} onLoad={() => setReady(true)} onError={() => setFailed(true)} className={style} />
      ) : (
        <video src={`${url}#t=1`} muted playsInline preload="metadata" onLoadedMetadata={(e) => setMeasured(e.currentTarget.duration)} onLoadedData={() => setReady(true)} onError={() => setFailed(true)} className={`pointer-events-none ${style}`} />
      ))}
      {big && time && (
        <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white small:bottom-1 small:right-1 small:px-1.5">
          <Play className="size-2.5 fill-current" /> {time}
        </span>
      )}
    </span>
  );
}

import { isText } from "./text";

/** Fichiers que le navigateur sait montrer ou jouer. Même liste que « previews » côté Deck. */
export function mediaKind(name: string): "image" | "video" | "audio" | undefined {
  if (/\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i.test(name)) return "image";
  if (/\.(mp4|m4v|mov|webm|mkv|ogv)$/i.test(name)) return "video";
  if (/\.(mp3|flac|ogg|oga|opus|wav|m4a|aac)$/i.test(name)) return "audio";
  return undefined;
}

/** Ce que l'aperçu sait montrer : un média, un PDF ou le début d'un texte. */
export const previewKind = (name: string) => mediaKind(name) ?? (/\.pdf$/i.test(name) ? "pdf" : isText(name) ? "text" : undefined);

const archive = /^(.+?)(?:\.part0*1)?\.(?:zip|rar|7z|tar|tar\.(?:gz|xz|bz2|zst)|tgz|txz|tbz2?|tzst)$/i;

/** Archive que le Deck sait extraire. Pour un RAR en plusieurs parties, seulement la première. */
export const isArchive = (name: string) => archive.test(name) && !/\.part0*(?!1\.)\d+\.rar$/i.test(name);

/** Nom du dossier créé par une extraction, comme côté Deck. */
export const archiveFolder = (name: string) => archive.exec(name)?.[1] ?? name;

/** Script que le Deck sait exécuter, et programme que Steam sait lancer. Mêmes listes que côté Deck. */
export const isScript = (name: string) => /\.(sh|bash|py)$/i.test(name);
export const isProgram = (name: string) => /\.(exe|sh|appimage|x86_64|x86)$/i.test(name);

/** Formats d'archive que le Deck sait créer. */
export const archiveFormats = ["zip", "tar.zst"] as const;

export const isPacked = (name: string) => isArchive(name) || /\.(rar|gz|xz|bz2|zst)$/i.test(name);

/** « MKV », « INI »… Vide sans extension, comme souvent sous Linux. */
export function formatOf(name: string): string {
  const tar = /\.(tar\.\w{2,3})$/i.exec(name);
  if (tar) return tar[1]!.toUpperCase();
  const at = name.lastIndexOf(".");
  const ext = name.slice(at + 1);
  return at > 0 && ext.length <= 8 && !/\s/.test(ext) ? ext.toUpperCase() : "";
}

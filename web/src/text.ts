import { ApiError } from "./api";

/** Texte d'un fichier et tout ce qu'il faut pour le réécrire à l'identique. */
export type Decoded = { text: string; encoding: "utf-8" | "utf-16le" | "utf-16be" | "windows-1252"; bom: boolean; crlf: boolean };

export const MAX_TEXT = 5 * 1024 * 1024;

const names =
  /\.(txt|text|md|markdown|log|json5?|jsonc|ya?ml|ini|inf|cfg|cnf|conf|config|properties|prefs|env|toml|xml|html?|svg|css|jsx?|tsx?|lua|py|sh|bash|zsh|fish|vdf|acf|desktop|service|rules|reg|bat|cmd|ps1|csv|tsv|srt|m3u8?|cue|lst|list|opt|rc|theme|gpl)$/i;

/** L'absence d'extension est courante sous Linux. */
export const isText = (name: string) => names.test(name) || !/[^.].*\./.test(name);

/** Fichier que l'on ouvre d'office dans l'éditeur. */
export const looksText = (e: { name: string; size: number }) => e.size <= MAX_TEXT && isText(e.name);

/** Fichier que l'on peut essayer d'ouvrir : exclut ce qui n'est sûrement pas du texte. */
export const maybeText = (e: { name: string; size: number }) =>
  e.size <= MAX_TEXT && !/\.(png|jpe?g|gif|webp|avif|bmp|ico|mp[34]|mkv|webm|avi|mov|flac|ogg|opus|wav|m4a|zip|7z|rar|tar|gz|xz|zst|exe|dll|so|iso|pdf|appimage|pak|bin)$/i.test(e.name);

const notText = () => new ApiError("not_text", 0);

export function decodeText(bytes: Uint8Array): Decoded {
  const [a, b, c] = bytes;
  let encoding: Decoded["encoding"] = "utf-8";
  let skip = 0;
  if (a === 0xff && b === 0xfe) [encoding, skip] = ["utf-16le", 2];
  else if (a === 0xfe && b === 0xff) [encoding, skip] = ["utf-16be", 2];
  else if (a === 0xef && b === 0xbb && c === 0xbf) skip = 3;
  const body = bytes.subarray(skip);
  if (!encoding.startsWith("utf-16") && body.includes(0)) throw notText();
  const read = (name: string) => new TextDecoder(name, { fatal: true, ignoreBOM: true }).decode(body);
  let raw: string;
  try {
    raw = read(encoding);
  } catch {
    if (skip) throw notText();
    // Ancien encodage de Windows, encore courant dans les fichiers .ini.
    encoding = "windows-1252";
    raw = read(encoding);
    const odd = raw.match(/[\x01-\x08\x0e-\x1f]/g)?.length ?? 0;
    if (odd > raw.length / 100) throw notText();
  }
  // Fins de ligne mélangées : elles sont laissées telles quelles.
  const crlf = raw.includes("\r\n") && !/\r(?!\n)|(^|[^\r])\n/.test(raw);
  return { text: crlf ? raw.replaceAll("\r\n", "\n") : raw, encoding, bom: skip > 0, crlf };
}

/** Retire le caractère coupé en deux à la fin d'une lecture partielle. */
export function wholeChars(bytes: Uint8Array): Uint8Array {
  const [a, b] = bytes;
  let end = bytes.length;
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) {
    end -= end % 2;
    const high = bytes[a === 0xff ? end - 1 : end - 2] ?? 0;
    return bytes.subarray(0, high >= 0xd8 && high < 0xdc ? end - 2 : end);
  }
  let start = end - 1;
  while (start > end - 4 && start > 0 && (bytes[start]! & 0xc0) === 0x80) start--;
  return bytes.subarray(0, bytes[start]! >= 0xc0 ? start : end);
}

let legacy: Map<string, number> | undefined;

export function encodeText(text: string, { encoding, bom, crlf }: Omit<Decoded, "text">): Uint8Array<ArrayBuffer> {
  const raw = crlf ? text.replaceAll("\n", "\r\n") : text;
  if (encoding === "utf-8") {
    const body = new TextEncoder().encode(raw);
    return concat(bom ? [0xef, 0xbb, 0xbf] : [], body);
  }
  if (encoding === "windows-1252") {
    legacy ??= new Map(Array.from(new TextDecoder(encoding).decode(Uint8Array.from({ length: 256 }, (_, i) => i)), (ch, i) => [ch, i]));
    return Uint8Array.from(raw, (ch) => {
      const byte = legacy!.get(ch);
      if (byte === undefined) throw new ApiError("bad_char", 0, { char: ch });
      return byte;
    });
  }
  const out = new DataView(new ArrayBuffer(raw.length * 2));
  for (let i = 0; i < raw.length; i++) out.setUint16(i * 2, raw.charCodeAt(i), encoding === "utf-16le");
  return concat(bom ? (encoding === "utf-16le" ? [0xff, 0xfe] : [0xfe, 0xff]) : [], new Uint8Array(out.buffer));
}

function concat(head: number[], body: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

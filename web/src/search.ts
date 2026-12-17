import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, type Entry } from "./api";
import { link } from "./link";

type Found = { entries: Entry[]; more: boolean; unread: number };
type Line = Entry | { done: true; more: boolean; unread: number };

/** Lit une longue réponse du Deck ligne par ligne. Vrai rendu par `take` : c'était la dernière. */
export async function readLines(path: string, signal: AbortSignal, take: (line: unknown) => boolean) {
  const response = await fetch(link(path), { signal, headers: { "X-DeckDrop": "1" } }).catch((e) => {
    throw signal.aborted ? e : new ApiError("unreachable", 0);
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(String(body.error ?? "unknown"), response.status, body);
  }
  const reader = response.body.getReader();
  const text = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read().catch((e) => {
      throw signal.aborted ? e : new ApiError("unreachable", 0);
    });
    rest += text.decode(value, { stream: !done });
    const lines = rest.split("\n");
    rest = lines.pop()!;
    for (const raw of lines) if (take(JSON.parse(raw))) return;
    if (done) throw new ApiError("interrupted", 0); // sans dernière ligne, la liste est incomplète
  }
}

/** Les résultats s'affichent pendant la recherche. */
async function search(query: URLSearchParams, signal: AbortSignal, show: (entries: Entry[]) => void): Promise<Found> {
  const found: Found = { entries: [], more: false, unread: 0 };
  let shown = 0;
  await readLines(`search?${query}`, signal, (raw) => {
    const line = raw as Line;
    if ("done" in line) return Object.assign(found, { more: line.more, unread: line.unread }), true;
    found.entries.push(line);
    if (performance.now() - shown > 200) {
      shown = performance.now();
      show([...found.entries]);
    }
    return false;
  });
  return found;
}

/** Recherche dans un dossier et ses sous-dossiers, relancée un court instant après la frappe. */
export function useSearch(src: string, path: string, typed: string, hidden: boolean, enabled: boolean) {
  const [words, setWords] = useState("");
  const [live, setLive] = useState<{ key: string; entries: Entry[] }>();
  const wanted = enabled ? typed.trim() : "";
  useEffect(() => {
    const timer = setTimeout(() => setWords(wanted), wanted ? 350 : 0);
    return () => clearTimeout(timer);
  }, [wanted]);
  const query = new URLSearchParams({ src, path, q: words, hidden: hidden ? "1" : "0" });
  const key = query.toString();
  const result = useQuery({
    queryKey: ["files", src, "recherche", key],
    queryFn: ({ signal }) => search(query, signal, (entries) => setLive({ key, entries })),
    enabled: enabled && !!words,
    retry: false,
    gcTime: 30_000,
  });
  const waiting = wanted !== words;
  return {
    entries: waiting || !words ? [] : (result.data?.entries ?? (live?.key === key ? live.entries : [])),
    busy: waiting || result.isFetching,
    more: !waiting && !!result.data?.more,
    unread: waiting ? 0 : (result.data?.unread ?? 0),
    error: waiting ? null : result.error,
  };
}

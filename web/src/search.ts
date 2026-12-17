import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, type Entry } from "./api";
import { link } from "./link";

type Found = { entries: Entry[]; more: boolean; unread: number };
type Line = Entry | { done: true; more: boolean; unread: number };

/** Lit la réponse ligne par ligne : les résultats s'affichent pendant la recherche. */
async function search(query: URLSearchParams, signal: AbortSignal, show: (entries: Entry[]) => void): Promise<Found> {
  const response = await fetch(link(`search?${query}`), { signal, headers: { "X-DeckDrop": "1" } }).catch((e) => {
    throw signal.aborted ? e : new ApiError("unreachable", 0);
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(String(body.error ?? "unknown"), response.status, body);
  }
  const reader = response.body.getReader();
  const text = new TextDecoder();
  const entries: Entry[] = [];
  let rest = "";
  let shown = 0;
  for (;;) {
    const { done, value } = await reader.read().catch((e) => {
      throw signal.aborted ? e : new ApiError("unreachable", 0);
    });
    rest += text.decode(value, { stream: !done });
    const lines = rest.split("\n");
    rest = lines.pop()!;
    for (const raw of lines) {
      const line = JSON.parse(raw) as Line;
      if ("done" in line) return { entries, more: line.more, unread: line.unread };
      entries.push(line);
    }
    if (done) throw new ApiError("interrupted", 0); // sans dernière ligne, la liste est incomplète
    if (performance.now() - shown > 200) {
      shown = performance.now();
      show([...entries]);
    }
  }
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

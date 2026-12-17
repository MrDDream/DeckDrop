import { QueryClient, useQuery } from "@tanstack/react-query";
import { api, ApiError, post, type Favorite, type Place, type Remote, type Session } from "./api";
import { readStorage, writeStorage } from "./store";

export const client = new QueryClient({
  defaultOptions: {
    queries: {
      // En HTTP local, « hors ligne » pour le navigateur ne dit rien du Deck.
      networkMode: "always",
      retry: (count, e) => count < 2 && e instanceof ApiError && e.status === 0,
      retryDelay: 800,
    },
    mutations: { networkMode: "always" },
  },
});

export const usePlaces = () => useQuery({ queryKey: ["places"], queryFn: () => api<Place[]>("places"), refetchInterval: 30_000 });
export const places = () => client.getQueryData<Place[]>(["places"]) ?? [];

/*
 * Favoris et serveurs. Selon l'option du plugin, ils sont sur le Deck, communs à tous les
 * appareils, ou dans ce navigateur. Dans ce second cas, un serveur est gardé « scellé » :
 * seul le Deck sait relire son mot de passe.
 */

export const inBrowser = () => client.getQueryData<Session>(["session"])?.storage === "browser";

type Kept = Remote & { sealed: string };
const keptRemotes = () => readStorage("serveurs") as Kept[] | null;

async function loadRemotes(): Promise<Remote[]> {
  if (!inBrowser()) return api<Remote[]>("remotes");
  const kept = keptRemotes();
  if (kept) return post<Kept[]>("remotes/restore", { sealed: kept.map((r) => r.sealed) });
  // Première ouverture dans ce mode : on part de ce que le plugin connaissait.
  const list = await api<Kept[]>("remotes");
  writeStorage("serveurs", list);
  return list;
}

async function loadFavorites(): Promise<Favorite[]> {
  const kept = inBrowser() ? (readStorage("favoris") as Favorite[] | null) : null;
  if (kept) return kept;
  const list = await api<Favorite[]>("favorites");
  if (inBrowser()) writeStorage("favoris", list);
  return list;
}

export const useRemotes = () => useQuery({ queryKey: ["remotes"], queryFn: loadRemotes });
export const remotes = () => client.getQueryData<Remote[]>(["remotes"]) ?? [];
export const useFavorites = () => useQuery({ queryKey: ["favorites"], queryFn: loadFavorites });
export const favorites = () => client.getQueryData<Favorite[]>(["favorites"]) ?? [];

export async function saveRemote(config: object): Promise<Remote> {
  const saved = await post<Remote>("remotes", config);
  if (inBrowser()) writeStorage("serveurs", [...(keptRemotes() ?? []).filter((r) => r.id !== saved.id), saved]);
  await client.invalidateQueries({ queryKey: ["remotes"] });
  return saved;
}

export async function dropRemote(id: string) {
  await api(`remotes/${id}`, { method: "DELETE" });
  if (inBrowser()) {
    writeStorage("serveurs", (keptRemotes() ?? []).filter((r) => r.id !== id));
    writeStorage("favoris", favorites().filter((f) => f.src !== id));
  }
  for (const key of ["remotes", "favorites"]) void client.invalidateQueries({ queryKey: [key] });
}

export async function starFavorite(f: Favorite, on: boolean) {
  let list: Favorite[];
  if (inBrowser()) {
    const same = (x: Favorite) => x.src === f.src && x.path === f.path;
    const all = favorites();
    if (!on) list = all.filter((x) => !same(x));
    else list = all.some(same) ? all.map((x) => (same(x) ? f : x)) : [...all, f];
    writeStorage("favoris", list);
  } else list = await post<Favorite[]>("favorites", { ...f, on });
  client.setQueryData(["favorites"], list);
}

/**
 * Fait suivre les favoris d'un élément déplacé ou renommé. Le Deck s'en charge pour les
 * siens ; ceux de ce navigateur ne sont connus que d'ici.
 */
export function moveFavorites(src: string, from: string, dst: string, to: string) {
  if (!inBrowser()) return void client.invalidateQueries({ queryKey: ["favorites"] });
  const inside = (f: Favorite) => f.src === src && (f.path === from || f.path.startsWith(`${from}/`));
  const all = favorites();
  if (!all.some(inside)) return;
  const list = all.map((f) => (inside(f) ? { ...f, src: dst, path: to + f.path.slice(from.length) } : f));
  writeStorage("favoris", list);
  client.setQueryData(["favorites"], list);
}

/** Après une modification : tout ce qui décrit le contenu des disques est à relire. */
export function refreshAll() {
  for (const key of ["files", "trash", "games", "screenshots", "system", "usage", "duplicates"]) void client.invalidateQueries({ queryKey: [key] });
}

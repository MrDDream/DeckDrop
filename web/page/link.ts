// Remplace `src/link.ts` : une image doit avoir une adresse tout de suite, sans serveur.
// Sans import, car toute l'interface en dépend : le faux serveur se présente lui-même.

type Content = Blob | string | undefined;
let find: (route: string, query: URLSearchParams) => Content = () => undefined;
export const provide = (source: typeof find) => void (find = source);

const made = new WeakMap<Blob, string>();

export function link(path: string): string {
  const [route = "", query] = path.split("?");
  if (!/^(preview|thumb)$|\/(cover|icon)$/.test(route)) return `/api/${path}`;
  const data = find(route, new URLSearchParams(query));
  if (typeof data === "string") return data;
  if (!data) return "data:,"; // sans contenu : l'interface montre son icône
  let url = made.get(data);
  if (!url) made.set(data, (url = URL.createObjectURL(data)));
  return url;
}

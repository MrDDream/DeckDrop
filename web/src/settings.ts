import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "./api";
import { client, inBrowser } from "./client";
import { createStore, readStorage, writeStorage } from "./store";

export type Settings = { theme: "system" | "dark" | "light"; lang: "auto" | "fr" | "en"; hidden: boolean };

const defaults: Settings = {
  theme: "system",
  lang: "auto",
  hidden: true,
};

// Chaque lieu de stockage a sa copie dans le navigateur : en changer n'efface rien.
// Elle sert aussi au démarrage, pour éviter un éclair de la mauvaise couleur.
let onDeck = readStorage("stockage") !== "browser";
const copy = (deck: boolean) => (deck ? "reglages" : "reglages-navigateur");
// Seuls les choix faits par l'utilisateur sont gardés.
const chosen = (deck = onDeck) => (readStorage(copy(deck)) as Partial<Settings> | null) ?? {};
const store = createStore<Settings>({ ...defaults, ...chosen() });
const prefersLight = matchMedia("(prefers-color-scheme: light)");

export const settings = store.get;
export const useSettings = store.use;

/** Taille des vignettes, jaquettes et lignes. Elle dépend de l'écran : chaque appareil garde la sienne. */
export type Size = "small" | "normal" | "large";
const kept = readStorage("taille") as Size;
const sizes = createStore<Size>(["small", "large"].includes(kept) ? kept : "normal");
export const useSize = sizes.use;
export function changeSize(size: Size) {
  sizes.set(size);
  writeStorage("taille", size);
  applySettings();
}

/** Menu de gauche entier, ou réduit à ses icônes, sur un écran large. Lui aussi dépend de l'appareil. */
const side = createStore(readStorage("menu") !== false);
export const useSide = side.use;
export function toggleSide() {
  side.set(!side.get());
  writeStorage("menu", side.get());
}

/** Langue affichée. « auto » suit l'appareil : français, sinon anglais. */
export function language(): "fr" | "en" {
  const { lang } = store.get();
  return lang !== "auto" ? lang : navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en";
}

function adopt(choices: Partial<Settings>) {
  writeStorage(copy(onDeck), choices);
  store.set({ ...defaults, ...choices });
  applySettings();
}

const send = (choices: Partial<Settings>) => {
  client.setQueryData(["preferences"], choices);
  // Sans réponse du Deck, le choix vaut quand même pour cet appareil.
  void api("preferences", { method: "PUT", json: choices }).catch(() => {});
};

export function changeSettings(change: Partial<Settings>) {
  adopt({ ...chosen(), ...change });
  if (!inBrowser()) send(chosen());
}

/** Reprend les réglages gardés par le plugin. S'il les laisse au navigateur, seulement à la première visite. */
export function useSharedSettings(shared: boolean) {
  const first = !Object.keys(chosen(shared)).length;
  const { data } = useQuery({ queryKey: ["preferences"], queryFn: () => api<Partial<Settings>>("preferences"), enabled: shared || first });
  useEffect(() => {
    if (onDeck !== shared) {
      onDeck = shared;
      writeStorage("stockage", shared ? "deck" : "browser");
      if (!first) adopt(chosen());
    }
    if (!data || (!shared && !first)) return;
    if (Object.keys(data).length) adopt(data);
    else if (shared && !first) send(chosen());
  }, [shared, data]);
}

export function applySettings() {
  const { theme } = store.get();
  const light = theme === "light" || (theme === "system" && prefersLight.matches);
  const root = document.documentElement;
  root.dataset.theme = light ? "light" : "dark";
  root.dataset.size = sizes.get();
  root.lang = language();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#ffffff" : "#141517");
}

prefersLight.addEventListener("change", applySettings);

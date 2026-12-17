import type { Entry, Game, HistoryEntry } from "../src/api";
import { language } from "../src/settings";
import film from "../../scripts/demo.webm?url";
import { landscape, melody } from "./art";
import { pdf } from "./pdf";

// Faux disques, en mémoire seulement. Les gros fichiers n'ont qu'une taille annoncée.

export type Node = {
  dir: boolean;
  size: number;
  modified: number;
  mode?: number;
  /** Contenu réel, ou l'adresse d'un fichier publié avec la démo. */
  data?: Blob | string;
  /** Ce que montre l'aperçu d'un fichier trop gros pour être inclus. */
  shown?: string;
  /** Ce qu'une extraction fait apparaître. */
  inside?: Record<string, string | number>;
};

export class Refusal extends Error {
  constructor(readonly status: number, readonly code: string, readonly body: Record<string, unknown> = {}) {
    super(code);
  }
}

export const say = (fr: string, en: string) => (language() === "fr" ? fr : en);
export const parent = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
export const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const join = (dir: string, name: string) => (name ? `${dir === "/" ? "" : dir}/${name}` : dir);

/** Droits d'un élément, écrits comme « ls ». */
export const modeOf = (n: Node) => n.mode ?? (n.dir ? 0o755 : 0o644);
const rights = (n: Node) => (n.dir ? "d" : "-") + [...modeOf(n).toString(2).padStart(9, "0")].map((on, i) => (on === "1" ? "rwx"[i % 3] : "-")).join("");

export class Disk {
  readonly nodes = new Map<string, Node>([["/", { dir: true, size: 0, modified: Date.now() }]]);

  get(path: string): Node {
    const node = this.nodes.get(path);
    if (!node) throw new Refusal(404, "not_found");
    return node;
  }
  folder(path: string) {
    if (!this.get(path).dir) throw new Refusal(400, "not_dir");
  }
  /** Pose un élément et crée les dossiers qui manquent. */
  put(path: string, node: Node) {
    for (let up = parent(path); !this.nodes.has(up); up = parent(up)) this.nodes.set(up, { dir: true, size: 0, modified: node.modified });
    this.nodes.set(path, node);
  }
  /** L'élément et tout ce qu'il contient, le dossier avant son contenu. */
  tree(path: string): [string, Node][] {
    this.get(path);
    const prefix = path === "/" ? "/" : `${path}/`;
    return [...this.nodes].filter(([p]) => p === path || p.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
  }
  list(dir: string): Entry[] {
    this.folder(dir);
    return [...this.nodes].filter(([p]) => p !== "/" && parent(p) === dir).map(([path, n]) => ({
      name: base(path), path, dir: n.dir, size: n.size, modified: new Date(n.modified).toISOString(), mode: rights(n),
    }));
  }
  remove(path: string): [string, Node][] {
    const gone = this.tree(path);
    for (const [p] of gone) this.nodes.delete(p);
    return gone;
  }
  move(from: string, to: string) {
    for (const [p, n] of this.remove(from)) this.put(to + p.slice(from.length), n);
  }
  weigh(path: string) {
    const files = this.tree(path).filter(([, n]) => !n.dir);
    return { bytes: files.reduce((sum, [, n]) => sum + n.size, 0), files: files.length };
  }
}

const [MB, GB] = [1 << 20, 1 << 30];
export const HOME = "/home/deck";
export const STEAM = `${HOME}/.local/share/Steam/steamapps`;
export const CARD = `/run/media/deck/${say("CarteSD", "SDCard")}`;
export const NAS = "nas";
export const NAS_START = say("/partage/Maison", "/shared/Home");

export const disks = new Map([["deck", new Disk()], [NAS, new Disk()]]);
const [deck, nas] = [disks.get("deck")!, disks.get(NAS)!];

export const textFile = (text: string): Pick<Node, "size" | "data"> => {
  const data = new Blob([text], { type: "text/plain" });
  return { size: data.size, data };
};
const blob = (data: Blob) => ({ size: data.size, data });

let age = 0;
function add(disk: Disk, path: string, content: string | number | Partial<Node>) {
  const modified = Date.now() - ++age * 31 * 3600e3;
  disk.put(path, { dir: false, size: 0, modified, ...(typeof content === "string" ? textFile(content) : typeof content === "number" ? { size: Math.round(content) } : content) });
}

const downloads = `${HOME}/Downloads`;
const emulators = say("Émulateurs", "Emulators");
add(deck, `${downloads}/${say("À essayer", "Things to try")}.txt`, say(
  `Bienvenue dans la démo de DeckDrop !

Ce Steam Deck est inventé. Tout se passe dans ton navigateur : rien n'est envoyé, et recharger la page remet tout à zéro.

Quelques idées :
- Glisse la sauvegarde complète vers le NAS, puis mets la copie en pause.
- Dépose ici un fichier de ton appareil.
- Fais un clic droit sur un fichier, ou touche les trois points sur téléphone.
- Extrais mods.zip.
- Mets un fichier à la corbeille, puis restaure-le.
- Modifie ce texte et enregistre avec Ctrl S.
- Ouvre l'onglet Jeux et passe-le en liste.
- Clic droit sur un jeu : copie ses sauvegardes, ou change sa jaquette.
- Compare le dossier Captures du Deck avec celui du NAS.
`,
  `Welcome to the DeckDrop demo!

This Steam Deck is made up. Everything happens in your browser: nothing is sent, and reloading the page resets it all.

A few ideas:
- Drag the full backup to the NAS, then pause the copy.
- Drop a file from your own device here.
- Right-click a file, or tap the three dots on a phone.
- Extract mods.zip.
- Move a file to the trash, then restore it.
- Edit this text and save it with Ctrl S.
- Open Games and switch it to a list.
- Right-click a game: back up its saves, or change its cover.
- Compare the Captures folder on the Deck with the one on the NAS.
`));
add(deck, `${downloads}/${say("sauvegarde-complète", "full-backup")}.img`, 700 * MB);
add(deck, `${downloads}/animation.webm`, { size: 214_173, data: film });
add(deck, `${downloads}/${say("mélodie", "melody")}.wav`, blob(melody()));
add(deck, `${downloads}/mods.zip`, { size: 18 * MB, inside: { [say("lisez-moi.txt", "readme.txt")]: "DeckDrop\n", "textures/hd.pak": 17 * MB, "textures/config.ini": "[textures]\nquality=high\n" } });
add(deck, `${downloads}/${say("fond-ecran", "wallpaper")}.png`, blob(landscape(210, 960, 600)));
add(deck, `${downloads}/${emulators}/configuration.ini`, "[video]\nresolution=1280x800\nfullscreen=true\n\n[audio]\nvolume=80\n");
add(deck, `${downloads}/${say("nettoyer-cache", "clean-cache")}.sh`, say(
  "#!/bin/bash\n# Script de démonstration : rien n'est vraiment exécuté.\necho \"Recherche des caches…\"\nsudo rm -rf /var/cache/demo\necho \"Terminé.\"\n",
  "#!/bin/bash\n# Demo script: nothing is really run.\necho \"Looking for caches…\"\nsudo rm -rf /var/cache/demo\necho \"Done.\"\n",
));
add(deck, `${downloads}/${say("Puits sans fond", "Bottomless Well")}/${say("Puits sans fond", "Bottomless Well")}.exe`, 64 * MB);
add(deck, `${HOME}/Desktop/${say("Retour au mode Jeu", "Return to Gaming Mode")}.desktop`, "[Desktop Entry]\nType=Application\n");
add(deck, `${HOME}/Documents/${say("liste de jeux", "game list")}.md`, say("# À finir\n\n- Les Brumes d'Orval\n- Station Polaire 7\n", "# To finish\n\n- Mists of Orval\n- Polar Station 7\n"));
[280, 20, 95, 170, 330, 45].forEach((hue, i) => add(deck, `${HOME}/Pictures/Captures/capture-0${i + 1}.png`, blob(landscape(hue, 640, 400))));
add(deck, `${HOME}/Documents/guide.pdf`, blob(pdf([
  say("Guide de la démo|Ce PDF s'ouvre sans être téléchargé.|Les boutons du bas agrandissent la page.", "Demo guide|This PDF opens without being downloaded.|The buttons below zoom in on the page.").split("|"),
  say("Deuxième page|Les pages se dessinent quand on s'en approche.", "Second page|Pages are drawn as you get near them.").split("|"),
])));
add(deck, `${HOME}/Documents/${say("copie de mods", "copy of mods")}.zip`, { size: 18 * MB, inside: { "textures/hd.pak": 17 * MB } });
add(deck, `${HOME}/Pictures/Captures/clip.webm`, { size: 214_173, data: film });
add(deck, `${HOME}/Emulation/roms/snes/${say("aventure", "adventure")}.sfc`, 2 * MB);
add(deck, `${HOME}/Emulation/saves/${say("aventure", "adventure")}.srm`, 8192);
add(deck, `${HOME}/.bashrc`, "alias ll='ls -la'\n");
add(deck, `${CARD}/${say("Films/Le voyage", "Movies/The Journey")}.mkv`, { size: 1500 * MB, shown: film });
for (const dir of ["/etc", "/tmp", "/usr", "/var"]) deck.put(dir, { dir: true, size: 0, modified: Date.now() - 90 * 86400e3 });

add(nas, `${NAS_START}/${say("Films/Vacances à la mer", "Movies/Holiday by the Sea")}.mkv`, { size: 890 * MB, shown: film });
["2026-06", "2026-08"].forEach((month, i) => [150, 240, 30].forEach((hue, n) => add(nas, `${NAS_START}/Photos/${month}/photo-${n + 1}.png`, blob(landscape(hue + i * 60, 640, 420)))));
// Une partie des captures est déjà sur le NAS : la comparaison montre ce qui manque.
for (const i of [1, 2, 3]) nas.put(`${NAS_START}/Photos/Captures/capture-0${i}.png`, { ...deck.get(`${HOME}/Pictures/Captures/capture-0${i}.png`) });
nas.put(`${NAS_START}/Photos/Captures/capture-04.png`, { dir: false, modified: Date.now() - 60 * 86400e3, ...blob(landscape(200, 320, 200)) });
add(nas, `${NAS_START}/${say("Sauvegardes", "Backups")}/deck-2026-11.tar.gz`, 310 * MB);
add(nas, `${NAS_START}/${say("Musique", "Music")}/${say("répétition", "rehearsal")}.wav`, blob(melody()));
add(nas, `${NAS_START}/${say("lisez-moi", "readme")}.txt`, say("Ce NAS est fictif, comme le reste de la démo.\n", "This NAS is made up, like the rest of the demo.\n"));

/* Jeux inventés : nom, taille en Go, teinte (aucune : jaquette écrite), sur carte, hors Steam. */

const titles: [number, string, number, number | undefined, boolean?, boolean?][] = [
  [9100010, say("Les Brumes d'Orval", "Mists of Orval"), 62, 265], [9100020, say("Turbo Comète", "Turbo Comet"), 18, 12],
  [9100030, say("Petit Potager", "Little Garden"), 2.4, 95], [9100040, say("Néon Samouraï", "Neon Samurai"), 41, 310],
  [9100050, say("Abysses : le Réveil", "Abyss: Awakening"), 74, 195], [9100060, say("Taverne & Dragons", "Tavern & Dragons"), 9.6, 30, true],
  [9100070, say("Station Polaire 7", "Polar Station 7"), 27, undefined, true], [9100080, say("Voltige", "Skybound"), 1.1, 170, true],
  [9200010, say("Rivages", "Shorelines"), 5.2, undefined, false, true], [9200020, say("Le Phare", "The Lighthouse"), 0.8, 220, false, true],
];
const pictures = new Map<string, Blob>();
const covers = new Map<string, number>(); // date de la dernière jaquette choisie
const library = titles.map(([id, name, size, hue, card, outside]) => {
  const dir = name.replace(/[:&]/g, "").replace(/ +/g, " ");
  const install = outside ? `${HOME}/Games/${dir}` : `${card ? `${CARD}/steamapps` : STEAM}/common/${dir}`;
  const prefix = `${STEAM}/compatdata/${id}`;
  add(deck, `${install}/${outside ? dir : "game"}.exe`, 40 * MB);
  add(deck, `${install}/data/textures.pak`, size * GB - 40 * MB);
  add(deck, `${prefix}/pfx/drive_c/users/steamuser/Documents/${dir}/${say("sauvegarde", "save")}.sav`, 40_000);
  if (hue !== undefined) pictures.set(`${id}/cover`, landscape(hue, 300, 450)).set(`${id}/icon`, landscape(hue, 64, 64));
  // Quelques captures d'écran, rangées comme le fait Steam.
  for (let i = 0; i < (hue === undefined ? 0 : (id / 10) % 4); i++) add(deck, `${parent(STEAM)}/userdata/1/760/remote/${id}/screenshots/20261${i}0${1 + (id / 10) % 8}200000_1.png`, { ...blob(landscape(hue! + i * 35, 480, 300)), modified: Date.now() - ((id / 10) % 8 + i * 9) * 86400e3 });
  // Une vidéo enregistrée avec Steam, pour deux jeux.
  if (id === 9100020 || id === 9100050) add(deck, `${parent(STEAM)}/userdata/1/gamerecordings/clips/clip_${id}_20261120_191500.webm`, { size: 214_173, data: film, modified: Date.now() - (id / 10 % 8) * 86400e3 });
  return { id: String(id), name, size: size * GB, outside: !!outside, install, prefix, card: !!card };
});

// Reste d'un jeu désinstallé, pour l'analyse du stockage.
add(deck, `${STEAM}/compatdata/9300010/pfx/drive_c/users/steamuser/Documents/${say("vieille partie", "old game")}.sav`, 1.3 * GB);

export const picture = (id: string, which: string) => pictures.get(`${id}/${which}`);
export const gameAt = (id: string) => library.find((g) => g.id === id);

const originals = new Map(pictures);
/** Sans image, remet celle d'origine. */
export function setCover(id: string, image?: Blob) {
  const key = `${id}/cover`;
  const next = image ?? originals.get(key);
  if (next) pictures.set(key, next);
  else pictures.delete(key);
  covers.set(id, Date.now());
}

/** Jeu ajouté depuis un fichier, comme le ferait Steam. */
export const launches = (path: string) => library.find((g) => g.outside && path.startsWith(`${g.install}/`));
export function addGame(name: string, path: string) {
  const id = `${9400000 + library.length}`;
  library.push({ id, name, size: deck.weigh(parent(path)).bytes, outside: true, install: parent(path), prefix: `${STEAM}/compatdata/${id}`, card: path.startsWith(CARD) });
}

export function games(): Game[] {
  return library.filter((g) => deck.nodes.has(g.install)).map((g, i) => ({
    played: new Date(Date.now() - i * 25 * 3600e3).toISOString(), card: g.card, art: covers.get(g.id), id: g.id, name: g.name, steam: !g.outside, size: Math.round(g.size), wide: false, cover: pictures.has(`${g.id}/cover`), icon: pictures.has(`${g.id}/icon`),
    folders: [
      { id: "install" as const, path: g.install },
      { id: "data" as const, path: `${g.prefix}/pfx/drive_c/users/steamuser` },
      { id: "prefix" as const, path: g.prefix },
    ].filter((f) => deck.nodes.has(f.path)),
  }));
}

export const pastTransfers: HistoryEntry[] = [
  { kind: "copy", name: "Captures", count: 1, src: "deck", dst: NAS, dir: `${NAS_START}/Photos`, state: "done", files: 48, bytes: 96 * MB, millis: 4200, ended: new Date(Date.now() - 3 * 3600e3).toISOString() },
  { kind: "upload", name: "mods.zip", count: 1, src: "local", dst: "deck", dir: downloads, state: "done", files: 1, bytes: 18 * MB, millis: 900, ended: new Date(Date.now() - 26 * 3600e3).toISOString() },
];

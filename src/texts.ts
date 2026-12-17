import { createStore } from "./store";

const fr = {
  running: "Accessible sur ton réseau local",
  stopped: "Arrêtée",
  noNetwork: "Aucun réseau local",
  or: "ou",
  colon: " : ",
  openQr: "Ouvrir avec un QR code",
  qrTitle: "Scanne avec ton téléphone",
  qrHelp: "Le téléphone doit être sur le même réseau Wi-Fi que le Deck.",
  qrOnce: "Ce code sert une seule fois et expire dans 5 minutes.",
  password: "Mot de passe",
  passwordOff: "Tout appareil du réseau peut gérer tes fichiers",
  codeUnknown: "Défini, non affichable",
  newCode: "Nouveau code",
  choose: "Choisir un mot de passe",
  chooseHelp: "6 caractères minimum. Les appareils connectés devront se reconnecter.",
  logoutAll: "Déconnecter les appareils",
  disableTitle: "Désactiver le mot de passe\u00a0?",
  disableText:
    "Tous les appareils de ton réseau pourront voir, modifier et envoyer des fichiers sur le Deck. À réserver à un réseau de confiance.",
  disable: "Désactiver",
  cancel: "Annuler",
  save: "Enregistrer",
  port: "Port",
  portHelp: "Entre 1024 et 65535. L'adresse de l'interface changera.",
  autostart: "Démarrer avec le Deck",
  autostartOn: "DeckDrop est accessible dès l'allumage du Deck",
  autostartOff: "Après chaque allumage, tu actives DeckDrop toi-même",
  awake: "Rester éveillé pendant un transfert",
  awakeHelp: "Vérifie que SteamOS accepte de ne pas se mettre en veille",
  test: "Tester",
  awakeOk: "SteamOS accepte de rester éveillé",
  awakeNo: "Refusé par SteamOS",
  http: "La connexion n'est pas chiffrée (HTTP). Évite les réseaux publics.",
  received: "Fichier reçu",
  receivedMany: "fichiers reçus",
  failed: "DeckDrop : échec",
  passwordOn: "Code à saisir sur chaque appareil",
  chooseShort: "Choisir",
  jobDone: "Transfert terminé",
  jobErrors: "Transfert terminé avec des erreurs",
  files: "fichier(s)",
  settings: "Paramètres",
  lang: "Langue",
  langHelp: "Automatique suit la langue de Steam. La page web a son propre choix.",
  auto: "Auto",
  apply: "Appliquer",
  toBrowser: "Garder les réglages dans chaque navigateur\u00a0?",
  toBrowserText:
    "Rien n'est supprimé du plugin. À sa première visite, chaque navigateur part d'une copie de tes favoris, serveurs et réglages, puis garde les siens. Ses changements ne reviendront pas sur le Deck.",
  toDeck: "Reprendre les réglages du Deck\u00a0?",
  toDeckText:
    "Tu retrouveras les favoris, serveurs et réglages gardés par le plugin. Ceux des navigateurs ne sont ni copiés ni supprimés : tu les retrouveras en choisissant à nouveau «\u00a0Navigateur\u00a0».",
  change: "Changer",
  storage: "Où garder tes réglages web\u00a0?",
  storageWhat: "Favoris, serveurs et apparence de la page",
  onDeck: "Sur le Deck",
  inBrowser: "Navigateur",
  onDeckHelp: "Tu retrouves les mêmes sur ton PC, ton téléphone et tes autres appareils.",
  inBrowserHelp: "Chaque navigateur a les siens. Ils sont perdus si tu effaces ses données.",
  update: "Mise à jour disponible",
  updateNow: "Mettre à jour",
  updateOld: "Mets d'abord Decky Loader à jour",
  scripts: "Exécuter des scripts",
  scriptsOn: "La page web peut lancer les scripts du Deck",
  scriptsOff: "La page web ne peut lancer aucun script",
  scriptsLocked: "Active d'abord le mot de passe de DeckDrop",
  scriptsTitle: "Autoriser les scripts\u00a0?",
  scriptsText:
    "Toute personne connectée à DeckDrop pourra lancer un script sur ce Deck, donc lire, modifier ou supprimer tous tes fichiers. Garde ton mot de passe pour toi.",
  allow: "Autoriser",
  steamAdded: "Ajouté à Steam",
  kinds: { copy: "Copie", move: "Déplacement", sync: "Synchronisation", extract: "Extraction", compress: "Compression", trash: "Mise à la corbeille", delete: "Suppression" },
  pause: "Pause",
  resume: "Reprendre",
  paused: "En pause",
  waiting: "En attente du serveur",
  queued: "En file d'attente",
  preparing: "Préparation…",
};

const en: typeof fr = {
  running: "Available on your local network",
  stopped: "Stopped",
  noNetwork: "No local network",
  or: "or",
  colon: ": ",
  openQr: "Open with a QR code",
  qrTitle: "Scan with your phone",
  qrHelp: "The phone must be on the same Wi-Fi network as the Deck.",
  qrOnce: "This code works once and expires in 5 minutes.",
  password: "Password",
  passwordOff: "Any device on the network can manage your files",
  codeUnknown: "Set, cannot be shown",
  newCode: "New code",
  choose: "Choose a password",
  chooseHelp: "At least 6 characters. Connected devices will have to log in again.",
  logoutAll: "Log out all devices",
  disableTitle: "Turn off the password?",
  disableText: "Every device on your network will be able to view, change and upload files on the Deck. Only do this on a trusted network.",
  disable: "Turn off",
  cancel: "Cancel",
  save: "Save",
  port: "Port",
  portHelp: "Between 1024 and 65535. The interface address will change.",
  autostart: "Start with the Deck",
  autostartOn: "DeckDrop is available as soon as the Deck is on",
  autostartOff: "You switch DeckDrop on yourself each time the Deck starts",
  awake: "Stay awake during a transfer",
  awakeHelp: "Checks that SteamOS agrees not to go to sleep",
  test: "Test",
  awakeOk: "SteamOS agrees to stay awake",
  awakeNo: "Denied by SteamOS",
  http: "The connection is not encrypted (HTTP). Avoid public networks.",
  received: "File received",
  receivedMany: "files received",
  failed: "DeckDrop: failed",
  passwordOn: "Code to enter on each device",
  chooseShort: "Choose",
  jobDone: "Transfer finished",
  jobErrors: "Transfer finished with errors",
  files: "file(s)",
  settings: "Settings",
  lang: "Language",
  langHelp: "Auto follows Steam's language. The web page has its own choice.",
  auto: "Auto",
  apply: "Apply",
  toBrowser: "Keep settings in each browser?",
  toBrowserText:
    "Nothing is deleted from the plugin. On its first visit, each browser starts from a copy of your favorites, servers and settings, then keeps its own. Its changes will not come back to the Deck.",
  toDeck: "Go back to the Deck's settings?",
  toDeckText:
    "You will get back the favorites, servers and settings kept by the plugin. Those in browsers are neither copied nor deleted: you will find them again by choosing “Browser”.",
  change: "Change",
  storage: "Where to keep your web settings?",
  storageWhat: "Favorites, servers and page appearance",
  onDeck: "On the Deck",
  inBrowser: "Browser",
  onDeckHelp: "The same ones on your PC, phone and other devices.",
  inBrowserHelp: "Each browser has its own. They are lost if you clear its data.",
  update: "Update available",
  updateNow: "Update",
  updateOld: "Update Decky Loader first",
  scripts: "Run scripts",
  scriptsOn: "The web page can run scripts on the Deck",
  scriptsOff: "The web page cannot run any script",
  scriptsLocked: "Turn on the DeckDrop password first",
  scriptsTitle: "Allow scripts?",
  scriptsText:
    "Anyone connected to DeckDrop will be able to run a script on this Deck, and so read, change or delete all your files. Keep your password to yourself.",
  allow: "Allow",
  steamAdded: "Added to Steam",
  kinds: { copy: "Copying", move: "Moving", sync: "Syncing", extract: "Extracting", compress: "Compressing", trash: "Moving to trash", delete: "Deleting" },
  pause: "Pause",
  resume: "Resume",
  paused: "Paused",
  waiting: "Waiting for the server",
  queued: "Queued",
  preparing: "Preparing…",
};

export type Lang = "auto" | "fr" | "en";
const KEY = "deckdrop.lang";

const steamLanguage = () => window.LocalizationManager?.m_rgLocalesToUse?.[0] ?? navigator.language;

export const lang = createStore<Lang>((["fr", "en"] as const).find((l) => l === localStorage.getItem(KEY)) ?? "auto");

export function changeLang(next: Lang) {
  localStorage.setItem(KEY, next);
  lang.set(next);
}

const french = () => (lang.get() === "auto" ? steamLanguage().toLowerCase().startsWith("fr") : lang.get() === "fr");

/** Textes dans la langue actuelle, à relire à chaque usage. */
export const texts = () => (french() ? fr : en);

export function useTexts() {
  lang.use();
  return texts();
}

// Le serveur répond en français.
const answers: [RegExp, string][] = [
  [/^le port doit être compris.*/, "the port must be between 1024 and 65535"],
  [/^port (\d+) indisponible/, "port $1 is unavailable"],
  [/^le Deck n'est connecté à aucun réseau local/, "the Deck is not connected to any local network"],
  [/^le mot de passe doit contenir.*/, "the password must be at least 6 characters long"],
  [/^le serveur s'est arrêté|^Le serveur DeckDrop s'est arrêté/, "the DeckDrop server stopped"],
  [/^active d'abord le mot de passe.*/, "turn on the DeckDrop password first"],
  [/^demande invalide/, "invalid request"],
  [/^Le serveur DeckDrop ne démarre pas.*/, "the DeckDrop server does not start, see the plugin log"],
];

export const answer = (message: string) => (french() ? message : answers.reduce((m, [from, to]) => m.replace(from, to), message));

/** Taille lisible : 1,5 Go ou 1.5 GB. */
export function amount(bytes: number): string {
  const units = french() ? ["o", "Ko", "Mo", "Go", "To"] : ["B", "KB", "MB", "GB", "TB"];
  const rank = Math.min(units.length - 1, bytes > 0 ? Math.floor(Math.log(bytes) / Math.log(1024)) : 0);
  const value = bytes / 1024 ** rank;
  return `${value.toLocaleString(french() ? "fr" : "en", { maximumFractionDigits: rank && value < 10 ? 1 : 0 })} ${units[rank]}`;
}

import { language } from "./settings";

// Chaque texte : [français, anglais].
const texts = {
  "login.title": ["Connexion à ton Steam Deck", "Connect to your Steam Deck"],
  "login.help": [
    "Le code est affiché dans le panneau DeckDrop du Steam Deck. Tu peux aussi y scanner le QR code.",
    "The code is shown in the DeckDrop panel on your Steam Deck. You can also scan the QR code there.",
  ],
  "login.password": ["Code ou mot de passe", "Code or password"],
  "login.submit": ["Se connecter", "Log in"],
  "login.logout": ["Se déconnecter", "Log out"],
  "offline.title": ["Steam Deck injoignable", "Steam Deck unreachable"],
  "offline.help": [
    "Vérifie qu'il est allumé et sur le même réseau. La connexion reprendra toute seule.",
    "Check that it is awake and on the same network. The connection will resume on its own.",
  ],

  "place.home": ["Dossier personnel", "Home"],
  "place.downloads": ["Téléchargements", "Downloads"],
  "place.desktop": ["Bureau", "Desktop"],
  "place.steam": ["Steam", "Steam"],
  "place.emulation": ["Émulation", "Emulation"],
  "place.root": ["Système", "System"],
  "place.local": ["Poste", "This device"],
  "place.deck": ["Steam Deck", "Steam Deck"],
  "place.games": ["Jeux", "Games"],
  "place.favorites": ["Favoris", "Favorites"],
  "place.trash": ["Corbeille", "Trash"],

  "nav.menu": ["Emplacements", "Places"],
  "nav.servers": ["Serveurs", "Servers"],
  "nav.addServer": ["Ajouter un serveur", "Add a server"],
  "nav.serverHint": ["SFTP, FTP, SMB, WebDAV, S3", "SFTP, FTP, SMB, WebDAV, S3"],
  "nav.settings": ["Paramètres", "Settings"],
  "nav.host": ["Connecté à {name}", "Connected to {name}"],
  "nav.hostHelp": ["Nom de ton Steam Deck sur le réseau", "Your Steam Deck's name on the network"],
  "nav.close": ["Fermer", "Close"],

  "pane.add": ["Ajouter un panneau", "Add a pane"],
  "pane.close": ["Fermer le panneau", "Close pane"],
  "pane.up": ["Dossier parent", "Parent folder"],
  "pane.refresh": ["Actualiser", "Refresh"],
  "pane.filter": ["Filtrer", "Filter"],
  "pane.new": ["Créer ou envoyer", "Create or upload"],
  "pane.empty": ["Ce dossier est vide", "This folder is empty"],
  "pane.emptyHint": ["Clic droit ou «\u00a0+\u00a0» pour créer ou envoyer.", "Right-click or “+” to create or upload."],
  "pane.onlyHidden": ["Ce dossier ne contient que des éléments cachés", "This folder only contains hidden items"],
  "pane.noMatch": ["Aucun résultat", "No results"],
  "pane.retry": ["Réessayer", "Try again"],
  "pane.name": ["Nom", "Name"],
  "pane.grid": ["Afficher en vignettes", "Show as thumbnails"],
  "pane.list": ["Afficher en liste", "Show as a list"],
  "pane.resize": ["Largeur des panneaux", "Pane width"],
  "pane.resizeHint": ["Glisse pour changer la largeur, double-clique pour égaliser", "Drag to resize, double-click to even out"],
  "pane.format": ["Format", "Format"],
  "pane.size": ["Taille", "Size"],
  "pane.modified": ["Modifié", "Modified"],
  "pane.broken": ["Lien cassé", "Broken link"],
  "pane.more": ["Actions", "Actions"],
  "pane.count": ["{n} élément(s)", "{n} item(s)"],
  "pane.selected": ["{n} sélectionné(s)", "{n} selected"],
  "pane.clear": ["Annuler la sélection", "Clear selection"],
  "pane.dropCopy": ["Copier ici · Maj pour déplacer", "Copy here · Shift to move"],
  "pane.dropMove": ["Déplacer ici", "Move here"],
  "pane.dropUpload": ["Envoyer ici", "Upload here"],
  "pane.dropDownload": ["Télécharger sur cet appareil", "Download to this device"],
  "pane.dropAdd": ["Ajouter à la liste", "Add to the list"],
  "pane.dropTrash": ["Mettre à la corbeille", "Move to trash"],

  "path.label": ["Chemin du dossier", "Folder path"],
  "path.edit": ["Écrire un chemin", "Type a path"],
  "path.missing": ["Ce dossier n'existe pas", "This folder does not exist"],

  "preview.previous": ["Précédent", "Previous"],
  "preview.next": ["Suivant", "Next"],
  "preview.unsupported": ["Ton navigateur ne sait pas lire ce fichier", "Your browser cannot play this file"],

  "history.title": ["Historique", "History"],
  "history.empty": ["Aucun transfert pour l'instant", "No transfers yet"],
  "history.clear": ["Vider l'historique", "Clear history"],
  "history.clearTitle": ["Vider l'historique\u00a0?", "Clear history?"],
  "history.clearText": ["La liste des transferts sera effacée. Tes fichiers ne sont pas touchés.", "The list of transfers will be erased. Your files are left untouched."],
  "history.search": ["Rechercher un fichier, un dossier, un serveur", "Search for a file, folder or server"],
  "history.all": ["Tout", "All"],
  "history.problems": ["Avec erreurs", "With errors"],
  "history.summary": ["{n} opération(s) · {size}", "{n} operation(s) · {size}"],
  "history.size": ["Taille", "Size"],
  "history.time": ["Durée", "Time"],
  "history.speed": ["Vitesse", "Speed"],
  "history.open": ["Ouvrir le dossier", "Open the folder"],
  "history.today": ["Aujourd'hui", "Today"],
  "history.yesterday": ["Hier", "Yesterday"],
  "history.files": ["{n} fichiers", "{n} files"],
  "history.copy": ["Copie", "Copy"],
  "history.move": ["Déplacement", "Move"],
  "history.trash": ["Corbeille", "Trash"],
  "history.delete": ["Suppression", "Deletion"],
  "history.extract": ["Extraction", "Extraction"],
  "history.upload": ["Envoi", "Upload"],

  "local.title": ["Les fichiers de cet appareil", "Files on this device"],
  "local.help": ["Parcours un dossier de cet appareil, copie dans les deux sens et modifie ses fichiers.", "Browse a folder on this device, copy both ways and edit its files."],
  "local.helpFiles": ["Choisis ce que tu veux envoyer, ou glisse-le ici.", "Pick what you want to send, or drop it here."],
  "local.limits": [
    "Le navigateur refuse les dossiers système et le disque C: entier : choisis plutôt un dossier ou un autre disque.",
    "The browser refuses system folders and the whole C: drive: pick a folder or another drive instead.",
  ],
  "local.unlock": ["Redonner l'accès", "Restore access"],
  "local.lockedTitle": ["Accès à confirmer", "Access needs confirming"],
  "local.lockedText": ["Le navigateur redemande ton accord pour «\u00a0{name}\u00a0» après un rechargement.", "The browser asks again for “{name}” after a reload."],
  "local.folder": ["Choisir un dossier", "Pick a folder"],
  "local.files": ["Choisir des fichiers", "Pick files"],
  "local.forget": ["Retirer de la liste", "Remove from the list"],
  "local.kept": ["Copie seulement\u00a0: l'original reste en place", "Copy only: the original stays in place"],

  "edit.save": ["Enregistrer", "Save"],
  "edit.saved": ["Enregistré", "Saved"],
  "edit.unsaved": ["Non enregistré", "Unsaved"],
  "edit.search": ["Rechercher et remplacer", "Find and replace"],
  "edit.leaveTitle": ["Fermer sans enregistrer\u00a0?", "Close without saving?"],
  "edit.leaveText": ["Les modifications de «\u00a0{name}\u00a0» seront perdues.", "Changes to “{name}” will be lost."],
  "edit.discard": ["Fermer sans enregistrer", "Close without saving"],
  "edit.changedTitle": ["Le fichier a changé entre-temps", "The file has changed meanwhile"],
  "edit.changedText": [
    "Un jeu ou un autre appareil l'a modifié depuis que tu l'as ouvert. Recharger abandonne tes modifications ; remplacer abandonne les siennes.",
    "A game or another device changed it since you opened it. Reloading drops your changes; overwriting drops theirs.",
  ],
  "edit.reload": ["Recharger", "Reload"],
  "edit.overwrite": ["Remplacer quand même", "Overwrite anyway"],
  "edit.badChar": ["Le caractère «\u00a0{char}\u00a0» n'existe pas dans l'encodage de ce fichier", "The character “{char}” does not exist in this file's encoding"],

  "favorites.empty": ["Aucun favori", "No favorites yet"],
  "favorites.nickname": ["Donner un pseudo", "Set a nickname"],
  "favorites.nicknameHint": ["Seul l'affichage du favori change. Laisse vide pour revenir à «\u00a0{name}\u00a0».", "Only the favorite's label changes. Leave empty to go back to “{name}”."],
  "favorites.hint": ["Clic droit ou «\u00a0⋮\u00a0» sur un dossier, un fichier ou un jeu, puis «\u00a0Ajouter aux favoris\u00a0».", "Right-click or “⋮” on a folder, file or game, then “Add to favorites”."],

  "menu.open": ["Ouvrir", "Open"],
  "menu.beside": ["Ouvrir à côté", "Open beside"],
  "menu.edit_text": ["Éditer", "Edit"],
  "menu.preview": ["Aperçu", "Preview"],
  "menu.extract": ["Extraire ici", "Extract here"],
  "menu.extractFirst": ["Extraire\u00a0: copie-la d'abord sur le Deck", "Extract: copy it to the Deck first"],
  "extract.text": ["Tout sera extrait sur le Deck, dans un nouveau dossier «\u00a0{name}\u00a0» à côté de l'archive.", "Everything will be extracted on the Deck, into a new “{name}” folder next to the archive."],
  "menu.extractTo": ["Extraire vers {to}", "Extract to {to}"],
  "menu.star": ["Ajouter aux favoris", "Add to favorites"],
  "menu.unstar": ["Retirer des favoris", "Remove from favorites"],
  "menu.download": ["Télécharger", "Download"],
  "menu.downloadZip": ["Télécharger (ZIP)", "Download (ZIP)"],
  "menu.copy": ["Copier", "Copy"],
  "menu.cut": ["Couper", "Cut"],
  "menu.paste": ["Coller ({n})", "Paste ({n})"],
  "menu.pasteInto": ["Coller dans ce dossier", "Paste into this folder"],
  "menu.copyTo": ["Copier vers {to}", "Copy to {to}"],
  "menu.moveTo": ["Déplacer vers {to}", "Move to {to}"],
  "menu.sendTo": ["Envoyer vers {to}", "Send to {to}"],
  "menu.rename": ["Renommer", "Rename"],
  "menu.trash": ["Mettre à la corbeille", "Move to trash"],
  "menu.delete": ["Supprimer définitivement", "Delete permanently"],
  "menu.properties": ["Propriétés", "Properties"],
  "menu.select": ["Sélectionner", "Select"],
  "menu.selectAll": ["Tout sélectionner", "Select all"],
  "menu.newFolder": ["Nouveau dossier", "New folder"],
  "menu.newFile": ["Nouveau fichier", "New file"],
  "menu.uploadFiles": ["Envoyer des fichiers", "Upload files"],
  "menu.uploadFolder": ["Envoyer un dossier", "Upload a folder"],
  "menu.edit": ["Modifier", "Edit"],
  "menu.remove": ["Retirer", "Remove"],
  "menu.restore": ["Restaurer", "Restore"],

  "dialog.cancel": ["Annuler", "Cancel"],
  "dialog.create": ["Créer", "Create"],
  "dialog.name": ["Nom", "Name"],
  "dialog.deleteTitle": ["Supprimer définitivement\u00a0?", "Delete permanently?"],
  "dialog.deleteText": ["{what}\u00a0: impossible à récupérer ensuite.", "{what}: this cannot be undone."],
  "dialog.removeServer": ["Retirer «\u00a0{name}\u00a0»\u00a0?", "Remove “{name}”?"],
  "dialog.removeServerText": [
    "La connexion est oubliée. Les fichiers du serveur ne sont pas touchés.",
    "The connection is forgotten. Files on the server are left untouched.",
  ],
  "dialog.conflictTitle": ["Ces éléments existent déjà", "These items already exist"],
  "dialog.conflictText": ["Que faire de ceux déjà présents dans la destination\u00a0?", "What should happen to those already in the destination?"],
  "dialog.replace": ["Remplacer", "Replace"],
  "dialog.keepBoth": ["Garder les deux", "Keep both"],
  "dialog.skip": ["Ignorer", "Skip"],
  "dialog.more": ["et {n} autre(s)", "and {n} more"],

  "prop.type": ["Type", "Type"],
  "prop.folder": ["Dossier", "Folder"],
  "prop.file": ["Fichier", "File"],
  "prop.link": ["Lien symbolique", "Symbolic link"],
  "prop.path": ["Emplacement", "Location"],
  "prop.rights": ["Droits", "Permissions"],
  "prop.content": ["{size} · {n} fichier(s)", "{size} · {n} file(s)"],
  "prop.computing": ["Calcul…", "Computing…"],

  "games.empty": ["Aucun jeu installé trouvé", "No installed games found"],
  "games.emptyHint": ["Les jeux Steam et les raccourcis non Steam apparaissent ici.", "Steam games and non-Steam shortcuts show up here."],
  "games.nonSteam": ["Non Steam", "Non-Steam"],
  "games.noFolder": ["Dossier de ce jeu introuvable", "This game's folder was not found"],
  "games.install": ["Dossier du jeu", "Game folder"],
  "games.data": ["Données et sauvegardes (Proton)", "Data and saves (Proton)"],
  "games.prefix": ["Préfixe Proton", "Proton prefix"],
  "games.saves": ["Données Steam Cloud", "Steam Cloud data"],
  "games.shaders": ["Cache de shaders", "Shader cache"],
  "games.workshop": ["Workshop", "Workshop"],
  "games.screenshots": ["Captures d'écran", "Screenshots"],

  "trash.empty": ["La corbeille est vide", "Trash is empty"],
  "trash.purgeAll": ["Vider la corbeille", "Empty trash"],
  "trash.from": ["Venait de {path}", "From {path}"],
  "trash.moved": ["Placé dans la corbeille", "Moved to trash"],

  "storage.title": ["Stockage", "Storage"],
  "storage.internal": ["Stockage interne", "Internal storage"],
  "storage.free": ["{free} libres", "{free} free"],
  "storage.of": ["{free} libres sur {total}", "{free} free of {total}"],
  "storage.games": ["Jeux", "Games"],
  "storage.gamedata": ["Données de jeux", "Game data"],
  "storage.files": ["Fichiers", "Files"],
  "storage.roms": ["Émulation", "Emulation"],
  "storage.trash": ["Corbeille", "Trash"],
  "storage.other": ["Système et autres", "System and other"],
  "storage.computing": ["Calcul de la répartition…", "Computing the breakdown…"],

  "settings.theme": ["Apparence", "Appearance"],
  "settings.system": ["Système", "System"],
  "settings.dark": ["Sombre", "Dark"],
  "settings.light": ["Clair", "Light"],
  "settings.lang": ["Langue", "Language"],
  "settings.auto": ["Auto", "Auto"],
  "settings.hidden": ["Afficher les fichiers cachés", "Show hidden files"],
  "settings.shared": ["Réglages, favoris et serveurs\u00a0: gardés par le plugin, communs à tous tes appareils.", "Settings, favorites and servers: kept by the plugin, shared by all your devices."],
  "settings.private": ["Réglages, favoris et serveurs\u00a0: gardés dans ce navigateur seulement.", "Settings, favorites and servers: kept in this browser only."],
  "settings.layout": ["Réinitialiser la vue", "Reset the view"],

  "remote.add": ["Ajouter un serveur", "Add a server"],
  "remote.edit": ["Modifier le serveur", "Edit server"],
  "remote.type": ["Type", "Type"],
  "remote.name": ["Nom affiché (facultatif)", "Display name (optional)"],
  "remote.host": ["Adresse", "Address"],
  "remote.port": ["Port", "Port"],
  "remote.user": ["Utilisateur", "User name"],
  "remote.password": ["Mot de passe", "Password"],
  "remote.unchanged": ["Inchangé", "Unchanged"],
  "remote.useKey": ["Utiliser une clé privée", "Use a private key"],
  "remote.key": ["Clé privée", "Private key"],
  "remote.passphrase": ["Phrase secrète de la clé (facultatif)", "Key passphrase (optional)"],
  "remote.start": ["Dossier de départ (facultatif)", "Starting folder (optional)"],
  "remote.tls": ["Chiffrement", "Encryption"],
  "remote.tlsNone": ["Aucun (FTP)", "None (FTP)"],
  "remote.tlsExplicit": ["FTPS explicite", "Explicit FTPS"],
  "remote.tlsImplicit": ["FTPS implicite", "Implicit FTPS"],
  "remote.insecure": ["Accepter un certificat non vérifié", "Accept an unverified certificate"],
  "remote.ftpWarning": ["Sans chiffrement, le mot de passe circule en clair.", "Without encryption, the password is sent in clear text."],
  "remote.domain": ["Domaine (facultatif)", "Domain (optional)"],
  "remote.url": ["Adresse complète", "Full address"],
  "remote.endpoint": ["Point d'accès (vide pour Amazon)", "Endpoint (empty for Amazon)"],
  "remote.region": ["Région", "Region"],
  "remote.accessKey": ["Identifiant de clé", "Access key ID"],
  "remote.secretKey": ["Clé secrète", "Secret key"],
  "remote.connect": ["Tester et enregistrer", "Test and save"],
  "remote.connecting": ["Connexion…", "Connecting…"],
  "remote.stored": ["Les identifiants restent sur le Deck, dans un fichier privé.", "Credentials stay on the Deck, in a private file."],
  "remote.storedBrowser": ["Gardé dans ce navigateur. Le mot de passe y est chiffré, seul ton Deck peut le lire.", "Kept in this browser. The password is encrypted there, only your Deck can read it."],
  "remote.trustTitle": ["Vérifie l'identité du serveur", "Verify the server's identity"],
  "remote.trustText": [
    "Première connexion. Compare cette empreinte avec celle de ton serveur avant d'envoyer le mot de passe.",
    "First connection. Compare this fingerprint with your server's before the password is sent.",
  ],
  "remote.changedText": [
    "Attention : l'identité du serveur a changé. C'est normal après une réinstallation, sinon quelqu'un se fait peut-être passer pour lui.",
    "Warning: the server's identity has changed. This is normal after a reinstall; otherwise someone may be impersonating it.",
  ],
  "remote.trust": ["Faire confiance", "Trust"],

  "activity.title": ["Activité", "Activity"],
  "activity.clear": ["Effacer les éléments terminés", "Clear finished items"],
  "activity.pause": ["Mettre en pause", "Pause"],
  "activity.resume": ["Reprendre", "Resume"],
  "activity.pauseAll": ["Tout mettre en pause", "Pause all"],
  "activity.resumeAll": ["Tout reprendre", "Resume all"],
  "activity.paused": ["En pause", "Paused"],
  "activity.waiting": ["Serveur ou disque injoignable, reprise automatique…", "Server or drive unreachable, resuming automatically…"],
  "activity.retryFailed": ["Réessayer les échecs", "Retry failed items"],
  "activity.copy": ["Copie vers {to}", "Copying to {to}"],
  "activity.move": ["Déplacement vers {to}", "Moving to {to}"],
  "activity.trash": ["Mise à la corbeille", "Moving to trash"],
  "activity.delete": ["Suppression", "Deleting"],
  "activity.extract": ["Extraction vers {to}", "Extracting to {to}"],
  "activity.several": ["{n} transferts en cours", "{n} transfers in progress"],
  "activity.left": ["{time} restantes", "{time} left"],
  "activity.finished": ["Terminé en {time}", "Finished in {time}"],
  "activity.attention": ["À vérifier", "Needs attention"],
  "activity.files": ["{done} / {total} fichier(s)", "{done} / {total} file(s)"],
  "activity.skipped": ["{n} ignoré(s)", "{n} skipped"],
  "activity.queued": ["En attente", "Waiting"],
  "activity.done": ["Terminé", "Done"],
  "activity.cancelled": ["Annulé", "Cancelled"],
  "activity.partial": ["Terminé avec des erreurs", "Finished with errors"],
  "activity.failed": ["Échec", "Failed"],
  "activity.cancel": ["Annuler", "Cancel"],
  "activity.others": ["et {n} autre(s) envoi(s)", "and {n} more upload(s)"],
  "activity.download": ["Téléchargement lancé dans ton navigateur", "Download started in your browser"],

  "upload.waiting": ["En attente", "Waiting"],
  "upload.done": ["Envoyé", "Uploaded"],
  "upload.relayed": ["Reçu par le Deck, transfert vers le serveur", "Received by the Deck, sending to the server"],
  "upload.cancelled": ["Annulé", "Cancelled"],
  "upload.reconnecting": ["Connexion perdue, reprise automatique…", "Connection lost, resuming automatically…"],
  "upload.exists": ["Ce fichier existe déjà", "This file already exists"],
  "upload.forAll": ["Pour les {n} fichiers déjà présents\u00a0:", "For the {n} files already there:"],
  "upload.cancel": ["Annuler l'envoi", "Cancel upload"],
  "upload.keepOpen": ["Garde cette page ouverte pendant le transfert.", "Keep this page open during the transfer."],
  "upload.unreadable": ["Ce fichier n'est plus lisible sur ton appareil", "This file can no longer be read on your device"],

  "error.not_text": ["Ce n'est pas un fichier texte", "This is not a text file"],
  "error.too_large": ["Fichier trop gros pour l'éditeur (5 Mo maximum)", "File too large for the editor (5 MB maximum)"],
  "error.interrupted": ["Transfert interrompu", "Transfer interrupted"],
  "error.too_many_favorites": ["Trop de favoris", "Too many favorites"],
  "error.local": ["Le navigateur n'a pas pu accéder à cet élément", "The browser could not access this item"],
  "error.local_denied": ["Accès refusé par ton appareil", "Access denied by your device"],
  "error.local_locked": ["Redonne l'accès à ce dossier", "Restore access to this folder"],
  "error.local_busy": ["Fichier utilisé par une autre application", "File in use by another application"],
  "error.local_full": ["Espace insuffisant sur cet appareil", "Not enough space on this device"],
  "error.unreachable": ["Steam Deck injoignable", "Steam Deck unreachable"],
  "error.unknown": ["Une erreur est survenue", "Something went wrong"],
  "error.login": ["Connexion requise", "Login required"],
  "error.wrong_password": ["Code ou mot de passe incorrect", "Wrong code or password"],
  "error.token_expired": ["Ce QR code a expiré. Affiches-en un nouveau sur le Deck.", "This QR code has expired. Show a new one on the Deck."],
  "error.too_many": ["Trop de tentatives. Patiente un peu avant de réessayer.", "Too many attempts. Wait a little before trying again."],
  "error.not_found": ["Cet élément n'existe plus", "This item no longer exists"],
  "error.denied": ["Accès refusé par SteamOS", "Access denied by SteamOS"],
  "error.read_only": ["Cet emplacement est en lecture seule", "This location is read-only"],
  "error.reserved": ["Ce dossier est réservé à DeckDrop", "This folder is reserved for DeckDrop"],
  "error.protected": ["Ce dossier est indispensable au Deck, il est protégé", "The Deck needs this folder, so it is protected"],
  "error.unsupported": ["Action impossible à cet endroit", "Not possible in this location"],
  "error.no_space": ["Espace libre insuffisant sur le Deck", "Not enough free space on the Deck"],
  "error.no_trash": ["Pas de corbeille sur ce volume", "No trash on this volume"],
  "error.bad_name": ["Nom invalide", "Invalid name"],
  "error.bad_target": ["Un dossier ou un lien porte déjà ce nom", "A folder or link already has this name"],
  "error.bad_job": ["Impossible à cet endroit\u00a0: même dossier, ou dossier placé dans lui-même", "Not possible here: same folder, or a folder inside itself"],
  "error.exists": ["Un élément porte déjà ce nom", "An item already has this name"],
  "error.remote": ["Le serveur a refusé ou ne répond pas", "The server refused or is not responding"],
  "error.host_key_changed": [
    "L'identité du serveur a changé. Ouvre «\u00a0Modifier\u00a0» sur ce serveur pour la vérifier.",
    "The server's identity has changed. Use “Edit” on this server to verify it.",
  ],
  "error.storage_changed": ["L'emplacement des réglages vient de changer, réessaie", "The settings location just changed, try again"],
  "error.unknown_remote": ["Ce serveur n'est plus enregistré", "This server is no longer saved"],
  "error.bad_remote": ["Réglages incomplets ou invalides", "Incomplete or invalid settings"],
  "error.need_secret": ["Ressaisis le mot de passe\u00a0: le serveur ou l'utilisateur a changé", "Enter the password again: the server or user changed"],
} satisfies Record<string, [string, string]>;

export type Key = keyof typeof texts;

const pick = (key: Key) => texts[key][language() === "fr" ? 0 : 1];

export function t(key: Key, values: Record<string, string | number> = {}): string {
  return pick(key).replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
}

/** «\u00a0Copie : jeu.zip\u00a0», sans l'espace en anglais. */
export const pair = (title: string, value: string) => `${title}${language() === "fr" ? " : " : ": "}${value}`;

export function errorText(code: string): string {
  const key = `error.${code}`;
  return pick(key in texts ? (key as Key) : "error.unknown");
}

const units = { fr: ["o", "Ko", "Mo", "Go", "To"], en: ["B", "KB", "MB", "GB", "TB"] };

export function formatSize(bytes: number): string {
  const lang = language();
  let unit = 0;
  while (bytes >= 1024 && unit < 4) {
    bytes /= 1024;
    unit++;
  }
  const digits = unit === 0 || bytes >= 100 ? 0 : 1;
  return `${bytes.toLocaleString(lang, { maximumFractionDigits: digits })} ${units[lang][unit]}`;
}

export const formatRate = (bytesPerSecond: number) => `${formatSize(bytesPerSecond)}/s`;

/** «\u00a045 s\u00a0», «\u00a02 min 10 s\u00a0», «\u00a01 h 05 min\u00a0». */
export function formatDuration(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 60) return `${s} s`;
  if (s < 3600) return s % 60 && s < 600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.round(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`;
}

const dates = {
  fr: new Intl.DateTimeFormat("fr", { dateStyle: "medium", timeStyle: "short" }),
  en: new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }),
};
export function formatDate(iso: string): string {
  const date = new Date(iso);
  return date.getFullYear() > 1971 ? dates[language()].format(date) : "";
}

export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString(language(), { hour: "2-digit", minute: "2-digit" });

/** «\u00a0Aujourd'hui\u00a0», «\u00a0Hier\u00a0», puis la date en toutes lettres. */
export function formatDay(iso: string): string {
  const date = new Date(iso);
  const ago = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.toDateString() === date.toDateString();
  };
  return ago(0) ? t("history.today") : ago(1) ? t("history.yesterday") : date.toLocaleDateString(language(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

// Le Deck écrit ses messages en français.
const deckMessages: [string, string][] = [
  ["archive protégée par un mot de passe", "password-protected archive"],
  ["archive illisible ou endommagée", "unreadable or damaged archive"],
  ["archive vide", "empty archive"],
  ["connexion perdue", "connection lost"],
  ["modifié pendant la copie", "changed during the copy"],
  ["différent de l'original après une interruption, à vérifier", "differs from the original after an interruption, please check"],
  ["chemin refusé, il sort du dossier d'extraction", "path refused, it leaves the extraction folder"],
  ["espace insuffisant pour tout extraire", "not enough space to extract everything"],
  ["espace libre insuffisant", "not enough free space"],
  ["un dossier et un fichier portent le même nom", "a folder and a file have the same name"],
  ["pas de corbeille sur ce volume", "no trash on this drive"],
  ["ce serveur ne permet pas cette opération", "this server does not allow this operation"],
  ["ce dossier est réservé à DeckDrop", "this folder is reserved for DeckDrop"],
  ["ce dossier est protégé", "this folder is protected"],
  ["ce n'est pas un dossier", "this is not a folder"],
  ["nom de fichier invalide", "invalid file name"],
  ["chemin invalide", "invalid path"],
  ["transfert incomplet", "incomplete transfer"],
  ["accès refusé", "access denied"],
  ["existe déjà", "already exists"],
  ["introuvable", "not found"],
];

/** Traduit «\u00a0nom : message\u00a0». Le nom du fichier n'est jamais modifié. */
export function deckText(message: string): string {
  if (language() === "fr") return message;
  const at = message.indexOf(" : ");
  const reason = deckMessages.reduce((m, [from, to]) => m.replace(from, to), at < 0 ? message : message.slice(at + 3));
  return at < 0 ? reason : `${message.slice(0, at)}: ${reason}`;
}

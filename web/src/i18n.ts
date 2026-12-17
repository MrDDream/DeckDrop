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
  "place.usage": ["Analyse du stockage", "Storage analysis"],

  "key.delete": ["Suppr", "Del"],
  "key.shiftDelete": ["Maj Suppr", "Shift Del"],

  "search.deep": ["Chercher dans les sous-dossiers", "Search subfolders"],
  "search.busy": ["Recherche…", "Searching…"],
  "search.found": ["{n} trouvé(s)", "{n} found"],
  "search.more": ["Seuls les {n} premiers sont affichés : précise ta recherche.", "Only the first {n} are shown: narrow your search."],
  "search.unread": ["{n} dossier(s) illisible(s)", "{n} unreadable folder(s)"],
  "search.reveal": ["Ouvrir l'emplacement", "Open location"],

  "compress.title": ["Créer une archive", "Create an archive"],
  "compress.name": ["Nom de l'archive", "Archive name"],
  "compress.format": ["Format", "Format"],
  "compress.zip": ["S'ouvre partout. Les liens symboliques sont laissés de côté.", "Opens everywhere. Symbolic links are left out."],
  "compress.zst": ["Plus rapide et plus petit, garde les liens. Pour le Deck et Linux.", "Faster and smaller, keeps links. For the Deck and Linux."],
  "compress.run": ["Compresser", "Compress"],

  "rights.title": ["Droits", "Permissions"],
  "rights.owner": ["Propriétaire", "Owner"],
  "rights.group": ["Groupe", "Group"],
  "rights.others": ["Autres", "Others"],
  "rights.read": ["Lecture", "Read"],
  "rights.write": ["Écriture", "Write"],
  "rights.run": ["Exécution", "Execute"],
  "rights.deep": ["Appliquer aussi au contenu des dossiers", "Also apply to folder contents"],
  "rights.deepHelp": [
    "L'exécution n'est ajoutée qu'aux dossiers et aux fichiers déjà exécutables, et n'est jamais retirée aux dossiers\u00a0: ils deviendraient inaccessibles.",
    "Execute is only added to folders and files that are already executable, and never removed from folders: they would become unreachable.",
  ],
  "rights.save": ["Appliquer", "Apply"],
  "rights.failed": ["{n} élément(s) refusé(s)", "{n} item(s) refused"],

  "script.off": ["Exécution de scripts désactivée", "Running scripts is turned off"],
  "script.offText": [
    "Sur le Deck, ouvre DeckDrop dans le menu d'accès rapide, puis ses paramètres, et active «\u00a0Exécuter des scripts\u00a0». Le mot de passe de DeckDrop doit être actif.",
    "On the Deck, open DeckDrop in the quick access menu, then its settings, and turn on “Run scripts”. The DeckDrop password must be on.",
  ],
  "script.title": ["Exécuter «\u00a0{name}\u00a0»\u00a0?", "Run “{name}”?"],
  "script.text": [
    "Le script pourra lire, modifier et supprimer tes fichiers sur le Deck. N'exécute que ce que tu connais.",
    "The script will be able to read, change and delete your files on the Deck. Only run what you know.",
  ],
  "script.run": ["Exécuter", "Run"],
  "script.read": ["Lire le script", "Read the script"],
  "script.running": ["En cours…", "Running…"],
  "script.asks": ["Le script attend un mot de passe", "The script is waiting for a password"],
  "script.away": ["Steam Deck injoignable, nouvel essai…", "Steam Deck unreachable, retrying…"],
  "script.done": ["Terminé", "Finished"],
  "script.code": ["Terminé avec le code d'erreur {n}", "Finished with error code {n}"],
  "script.stopped": ["Arrêté", "Stopped"],
  "script.stop": ["Arrêter", "Stop"],
  "script.keep": ["Laisser tourner", "Keep running"],
  "script.leave": ["Le script tourne encore", "The script is still running"],
  "script.leaveText": [
    "Pour le retrouver, exécute-le à nouveau ou recharge la page\u00a0: il ne sera pas lancé deux fois.",
    "To get back to it, run it again or reload the page: it will not be started twice.",
  ],
  "script.output": ["Sortie du script", "Script output"],
  "script.lost": ["Début de la sortie non conservé…", "Beginning of the output not kept…"],
  "script.field": ["Répondre au script", "Reply to the script"],
  "script.send": ["Envoyer", "Send"],
  "script.secret": ["Mot de passe demandé par le script", "Password requested by the script"],
  "script.secretField": ["Mot de passe", "Password"],
  "script.secretHelp": [
    "Pour sudo, c'est celui de l'utilisateur deck, pas le code de DeckDrop. SteamOS n'en a pas au départ\u00a0: crée-le avec la commande «\u00a0passwd\u00a0» en mode Bureau. Il n'est jamais enregistré.",
    "For sudo, this is the deck user's password, not the DeckDrop code. SteamOS has none at first: create it with the “passwd” command in Desktop Mode. It is never saved.",
  ],
  "script.clear": ["Cette page n'est pas chiffrée\u00a0: le mot de passe circulerait en clair sur ton réseau. Passe plutôt par", "This page is not encrypted: the password would travel in clear text on your network. Better use"],

  "steam.title": ["Ajouter à Steam", "Add to Steam"],
  "steam.name": ["Nom dans la bibliothèque", "Name in the library"],
  "steam.tool": ["Lancer avec", "Run with"],
  "steam.noTool": ["Sans outil de compatibilité", "No compatibility tool"],
  "steam.options": ["Options de lancement", "Launch options"],
  "steam.optionsHelp": [
    "%command% désigne le jeu. Exemple\u00a0: mangohud %command%. Pris en compte au prochain lancement.",
    "%command% stands for the game. Example: mangohud %command%. Applies the next time it starts.",
  ],
  "steam.reading": ["Demande à Steam…", "Asking Steam…"],
  "steam.optionsSaved": ["Options de lancement enregistrées", "Launch options saved"],
  "steam.optional": ["Facultatif", "Optional"],
  "steam.runnable": ["DeckDrop rend aussi ce fichier exécutable si besoin.", "DeckDrop also makes this file executable if needed."],
  "steam.known": ["Ce fichier est déjà dans Steam\u00a0: «\u00a0{name}\u00a0».", "This file is already in Steam: “{name}”."],
  "steam.add": ["Ajouter", "Add"],
  "steam.again": ["Ajouter quand même", "Add anyway"],
  "steam.added": ["«\u00a0{name}\u00a0» ajouté à Steam", "“{name}” added to Steam"],

  "password.title": ["Archive protégée", "Protected archive"],
  "password.text": ["Donne le mot de passe de «\u00a0{name}\u00a0». Il n'est jamais enregistré.", "Enter the password for “{name}”. It is never saved."],
  "password.run": ["Extraire", "Extract"],
  "password.wrong": ["Mot de passe incorrect", "Wrong password"],
  "password.enter": ["Donner le mot de passe", "Enter the password"],
  "password.field": ["Mot de passe de l'archive", "Archive password"],

  "usage.folders": ["Contenu", "Contents"],
  "usage.biggest": ["Gros fichiers", "Large files"],
  "usage.leftovers": ["Restes de jeux", "Game leftovers"],
  "usage.leftoversHelp": [
    "Steam a gardé ces dossiers après une désinstallation. Un préfixe Proton peut contenir des sauvegardes\u00a0: ouvre-le avant de le supprimer.",
    "Steam kept these folders after an uninstall. A Proton prefix may hold saves: open it before deleting it.",
  ],
  "usage.app": ["Jeu Steam n° {id}", "Steam game #{id}"],
  "usage.noBiggest": ["Aucun fichier de plus de 1 Mo", "No file larger than 1 MB"],
  "usage.computing": ["Mesure en cours, les tailles augmentent encore…", "Measuring, sizes are still growing…"],
  "usage.measured": ["Mesuré à {time}", "Measured at {time}"],
  "usage.again": ["Mesurer à nouveau", "Measure again"],
  "usage.open": ["Ouvrir dans les fichiers", "Open in files"],
  "usage.analyze": ["Analyser", "Analyze"],
  "usage.trashHint": ["La place est libérée quand la corbeille est vidée", "Space is freed once the trash is emptied"],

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
  "history.compress": ["Compression", "Compression"],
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
  "menu.run": ["Exécuter…", "Run…"],
  "menu.options": ["Options de lancement…", "Launch options…"],
  "menu.steam": ["Ajouter à Steam…", "Add to Steam…"],
  "menu.rights": ["Droits…", "Permissions…"],
  "menu.compress": ["Compresser…", "Compress…"],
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
  "trash.purgeShort": ["Vider", "Empty"],
  "trash.from": ["Venait de {path}", "From {path}"],
  "trash.moved": ["Placé dans la corbeille", "Moved to trash"],
  "trash.auto": ["Vidage automatique", "Automatic emptying"],
  "trash.never": ["Jamais", "Never"],
  "trash.after": ["Après {n} jours", "After {n} days"],
  "trash.autoTitle": ["Vider automatiquement après {n} jours\u00a0?", "Empty automatically after {n} days?"],
  "trash.autoText": [
    "Ce qui est dans la corbeille depuis plus de {n} jours sera supprimé définitivement, y compris ce que tu y as mis en mode Bureau. Dès maintenant\u00a0: {now} élément(s).",
    "Anything in the trash for more than {n} days will be permanently deleted, including what you put there in Desktop Mode. Right now: {now} item(s).",
  ],
  "trash.autoRun": ["Activer", "Turn on"],
  "trash.autoOn": ["Se vide après {n} jours", "Empties after {n} days"],
  "trash.conflictText": ["Leur place d'origine est occupée. Que faire de ceux-là\u00a0?", "Their original location is taken. What should happen to these?"],
  "trash.leave": ["Laisser dans la corbeille", "Leave in trash"],
  "trash.select": ["Sélectionner {name}", "Select {name}"],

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
  "settings.report": ["Rapport de bug", "Bug report"],
  "settings.reportText": [
    "Ce rapport évite les noms de fichiers, les adresses, les comptes et les mots de passe. Relis-le quand même avant de le partager.",
    "This report leaves out file names, addresses, accounts and passwords. Read it through before sharing it anyway.",
  ],
  "settings.reportSave": ["Télécharger le rapport", "Download the report"],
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
  "activity.compress": ["Compression vers {to}", "Compressing to {to}"],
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
  "error.no_rights": ["Ce volume ne gère pas les droits des fichiers", "This volume does not support file permissions"],
  "error.scripts_off": ["L'exécution de scripts est désactivée sur le Deck", "Running scripts is turned off on the Deck"],
  "error.not_script": ["Ce fichier n'est pas un script", "This file is not a script"],
  "error.scripts_busy": ["Trop de scripts tournent déjà", "Too many scripts are already running"],
  "error.script_gone": ["Le Deck ne connaît plus ce script\u00a0: DeckDrop a redémarré", "The Deck no longer knows this script: DeckDrop restarted"],
  "error.script_ended": ["Le script est terminé", "The script has ended"],
  "error.script_visible": ["Le script n'attend plus de mot de passe, rien n'a été envoyé", "The script is no longer waiting for a password, nothing was sent"],
  "error.steam_silent": ["Steam ne répond pas. Le Deck doit être allumé, en mode Jeu.", "Steam is not responding. The Deck must be on, in Gaming Mode."],
  "error.steam_failed": ["Steam a refusé la demande", "Steam refused the request"],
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
/** Libellés du rapport, dans l'ordre où le Deck les écrit. */
const reportLabels: [RegExp, string][] = [
  [/^Volume interne :/, "Internal volume:"],
  [/^Volume externe (\d+) :/, "External volume $1:"],
  [/(\d+) Go libres sur (\d+), système de fichiers/, "$1 GB free of $2, file system"],
  [/^Mot de passe :/, "Password:"],
  [/^Réglages dans le navigateur :/, "Settings in the browser:"],
  [/^Veille :/, "Sleep lock:"],
  [/^Serveurs :/, "Servers:"],
  [/^Derniers transferts avec erreurs$/, "Latest transfers with errors"],
  [/^Journal$/, "Log"],
  [/(: |^)aucun$/, "$1none"],
  [/: oui$/, ": yes"],
  [/: non$/, ": no"],
];

/** Le journal lui-même reste en français : ce sont les messages du serveur. */
export const reportText = (text: string) =>
  language() === "fr" ? text : text.split("\n").map((line) => [...reportLabels, ...deckMessages].reduce((m, [from, to]) => m.replace(from, to), line)).join("\n");

const deckMessages: [string, string][] = [
  ["archive protégée par un mot de passe", "password-protected archive"],
  ["mot de passe incorrect", "wrong password"],
  ["demande invalide", "invalid request"],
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
  const french = language() === "fr";
  const at = message.indexOf(" : ");
  let reason = at < 0 ? message : message.slice(at + 3);
  if (!french) reason = deckMessages.reduce((m, [from, to]) => m.replace(from, to), reason);
  reason = reason.replace(/il manque (\d+) octets/, (_, n: string) => (french ? `il manque ${formatSize(+n)}` : `${formatSize(+n)} short`));
  return at < 0 ? reason : `${message.slice(0, at)}${french ? " : " : ": "}${reason}`;
}

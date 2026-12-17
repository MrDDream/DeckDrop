# DeckDrop

Plugin Decky Loader qui sert une interface web pour gérer les fichiers du Steam Deck sur le réseau local.
Déjà là : panneaux côte à côte, transferts avec pause et reprise, corbeille, favoris, éditeur de texte, vignettes et aperçu des images, vidéos, sons, PDF et textes, création (ZIP, TAR.ZST) et extraction (ZIP, RAR, 7z, TAR, avec mot de passe, en entier ou fichier par fichier) d'archives, recherche dans les sous-dossiers, historique, accès au disque du poste, jeux avec jaquettes (modifiables), captures d'écran et vidéos de Steam, copie et restauration des sauvegardes de jeux, stockage par catégorie, analyse détaillée et doublons, comparaison de deux dossiers, annulation de la dernière action, limite de vitesse, appareils connectés, droits des fichiers, exécution de scripts, ajout de jeux à Steam, options de lancement, rapport de bug, serveurs SFTP, FTP, SMB, WebDAV et S3.
À venir : sauvegardes planifiées.

## Règles

- Réponds et commente en français
- Ne commite jamais de secrets : ils vont dans .env
- Commits et publication seulement à la demande
- Messages de commit en anglais

## Structure

- `main.py` : lance `deckdropd` et relaie les commandes en JSON par ligne (stdin, stdout)
- `src/` : panneau Decky (React fourni par Steam, `@decky/ui`)
- `backend/src/` : serveur Go `deckdropd` ; `internal/vfs` est l'interface commune au Deck (`files`) et aux serveurs (`remote`, via rclone), `internal/jobs` fait les transferts et les garde dans un journal pour les reprendre après un arrêt
- `web/` : interface web (React, Vite, Tailwind), embarquée dans le binaire Go
- `docs/` : page du projet (GitHub Pages), en anglais à la racine et en français dans `fr/` ; images faites par `make captures`. `docs/demo/` est construit par `make page` : la vraie interface avec un faux serveur dans la page (`web/page/`)
- `README.md` en anglais, `README.fr.md` en français : les tenir identiques
- `tests/` : Playwright contre le vrai binaire, et test de `main.py`

## Commandes

- `make install`, puis `make zip` : construit `out/DeckDrop-vX.Y.Z.zip`
- `make test` : tests Go et Python ; `make e2e` : tests d'interface PC et mobile
- `make test-serveurs` : connexions contre de vrais serveurs Docker (`DECKDROP_SERVEURS=1` active aussi le parcours SFTP de `make e2e`)
- `make test-sudo` : demande de mot de passe d'un script avec le vrai `sudo`, dans un conteneur
- `make page` : reconstruit la démo publique ; à relancer après un changement de l'interface ou de l'API, et avant une publication
- `make demo` : faux Steam Deck, interface sur le port 8790 et panneau du plugin sur le port 8791 (`LANGUE=en` pour des fichiers aux noms anglais)

## Contraintes à respecter

- HTTP par défaut : tout doit marcher sans service worker, `crypto.subtle` ni presse-papiers. Le même port répond aussi en HTTPS (certificat auto-signé, `internal/secure`), seulement pour l'accès au disque du poste dans Chrome et Edge
- Pas de root : le serveur tourne avec l'utilisateur `deck`
- Scripts (`internal/script`) : option éteinte par défaut, refusée sans mot de passe DeckDrop (`API.ScriptsAllowed`). Ils tournent dans un terminal virtuel ; un mot de passe ne part que si le terminal masque la saisie, et n'est jamais gardé ni journalisé
- Ajout à Steam et options de lancement : le serveur émet « steam », `src/steam.ts` appelle `SteamClient` et répond par `steam_result`. Ne jamais écrire `shortcuts.vdf` : Steam l'écrase. Ne jamais proposer d'enregistrer des options sans avoir lu les actuelles
- DeckDrop ne démarre pas tout seul à l'allumage du Deck, sauf option (`Booted` dans `internal/config`) ; une relance du plugin garde l'état
- Jaquettes : comme l'ajout à Steam, par `SteamClient` (`set_cover`), jamais en écrivant dans « grid »
- Sauvegardes de jeux (`internal/saves`) : refuser une restauration pendant que le jeu tourne, copier d'abord les sauvegardes actuelles, et ne remplacer un dossier qu'une fois le nouveau prêt
- Vidéos de Steam (`internal/clips`) : le MP4 est assemblé à la lecture depuis les morceaux, sans réencoder ni écrire sur le disque ; un fichier abîmé ne doit jamais faire planter le serveur
- Synchronisation (`sync`) : ne supprime jamais rien ; un fichier plus récent à l'arrivée n'est remplacé que s'il est coché
- Doublons : toujours garder un exemplaire, et ne rien proposer dans les dossiers de Steam et des jeux
- Limite de vitesse (`internal/pace`) : tout échange avec le réseau passe par elle, y compris une nouvelle route d'envoi ou de téléchargement
- PDF : pdf.js sans WebAssembly (`web/vite.pdf.ts`), que la politique de sécurité de la page interdit
- Éveil : Decky lance le plugin hors de la session, donc `internal/inhibit` demande le verrou par `systemd-run --user`
- Les protections `Host`, `Origin` et `X-DeckDrop` restent actives même sans mot de passe
- Ne jamais écraser un fichier sans accord explicite, sur le Deck comme sur le disque du poste (`web/src/diskjobs.ts`) ; écrire dans un fichier partiel puis renommer
- Une suppression interrompue ne reprend jamais seule après un redémarrage
- Le dossier des réglages n'est jamais accessible par l'API, et les mots de passe des serveurs ne sont jamais renvoyés en clair. Si l'option du plugin laisse favoris, réglages et serveurs au navigateur, il ne garde les serveurs que scellés (`internal/remote/seal.go`)
- Mise à jour : `internal/update` compare avec la dernière version GitHub, Decky l'installe. Le ZIP joint doit s'appeler `DeckDrop-vX.Y.Z.zip` ; `.github/workflows/release.yml` le construit et le joint à la publication, après `scripts/version.py`. À chaque version, changer aussi son URL dans les deux README
- Le mot de passe d'une archive ne s'écrit nulle part (`jobs.Secret`) : ni journal, ni historique, ni réponse de l'API
- Le rapport de bug (`internal/diag`) retire noms de fichiers, adresses et comptes du journal (`diag.Clean`) : vérifier qu'un nouveau message du journal ressort bien nettoyé
- Restes de jeux (`internal/games/leftovers.go`) : au moindre doute sur un jeu installé, ne pas le proposer
- Refuser un dossier protégé avant de commencer un travail, pas élément par élément
- Tout texte visible existe en français et en anglais (`web/src/i18n.ts`, `src/texts.ts`). Le serveur Go répond en français : ajouter la traduction de ses messages dans ces deux fichiers
- Panneau du plugin : le style de Steam l'emporte sur celui des boutons, d'où les `!important` de `src/index.tsx` ; `web/demo/demo.css` imite ces règles
- Pas de store Decky officiel : il refuse le code majoritairement écrit par IA

# DeckDrop

Plugin Decky Loader qui sert une interface web pour gérer les fichiers du Steam Deck sur le réseau local.
Déjà là : panneaux côte à côte, transferts avec pause et reprise, corbeille, favoris, éditeur de texte, vignettes et aperçu des images, vidéos et sons, extraction d'archives (ZIP, RAR, 7z, TAR), historique, accès au disque du poste, jeux avec jaquettes, stockage par catégorie, serveurs SFTP, FTP, SMB, WebDAV et S3.
À venir : création d'archives, sauvegardes planifiées, analyse détaillée du stockage.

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
- `make page` : reconstruit la démo publique ; à relancer après un changement de l'interface ou de l'API, et avant une publication
- `make demo` : faux Steam Deck, interface sur le port 8790 et panneau du plugin sur le port 8791 (`LANGUE=en` pour des fichiers aux noms anglais)

## Contraintes à respecter

- HTTP par défaut : tout doit marcher sans service worker, `crypto.subtle` ni presse-papiers. Le même port répond aussi en HTTPS (certificat auto-signé, `internal/secure`), seulement pour l'accès au disque du poste dans Chrome et Edge
- Pas de root : le serveur tourne avec l'utilisateur `deck`
- DeckDrop ne démarre pas tout seul à l'allumage du Deck, sauf option (`Booted` dans `internal/config`) ; une relance du plugin garde l'état
- Éveil : Decky lance le plugin hors de la session, donc `internal/inhibit` demande le verrou par `systemd-run --user`
- Les protections `Host`, `Origin` et `X-DeckDrop` restent actives même sans mot de passe
- Ne jamais écraser un fichier sans accord explicite, sur le Deck comme sur le disque du poste (`web/src/diskjobs.ts`) ; écrire dans un fichier partiel puis renommer
- Une suppression interrompue ne reprend jamais seule après un redémarrage
- Le dossier des réglages n'est jamais accessible par l'API, et les mots de passe des serveurs ne sont jamais renvoyés en clair. Si l'option du plugin laisse favoris, réglages et serveurs au navigateur, il ne garde les serveurs que scellés (`internal/remote/seal.go`)
- Mise à jour : `internal/update` compare avec la dernière version GitHub, Decky l'installe. Le ZIP joint doit s'appeler `DeckDrop-vX.Y.Z.zip`. À chaque version, changer aussi son URL dans les deux README
- Refuser un dossier protégé avant de commencer un travail, pas élément par élément
- Tout texte visible existe en français et en anglais (`web/src/i18n.ts`, `src/texts.ts`). Le serveur Go répond en français : ajouter la traduction de ses messages dans ces deux fichiers
- Panneau du plugin : le style de Steam l'emporte sur celui des boutons, d'où les `!important` de `src/index.tsx` ; `web/demo/demo.css` imite ces règles
- Pas de store Decky officiel : il refuse le code majoritairement écrit par IA

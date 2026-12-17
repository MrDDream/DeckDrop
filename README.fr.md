<div align="center">

<img src="docs/icon.svg" width="96" alt="">

# DeckDrop

**Les fichiers de ton Steam Deck, dans ton navigateur.**

[Site](https://mrddream.github.io/DeckDrop/fr/) · [Essayer dans ton navigateur](https://mrddream.github.io/DeckDrop/demo/?lang=fr) · [Installer](#installer) · [English](README.md)

<img src="docs/img/fr/hero.webp" alt="DeckDrop sur un ordinateur, une console portable et un téléphone">

</div>

DeckDrop est un plugin [Decky Loader](https://decky.xyz). Active-le, scanne le QR code, puis déplace tes fichiers entre ton ordinateur, ton téléphone, ton Deck et tes serveurs. Sans câble, sans SSH, sans rien installer sur l'autre appareil.

## Fonctions

**Des copies qui vont au bout**
- Une copie interrompue reprend au même endroit, même après une coupure du Wi-Fi, ou dès que tu rallumes DeckDrop après un redémarrage du Deck ([détail par serveur](#serveurs))
- Pause, reprise, et nouvel essai des seuls fichiers en échec
- L'espace libre est vérifié avant de commencer une copie, et rien n'est écrasé sans ton accord : garder les deux, remplacer ou ignorer
- Comparer deux dossiers et ne copier que ce qui est nouveau ou modifié, dans un sens ou dans les deux. Rien n'est jamais supprimé
- Une limite de vitesse, permanente ou seulement pendant un jeu
- Suivre, mettre en pause ou annuler les transferts depuis le panneau du plugin, à la manette
- Les petits fichiers partent en groupe, ce qui accélère beaucoup les dossiers qui en sont remplis

**Gestion des fichiers**
- Jusqu'à quatre panneaux côte à côte, à la largeur de ton choix : ton appareil, le Deck, sa carte SD, tes serveurs
- Copier, déplacer, renommer, créer, envoyer et télécharger, avec glisser-déposer et raccourcis clavier
- Recherche dans les sous-dossiers, avec les résultats au fur et à mesure
- Annuler un renommage, un déplacement ou une mise à la corbeille avec Ctrl+Z
- Analyse du stockage : les plus gros dossiers et fichiers, les fichiers identiques, et ce que laissent les jeux désinstallés
- Corbeille partagée avec le mode Bureau, qui peut se vider seule après 7, 30 ou 90 jours, favoris, historique avec recherche
- Copier les sauvegardes d'un jeu dans une archive datée, puis les restaurer ([détail](#sauvegardes-de-jeux))
- Les captures d'écran et les vidéos de tous les jeux au même endroit, par jeu ou par date. Les clips enregistrés avec Steam se téléchargent en MP4 ordinaires
- Ajouter un `.exe`, un `.sh` ou un `.AppImage` à Steam d'un clic droit, avec la version de Proton de ton choix
- Modifier les options de lancement de chaque jeu, Steam ou non, depuis l'onglet Jeux
- Changer les droits : lecture, écriture et exécution, y compris pour tout un dossier
- Exécuter un script sur le Deck et suivre sa sortie, si tu l'autorises
- Jeux Steam et non Steam avec leurs jaquettes ou en liste, triés et filtrés, avec un accès direct à leurs dossiers
- Choisir sa propre image comme jaquette d'un jeu

**Ouverture des fichiers**
- Vignettes et aperçus des images, vidéos, sons, PDF et fichiers texte
- Éditeur de texte pour les fichiers de configuration, qui conserve leur encodage et signale un fichier modifié entre-temps
- Archives `.zip`, `.rar`, `.7z` et `.tar` (aussi `.gz`, `.xz`, `.bz2`, `.zst`) extraites sur le Deck, y compris les `.zip`, `.rar` et `.7z` protégées par un mot de passe
- Voir le contenu d'une archive et n'en extraire que les fichiers voulus
- Archives `.zip` et `.tar.zst` créées sur le Deck

L'interface existe en français et en anglais, en sombre et en clair, pour ordinateur et téléphone. La taille des vignettes, des jaquettes et des listes se règle sur chaque appareil, et le menu de gauche peut se réduire à ses icônes.

| Jeux | Transferts |
|:---:|:---:|
| <img src="docs/img/fr/games.webp" alt="Les jeux avec leurs jaquettes"> | <img src="docs/img/fr/transfers.webp" alt="Un transfert en pause"> |
| **Options de lancement** | **Exécution d'un script** |
| <img src="docs/img/fr/options.webp" alt="Modification des options de lancement d'un jeu"> | <img src="docs/img/fr/script.webp" alt="La sortie d'un script, puis sa demande de mot de passe"> |
| **Captures et vidéos** | **Sauvegardes de jeux** |
| <img src="docs/img/fr/shots.webp" alt="Les captures et vidéos de Steam, classées par jeu"> | <img src="docs/img/fr/saves.webp" alt="Copie et restauration des sauvegardes d'un jeu"> |

## Installer

1. Installe [Decky Loader](https://decky.xyz) sur ton Deck.
2. Dans les réglages de Decky, active le mode développeur.
3. Dans la section développeur, installe le ZIP de DeckDrop depuis le fichier ou son URL.
4. Ouvre DeckDrop dans le menu d'accès rapide, puis choisis « Ouvrir avec un QR code ».

URL à coller à l'étape 3, pour la version 0.3.0 :

```
https://github.com/MrDDream/DeckDrop/releases/download/v0.3.0/DeckDrop-v0.3.0.zip
```

Le ZIP est aussi sur la [page des versions](https://github.com/MrDDream/DeckDrop/releases/latest). Tu peux aussi [le construire toi-même](#développement).

Le plugin demande à GitHub si une version plus récente existe, au plus toutes les six heures et quand son panneau est ouvert. La mise à jour passe par Decky, qui demande ta confirmation.

## Utilisation

### Adresse

Le plugin affiche une adresse du type `http://192.168.1.20:8787`. `http://steamdeck.local:8787` marche aussi si ton appareil sait trouver les noms en `.local` ; remplace `steamdeck` si tu as renommé ton Deck. N'oublie pas le port.

### Démarrage et veille

DeckDrop ne démarre pas tout seul avec le Deck : active-le dans son panneau. Pour qu'il soit toujours allumé, active « Démarrer avec le Deck » dans les paramètres du plugin (roue dentée). Une fois allumé, il reste actif en arrière-plan, même pendant un jeu.

Pendant un transfert, DeckDrop demande à SteamOS de ne pas se mettre en veille, même avec le bouton d'alimentation. Le bouton « Tester », dans les paramètres, indique si SteamOS accepte.

### Serveurs

Le Deck fait lui-même le transfert : tu peux fermer la page.

| Serveur | Copie interrompue vers le serveur | Copie interrompue vers le Deck |
|---|---|---|
| SFTP, SMB | Reprend au même endroit | Reprend au même endroit |
| FTP, FTPS | Reprend au même endroit, si le serveur le permet | Reprend au même endroit |
| WebDAV, S3 | Ce fichier recommence | Reprend au même endroit |

Une suppression interrompue n'est jamais relancée toute seule.

### Ouvrir un dossier de ton ordinateur

Chrome et Edge peuvent ouvrir directement un dossier de ton disque, mais seulement depuis une page HTTPS. DeckDrop répond en HTTPS à la même adresse et sur le même port :

1. Ouvre l'adresse affichée par le plugin en remplaçant `http://` par `https://`.
2. Le navigateur affiche un avertissement, car le certificat est créé par ton Deck. Choisis « Paramètres avancés », puis continue.
3. Clique sur « Choisir un dossier ». Le navigateur refuse les dossiers système et le disque `C:` entier.

Firefox et Safari ne le permettent pas : envoie des fichiers ou un dossier, et récupère les autres par téléchargement.

### Sauvegardes de jeux

Fais un clic droit sur un jeu, puis « Sauvegardes… ». DeckDrop propose les dossiers où les jeux rangent d'habitude leurs sauvegardes ; s'il manque le bon, ajoute-le toi-même, il sera retenu. Les copies sont des fichiers `.zip` dans le dossier `DeckDrop` de ton dossier personnel.

Ferme le jeu avant de restaurer. Les sauvegardes actuelles sont d'abord copiées. Si le jeu utilise Steam Cloud, Steam peut ensuite demander quelle version garder : choisis la version locale.

### Exécuter des scripts

Fais un clic droit sur un fichier `.sh`, `.bash` ou `.py`, puis « Exécuter… ». Une fenêtre montre la sortie au fur et à mesure, et permet de répondre au script ou de l'arrêter. C'est désactivé par défaut : active « Exécuter des scripts » dans les paramètres du plugin. Le mot de passe de DeckDrop doit être actif.

Les scripts tournent avec l'utilisateur `deck`. Si l'un d'eux utilise `sudo`, la fenêtre demande le mot de passe de cet utilisateur, que SteamOS ne définit pas au départ : crée-le avec `passwd` en mode Bureau. DeckDrop ne l'enregistre jamais. Passe par l'adresse en `https://` avant de le taper, sinon il circule en clair sur ton réseau.

Les scripts qui ouvrent une fenêtre ne sont pas pris en charge.

### Où sont gardés les réglages

Favoris, réglages et serveurs sont gardés par le plugin et communs à tous tes appareils. Les paramètres du plugin (roue dentée) permettent de les laisser plutôt dans chaque navigateur. Les serveurs y sont alors chiffrés avec une clé qui reste sur le Deck : le navigateur ne peut pas lire leurs mots de passe. Après un redémarrage, un transfert qui utilise un tel serveur attend que tu rouvres la page.

## Sécurité

- L'interface utilise HTTP par défaut : le code, les mots de passe d'archives et tes fichiers circulent **en clair**. L'adresse en `https://` les chiffre, mais aucune autorité ne garantit son certificat. N'utilise DeckDrop que sur un réseau de confiance.
- Un code est demandé par défaut. Tu peux le changer ou le désactiver dans le plugin. Les paramètres de l'interface montrent les appareils connectés, et permettent d'en déconnecter un seul.
- Seuls les appareils du réseau local sont acceptés.
- Les mots de passe des serveurs ne sont jamais renvoyés en clair au navigateur. Si tu désactives le code de DeckDrop, tout appareil du réseau peut utiliser ces connexions.
- L'exécution de scripts est désactivée par défaut, et impossible sans le mot de passe de DeckDrop. Une fois activée, toute personne qui peut se connecter peut lancer des commandes sur le Deck.
- Le plugin tourne avec l'utilisateur normal `deck`, jamais en root.

## Développement

Il faut Go 1.27, Node, pnpm et Python 3.

```sh
make install
make zip       # construit out/DeckDrop-vX.Y.Z.zip
make test      # tests du serveur et du plugin
make test-sudo # demande de mot de passe avec le vrai sudo (Docker)
make page      # démo publique dans docs/demo, avec un faux Deck dans le navigateur
make demo      # faux Steam Deck (Docker) : interface sur le port 8790, panneau sur le 8791
make e2e       # tests d'interface (lancer d'abord « pnpm exec playwright install chromium » dans tests/)
```

Les tests tournent aussi sur GitHub à chaque envoi sur `main` et à chaque pull request.

Pour publier une version, change-la dans `package.json` et dans l'URL du ZIP des deux README, puis crée sur GitHub une version nommée `vX.Y.Z`. GitHub vérifie la version, construit `DeckDrop-vX.Y.Z.zip` et le joint.

En cas de problème, « Rapport de bug », dans les paramètres de l'interface, prépare un texte à joindre à un signalement, sans noms de fichiers, adresses ni mots de passe. Relis-le avant de le partager.

## Licence

GPL-3.0 ou ultérieure. Les connexions aux serveurs utilisent [rclone](https://rclone.org) (MIT). Développé avec l'aide d'une IA (Claude).

DeckDrop est un projet indépendant, sans lien avec Valve ni Decky Loader. Les jeux visibles sur les images sont inventés.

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
- Rien n'est écrasé sans ton accord : garder les deux, remplacer ou ignorer
- Les petits fichiers partent en groupe, ce qui accélère beaucoup les dossiers qui en sont remplis

**Gestion des fichiers**
- Jusqu'à quatre panneaux côte à côte, à la largeur de ton choix : ton appareil, le Deck, sa carte SD, tes serveurs
- Copier, déplacer, renommer, créer, envoyer et télécharger, avec glisser-déposer et raccourcis clavier
- Corbeille partagée avec le mode Bureau, favoris, historique avec recherche, stockage par catégorie
- Jeux Steam et non Steam avec leurs jaquettes ou en liste, et accès direct à leurs dossiers

**Ouverture des fichiers**
- Vignettes et aperçus des images, vidéos et sons
- Éditeur de texte pour les fichiers de configuration, qui conserve leur encodage et signale un fichier modifié entre-temps
- Archives `.zip`, `.rar`, `.7z` et `.tar` (aussi `.gz`, `.xz`, `.bz2`, `.zst`) extraites sur le Deck, sauf celles protégées par un mot de passe

L'interface existe en français et en anglais, en sombre et en clair, pour ordinateur et téléphone.

| Jeux | Transferts |
|:---:|:---:|
| <img src="docs/img/fr/games.webp" alt="Les jeux avec leurs jaquettes"> | <img src="docs/img/fr/transfers.webp" alt="Un transfert en pause"> |

## Installer

1. Installe [Decky Loader](https://decky.xyz) sur ton Deck.
2. Dans les réglages de Decky, active le mode développeur.
3. Dans la section développeur, installe le ZIP de DeckDrop depuis le fichier ou son URL.
4. Ouvre DeckDrop dans le menu d'accès rapide, puis choisis « Ouvrir avec un QR code ».

URL à coller à l'étape 3, pour la version 0.1.2 :

```
https://github.com/MrDDream/DeckDrop/releases/download/v0.1.2/DeckDrop-v0.1.2.zip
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

### Où sont gardés les réglages

Favoris, réglages et serveurs sont gardés par le plugin et communs à tous tes appareils. Les paramètres du plugin (roue dentée) permettent de les laisser plutôt dans chaque navigateur. Les serveurs y sont alors chiffrés avec une clé qui reste sur le Deck : le navigateur ne peut pas lire leurs mots de passe. Après un redémarrage, un transfert qui utilise un tel serveur attend que tu rouvres la page.

## Sécurité

- L'interface utilise HTTP par défaut : le code et tes fichiers circulent **en clair**. L'adresse en `https://` les chiffre, mais aucune autorité ne garantit son certificat. N'utilise DeckDrop que sur un réseau de confiance.
- Un code est demandé par défaut. Tu peux le changer ou le désactiver dans le plugin.
- Seuls les appareils du réseau local sont acceptés.
- Les mots de passe des serveurs ne sont jamais renvoyés en clair au navigateur. Si tu désactives le code de DeckDrop, tout appareil du réseau peut utiliser ces connexions.
- Le plugin tourne avec l'utilisateur normal `deck`, jamais en root.

## Développement

Il faut Go 1.27, Node, pnpm et Python 3.

```sh
make install
make zip       # construit out/DeckDrop-vX.Y.Z.zip
make test      # tests du serveur et du plugin
make page      # démo publique dans docs/demo, avec un faux Deck dans le navigateur
make demo      # faux Steam Deck (Docker) : interface sur le port 8790, panneau sur le 8791
make e2e       # tests d'interface (lancer d'abord « pnpm exec playwright install chromium » dans tests/)
```

Pour publier une version, crée sur GitHub une version nommée `vX.Y.Z` et joins-y `DeckDrop-vX.Y.Z.zip`.

## Licence

GPL-3.0 ou ultérieure. Les connexions aux serveurs utilisent [rclone](https://rclone.org) (MIT). Développé avec l'aide d'une IA (Claude).

DeckDrop est un projet indépendant, sans lien avec Valve ni Decky Loader. Les jeux visibles sur les images sont inventés.

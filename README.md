<div align="center">

<img src="docs/icon.svg" width="96" alt="">

# DeckDrop

**Your Steam Deck's files, in your browser.**

[Website](https://mrddream.github.io/DeckDrop/) · [Try it in your browser](https://mrddream.github.io/DeckDrop/demo/?lang=en) · [Install](#install) · [Français](README.fr.md)

<img src="docs/img/en/hero.webp" alt="DeckDrop on a computer, a handheld console and a phone">

</div>

DeckDrop is a [Decky Loader](https://decky.xyz) plugin. Switch it on, scan the QR code, then move files between your computer, your phone, your Deck and your servers. No cable, no SSH, nothing to install on the other device.

## What it does

**Copies that finish**
- Interrupted copies resume where they stopped, including after a Wi-Fi drop, or once you switch DeckDrop back on after a restart of the Deck ([details by server](#servers))
- Pause, resume, and retry only the files that failed
- Nothing is overwritten without your say: keep both, replace or skip
- Small files are sent in groups, which makes folders full of them much faster

**File management**
- Up to four panes side by side, which you can resize: your device, the Deck, its SD card, your servers
- Copy, move, rename, create, upload and download, with drag and drop and keyboard shortcuts
- Trash shared with Desktop Mode, favorites, searchable history, storage by category
- Steam and non-Steam games with their cover art or as a list, and direct access to their folders

**Opening files**
- Thumbnails and previews for pictures, videos and sound
- A text editor for configuration files, which keeps their encoding and warns you if the file changed meanwhile
- `.zip`, `.rar`, `.7z` and `.tar` archives (also `.gz`, `.xz`, `.bz2`, `.zst`) extracted on the Deck, except password-protected ones

The interface comes in English and French, dark and light, for computers and phones.

| Games | Transfers |
|:---:|:---:|
| <img src="docs/img/en/games.webp" alt="Games with their cover art"> | <img src="docs/img/en/transfers.webp" alt="A paused transfer"> |

## Install

1. Install [Decky Loader](https://decky.xyz) on your Deck.
2. In Decky's settings, turn on developer mode.
3. In the developer section, install the DeckDrop ZIP from its file or URL.
4. Open DeckDrop in the quick access menu, then choose "Open with a QR code".

URL to paste in step 3, for version 0.1.2:

```
https://github.com/MrDDream/DeckDrop/releases/download/v0.1.2/DeckDrop-v0.1.2.zip
```

The ZIP is also on the [releases page](https://github.com/MrDDream/DeckDrop/releases/latest). You can also [build it yourself](#development).

The plugin checks GitHub for a newer version at most every six hours, while its panel is open. Updates go through Decky, which asks you to confirm.

## Using it

### Address

The plugin shows an address such as `http://192.168.1.20:8787`. `http://steamdeck.local:8787` also works if your device can find `.local` names; replace `steamdeck` if you renamed your Deck. Don't forget the port.

### Starting and sleeping

DeckDrop doesn't start by itself when the Deck starts: switch it on in its panel. To have it always on, turn on "Start with the Deck" in the plugin's settings (gear icon). Once on, it keeps running in the background, even during a game.

While files are being transferred, DeckDrop asks SteamOS not to go to sleep, including with the power button. The "Test" button in the settings tells you whether SteamOS agrees.

### Servers

The Deck does the transfer itself, so you can close the page.

| Server | Interrupted copy to the server | Interrupted copy to the Deck |
|---|---|---|
| SFTP, SMB | Resumes where it stopped | Resumes where it stopped |
| FTP, FTPS | Resumes where it stopped, if the server allows it | Resumes where it stopped |
| WebDAV, S3 | That file starts again | Resumes where it stopped |

Interrupted deletions are never restarted on their own.

### Opening a folder of your computer

Chrome and Edge can open a folder of your disk directly, but only from an HTTPS page. DeckDrop answers in HTTPS on the same address and port:

1. Open the address shown by the plugin, with `https://` instead of `http://`.
2. The browser shows a warning, because the certificate was made by your Deck. Choose "Advanced", then continue.
3. Click "Choose a folder". The browser refuses system folders and a whole `C:` drive.

Firefox and Safari don't allow this: upload files or folders instead, and download the others.

### Where settings are kept

Favorites, settings and servers are kept by the plugin and shared by all your devices. The plugin's settings (gear icon) let you keep them in each browser instead. Servers are then encrypted with a key that stays on the Deck, so the browser can't read their passwords. After a restart, a transfer that uses such a server waits until you open the page again.

## Security

- The interface uses HTTP by default: the code and your files travel **unencrypted**. The `https://` address encrypts them, but no authority vouches for its certificate. Only use DeckDrop on a network you trust.
- A code is required by default. You can change it or turn it off in the plugin.
- Only devices on the local network are accepted.
- Server passwords are never sent back to the browser in readable form. If you turn off the DeckDrop code, any device on the network can use these connections.
- The plugin runs as the normal `deck` user, never as root.

## Development

You need Go 1.27, Node, pnpm and Python 3.

```sh
make install
make zip                  # builds out/DeckDrop-vX.Y.Z.zip
make test                 # server and plugin tests
make page                 # public demo in docs/demo, with a made-up Deck in the browser
make demo LANGUE=en       # simulated Steam Deck (Docker): interface on port 8790, panel on 8791
make e2e                  # interface tests (run "pnpm exec playwright install chromium" in tests/ first)
```

To publish a version, create a GitHub release named `vX.Y.Z` and attach `DeckDrop-vX.Y.Z.zip`.

Code comments are in French.

## License

GPL-3.0 or later. Server connections use [rclone](https://rclone.org) (MIT). Built with the help of an AI (Claude).

DeckDrop is an independent project, not affiliated with Valve or Decky Loader. The games shown in the pictures are made up.

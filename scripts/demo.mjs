// Démo sans Steam Deck, lancée dans un conteneur par « make demo ».
// Faux dossier personnel + vrai serveur + pont vers le panneau simulé.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { basename, dirname, extname, join, normalize } from "node:path";
import { createInterface } from "node:readline";
import { crc32, deflateSync } from "node:zlib";

const [WEB_PORT, PANEL_PORT] = [8790, 8791];
const home = "/home/deck";
const steam = `${home}/.local/share/Steam/steamapps`;
const MB = 1 << 20;
// make demo LANGUE=en donne des noms anglais aux faux fichiers.
const say = (fr, en) => (process.env.LANGUE === "en" ? en : fr);
const sd = `/run/media/deck/${say("CarteSD", "SDCard")}`;
const [downloads, emulators, shared] = [`${home}/Downloads`, say("Émulateurs", "Emulators"), say("/partage/Maison", "/partage/Home")];

// Image PNG simple : dégradé, soleil et collines, pour des jaquettes inventées.
function cover(hue, width = 300, height = 450) {
  const rgb = (h, s, l) => [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  });
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const hill = (n) => height * (0.55 + n * 0.13) + Math.sin(x / (38 + n * 21) + hue + n * 2) * (34 - n * 6);
      let color = rgb((hue + y / 9) % 360, 0.65, 0.3 + (0.4 * y) / height);
      if (Math.hypot(x - width * 0.66, y - height * 0.3) < 46) color = rgb((hue + 50) % 360, 0.95, 0.82);
      for (let n = 0; n < 3; n++) if (y > hill(n)) color = rgb((hue + 190) % 360, 0.5, 0.3 - n * 0.09);
      raw.set(color, y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// Petite mélodie, en WAV.
function melody() {
  const rate = 16_000;
  const notes = [262, 330, 392, 523, 392, 330, 262, 196, 262, 330, 392, 523, 659, 523, 392, 262];
  const each = rate * 0.3;
  const out = Buffer.alloc(44 + notes.length * each * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(out.length - 44, 40);
  notes.forEach((hz, n) => {
    for (let i = 0; i < each; i++) out.writeInt16LE(Math.round(9000 * Math.exp((-4 * i) / each) * Math.sin((2 * Math.PI * hz * i) / rate)), 44 + (n * each + i) * 2);
  });
  return out;
}

// Archive ZIP sans compression.
function zip(files) {
  const [parts, index] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [path, data] = [Buffer.from(name), Buffer.from(text)];
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x800, 2); // noms en UTF-8
    common.writeUInt32LE(0x5c210000, 6);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(path.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from("PK\x03\x04"), common, path, data);
    index.push(Buffer.from("PK\x01\x02\x14\x00"), common, tail, path);
    at += 30 + path.length + data.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(Object.keys(files).length, 4);
  end.writeUInt16LE(Object.keys(files).length, 6);
  end.writeUInt32LE(directory.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, directory, Buffer.from("PK\x05\x06"), end]);
}

// Petit PDF de texte, une liste de lignes par page.
function pdf(pages) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  pages.forEach((lines, i) => {
    const text = lines.map((line, n) => `BT /F1 ${n ? 13 : 26} Tf 64 ${760 - (n ? 26 + n * 22 : 0)} Td (${line}) Tj ET`).join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const at = objects.map((body, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return start;
  });
  const table = out.length;
  out += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

// Petite icône : un disque clair sur fond uni.
const icon = (hue) => cover(hue, 64, 64);

// Titres fictifs : [identifiant, nom, taille en Go, teinte ou rien pour une vignette automatique].
const games = [
  [9100010, say("Les Brumes d'Orval", "Mists of Orval"), 62, 265], [9100020, say("Turbo Comète", "Turbo Comet"), 18, 12], [9100030, say("Petit Potager", "Little Garden"), 2.4, 95],
  [9100040, say("Néon Samouraï", "Neon Samurai"), 41, 310], [9100050, say("Abysses : le Réveil", "Abyss: Awakening"), 74, 195], [9100060, say("Taverne & Dragons", "Tavern & Dragons"), 9.6, 30],
  [9100070, say("Station Polaire 7", "Polar Station 7"), 27, undefined], [9100080, say("Voltige", "Skybound"), 1.1, 170],
];
const card = `${sd}/steamapps`;
const gameFiles = {};
games.forEach(([id, name, size, hue], i) => {
  const lib = i > 4 ? card : steam;
  const dir = name.replace(/[:&]/g, "").replace(/ +/g, " ");
  const played = Math.floor(Date.now() / 1000) - i * 90_000;
  gameFiles[`${lib}/appmanifest_${id}.acf`] =
    `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"name"\t\t"${name}"\n\t"installdir"\t\t"${dir}"\n\t"SizeOnDisk"\t\t"${Math.round(size * 2 ** 30)}"\n\t"LastPlayed"\t\t"${played}"\n}\n`;
  gameFiles[`${lib}/common/${dir}/jeu.exe`] = 90 * MB;
  gameFiles[`${lib}/common/${dir}/data/textures.pak`] = Math.min(size * 1024, 900) * MB;
  gameFiles[`${steam}/compatdata/${id}/pfx/drive_c/users/steamuser/Documents/sauvegarde.sav`] = 40_000;
  // Sauvegardes : dans « Mes jeux », et dans le dossier suivi par Steam Cloud pour un jeu sur deux.
  for (const n of [1, 2, 3]) gameFiles[`${steam}/compatdata/${id}/pfx/drive_c/users/steamuser/Documents/My Games/${dir}/Saves/${say("partie", "slot")}${n}.sav`] = 180_000 * n;
  if (i % 2 === 0) gameFiles[join(dirname(steam), `userdata/77/${id}/remote/${say("profil", "profile")}.dat`)] = 64_000;
  if (hue !== undefined) gameFiles[`${steam}/../appcache/librarycache/${id}/library_600x900.png`.replace("/steamapps/..", "")] = cover(hue);
  // Captures d'écran, rangées comme le fait Steam.
  for (let n = 0; hue !== undefined && n < i % 4; n++) {
    const day = `2026${String(11 - n).padStart(2, "0")}${String(10 + i).padStart(2, "0")}`;
    gameFiles[join(dirname(steam), `userdata/77/760/remote/${id}/screenshots/${day}2015${String(10 + n)}_1.png`)] = cover(hue + n * 35, 640, 400);
  }
  // Vidéos enregistrées avec Steam : un dossier de morceaux et une image.
  if (hue !== undefined && i < 2) {
    const dir = join(dirname(steam), `userdata/77/gamerecordings/clips/clip_${id}_2026112${i}_191500`);
    gameFiles[`${dir}/thumbnail.jpg`] = cover(hue + 20, 640, 400);
    for (const name of readdirSync("/demo/clip")) gameFiles[`${dir}/video/fg_${id}_2026112${i}_191500/${name}`] = readFileSync(`/demo/clip/${name}`);
  }
  // L'icône carrée porte le nom de son empreinte, comme dans Steam.
  if (i !== 2) gameFiles[`${steam}/../appcache/librarycache/${id}/${String(id).padStart(40, "0")}.png`.replace("/steamapps/..", "")] = icon(hue ?? 210);
});

// Jeux non Steam : leur taille n'est annoncée nulle part, DeckDrop la mesure.
const outside = [[say("Rivages", "Shorelines"), 5.2], [say("Le Phare", "The Lighthouse"), 0.8]];
const shortcuts = outside.map(([name]) => ({ name, exe: `"${home}/Games/${name}/${name}.exe"` }));
const text = (key, value) => `\x01${key}\0${value}\0`;
const shortcutsFile = join(dirname(steam), "userdata/77/config/shortcuts.vdf");
const shortcutsData = () => Buffer.concat([
  Buffer.from("\0shortcuts\0"),
  ...shortcuts.flatMap(({ name, exe }, i) => [Buffer.from(`\0${i}\0\x02appid\0`), Buffer.from([i + 1, 2, 3, 200]), Buffer.from(`${text("AppName", name)}${text("Exe", exe)}\x08`)]),
  Buffer.from("\x08\x08"),
]);
gameFiles[shortcutsFile] = shortcutsData();
for (const [name, size] of outside) {
  gameFiles[`${home}/Games/${name}/${name}.exe`] = 40 * MB;
  gameFiles[`${home}/Games/${name}/data.pak`] = size * 1024 * MB;
}

// Script d'essai : une question, une progression, puis un mot de passe. Aucun vrai sudo ici.
const script = `#!/bin/bash
read -p "${say("Ton prénom : ", "Your name: ")}" name
echo "${say("Bonjour", "Hello")} $name"
for n in 20 40 60 80 100; do printf "\\r${say("Nettoyage :", "Cleaning:")} $n %%"; sleep 0.6; done
echo
read -s -p "${say("[sudo] Mot de passe de deck : ", "[sudo] password for deck: ")}" secret
echo
echo "${say("Simulation : tape ce que tu veux, rien n'est vérifié.", "Simulation: type anything, nothing is checked.")}"
echo "${say("Terminé.", "Done.")}"
`;

const twin = Buffer.alloc(12 * MB, "DeckDrop "); // deux fois le même fichier

// Les gros fichiers sont creux : ils n'occupent pas de mémoire.
const fakeFiles = {
  [`${downloads}/${say("sauvegarde-complète", "full-backup")}.img`]: 700 * MB,
  [`${home}/Downloads/animation.webm`]: readFileSync("/demo/demo.webm"),
  [`${downloads}/${say("mélodie", "melody")}.wav`]: melody(),
  [`${home}/Downloads/mods.zip`]: zip({ [say("lisez-moi.txt", "readme.txt")]: "DeckDrop\n", "textures/été.ini": "[textures]\nqualite=haute\n" }),
  [`${downloads}/${say("fond-ecran", "wallpaper")}.png`]: cover(210, 320, 200),
  [`${home}/Downloads/notes.txt`]: say("Bienvenue dans la démo de DeckDrop !\n", "Welcome to the DeckDrop demo!\n"),
  [`${downloads}/${say("nettoyer-cache", "clean-cache")}.sh`]: script,
  [`${downloads}/${say("Puits sans fond/Puits sans fond", "Bottomless Well/Bottomless Well")}.exe`]: 60 * MB,
  [`${downloads}/${emulators}/configuration.ini`]: "[video]\nresolution=1280x800\n",
  [`${home}/Desktop/${say("Retour au mode Jeu", "Return to Gaming Mode")}.desktop`]: "[Desktop Entry]\n",
  [`${home}/Documents/guide.pdf`]: pdf([[say("Guide de la démo", "Demo guide"), say("Ce PDF s'ouvre sans être téléchargé.", "This PDF opens without being downloaded.")], [say("Deuxième page", "Second page"), say("Les pages se dessinent quand on s'en approche.", "Pages are drawn as you get near them.")]]),
  [`${home}/Documents/${say("film de vacances", "holiday movie")}.mkv`]: twin,
  [`${home}/Videos/${say("vacances", "holiday")}.mkv`]: twin,
  [`${home}/Documents/journal.log`]: Buffer.from(Array.from({ length: 90_000 }, (_, i) => `${String(i + 1).padStart(6, "0")} ${say("démarrage du service de démonstration", "demo service starting")}\n`).join("")),
  ...Object.fromEntries([280, 20, 95, 170, 330, 45].map((hue, i) => [`${home}/Pictures/Captures/capture-0${i + 1}.png`, cover(hue, 640, 400)])),
  [`${home}/Pictures/Captures/clip.webm`]: readFileSync("/demo/demo.webm"),
  [`${home}/Emulation/roms/snes/${say("aventure", "adventure")}.sfc`]: 2 * MB,
  [`${home}/Emulation/saves/${say("aventure", "adventure")}.srm`]: 8192,
  [`${home}/.bashrc`]: "# fichier caché\n",
  [`${sd}/${say("Films/Le voyage", "Movies/The Journey")}.mkv`]: 1500 * MB,
  ...gameFiles,
};
let age = 0;
for (const [path, content] of Object.entries(fakeFiles)) {
  if (path.startsWith("/run/media/") && !existsSync(sd)) continue; // make demo CARTE=non
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === "number" ? "" : content);
  if (typeof content === "number") truncateSync(path, Math.round(content));
  const date = new Date(Date.now() - ++age * 31 * 3600e3);
  utimesSync(path, date, date);
}

execFileSync("tar", ["-czf", `${downloads}/${say("Outil", "Tool")}-Linux-x64.tar.gz`, "-C", downloads, "notes.txt", emulators]);

// Simule l'accord de SteamOS pour rester éveillé.
mkdirSync("/tmp/bin");
writeFileSync("/tmp/bin/systemd-inhibit", "#!/bin/sh\nexec cat\n");
chmodSync("/tmp/bin/systemd-inhibit", 0o755);
mkdirSync("/tmp/reglages");
writeFileSync("/tmp/reglages/deckdrop.json", JSON.stringify({ port: WEB_PORT, enabled: true, auth_enabled: false }));

const server = spawn("/demo/deckdropd", ["-settings", "/tmp/reglages", "-home", home], {
  stdio: ["pipe", "pipe", "inherit"],
  env: { ...process.env, PATH: `/tmp/bin:${process.env.PATH}` },
});
server.on("exit", (code) => process.exit(code ?? 1));
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => server.stdin.end());

const pending = new Map();
const streams = new Set();
let nextId = 1;
createInterface({ input: server.stdout }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.event === "steam") playSteam(m.data);
  else if (m.event) for (const s of streams) s.write(`event: ${m.event}\ndata: ${JSON.stringify(m.data)}\n\n`);
  else {
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  }
});

const ask = (method, params = {}) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    server.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });

// Joue le rôle du client Steam, même sans panneau ouvert.
const launchOptions = new Map([[9100010, "mangohud %command%"]]);
function playSteam({ id, action, data }) {
  if (action === "tools") return ask("steam_result", { id, result: [["proton_experimental", "Proton Experimental"], ["proton_10", "Proton 10.0"]].map(([id, name]) => ({ id, name })) });
  if (action === "options") return ask("steam_result", { id, result: { options: launchOptions.get(data.app) ?? "" } });
  if (action === "set_options") {
    launchOptions.set(data.app, data.options);
    return ask("steam_result", { id, result: true });
  }
  // Comme Steam : l'image choisie est rangée dans « grid ».
  if (action === "set_cover" || action === "clear_cover") {
    const grid = join(dirname(shortcutsFile), "grid");
    mkdirSync(grid, { recursive: true });
    for (const type of ["jpg", "png"]) rmSync(join(grid, `${data.app}p.${type}`), { force: true });
    if (data.image) writeFileSync(join(grid, `${data.app}p.${data.type}`), Buffer.from(data.image, "base64"));
    return ask("steam_result", { id, result: true });
  }
  shortcuts.push({ name: data.name, exe: `"${data.exe}"` });
  writeFileSync(shortcutsFile, shortcutsData());
  ask("steam_result", { id, result: { app: 3_000_000_000 + shortcuts.length } });
}

// Connecte le serveur SFTP d'essai, s'il tourne, puis active le code d'accès.
async function prepare() {
  const post = async (path, body) => {
    const response = await fetch(`http://127.0.0.1:${WEB_PORT}/api/${path}`, {
      method: "POST", headers: { "X-DeckDrop": "1", "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return response.json();
  };
  await post("favorites", { src: "deck", path: `${home}/Downloads`, dir: true, name: "", on: true });
  await post("favorites", { src: "deck", path: `${downloads}/${emulators}/configuration.ini`, dir: false, name: "", on: true });
  const nas = { type: "sftp", name: say("NAS de démo", "Home NAS"), host: "127.0.0.1", port: 12022, user: "marin", password: "secret-marin", start: "/partage" };
  const [root, folder] = [dirname(shared), basename(shared)];
  let saved = await post("remotes", nas);
  if (saved.error === "host_key") saved = await post("remotes", { ...nas, host_key: saved.host_key });
  if (!saved.id) return console.log("serveur SFTP d'essai absent :", saved.message);
  await post("folders", { src: saved.id, path: root, name: folder });
  await post("remotes", { ...nas, id: saved.id, host_key: saved.host_key, start: shared });
  for (const name of [say("Sauvegardes", "Backups"), say("Films", "Movies"), "Photos"]) await post("folders", { src: saved.id, path: shared, name });
  await post("jobs", { kind: "copy", src: "deck", paths: [`${home}/Documents/guide.pdf`, `${home}/Downloads/notes.txt`], dst: saved.id, dir: shared, conflict: "skip" });
}

const local = new BlockList();
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["127.0.0.0", 8], ["100.64.0.0", 10]]) {
  local.addSubnet(net, bits);
}
// Autoriser les scripts depuis ce PC et l'adresse POSTE seulement : ce panneau simulé n'a pas de mot de passe.
const allowed = [process.env.POSTE, ...Object.values(networkInterfaces()).flat().map((x) => x.address)];
const fromHere = (ip = "") => allowed.includes(ip.replace(/^::ffff:/, ""));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };

const panel = createServer(async (req, res) => {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  if (!local.check(req.socket.remoteAddress ?? "") || !(isIP(host) || host === "localhost")) return res.writeHead(403).end();
  const path = new URL(req.url, "http://demo").pathname;
  if (path === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    res.write("\n");
    streams.add(res);
    return req.on("close", () => streams.delete(res));
  }
  if (path === "/call") {
    if (req.method !== "POST" || !req.headers["x-deckdrop-demo"]) return res.writeHead(403).end();
    let body = "";
    for await (const part of req) if ((body += part).length > 10_000) return res.writeHead(413).end();
    let call;
    try {
      call = JSON.parse(body);
    } catch {
      return res.writeHead(400).end();
    }
    if (call.method === "set_scripts" && call.params?.scripts && !fromHere(req.socket.remoteAddress)) {
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Démo : autorise les scripts depuis le PC qui la fait tourner, ou relance avec make demo POSTE=<adresse>." }));
    }
    const id = nextId++;
    pending.set(id, (m) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(m)));
    return server.stdin.write(`${JSON.stringify({ id, method: call.method, params: call.params })}\n`);
  }
  try {
    const name = path === "/" ? "index.html" : normalize(path);
    const data = readFileSync(join("/demo/panneau", name));
    res.writeHead(200, { "Content-Type": types[extname(name)] ?? "application/octet-stream" }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await ask("status"); // attend que le serveur réponde
await prepare().catch((e) => console.log("préparation incomplète :", e.message));
await ask("generate_code");
panel.listen(PANEL_PORT, "0.0.0.0", () => console.log(`Interface : port ${WEB_PORT}, panneau simulé : port ${PANEL_PORT}`));

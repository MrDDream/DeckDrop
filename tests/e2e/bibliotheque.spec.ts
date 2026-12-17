import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { pdf } from "../../web/page/pdf";
import { expect, test, type Deck } from "./deck";

const deckPane = (page: Page) => page.locator("[data-pane=deck]");
const row = (pane: Locator, name: string) => pane.locator(`[data-path$="/${name}"]`);
const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });
const choice = (page: Page, name: string) => page.getByRole("menuitemradio", { name, exact: true });
const mobile = () => test.info().project.name === "mobile";
const picture = readFileSync(new URL("../../web/public/icon-192.png", import.meta.url));

function put(path: string, content: string | Buffer, daysAgo = 0) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  const date = new Date(Date.now() - daysAgo * 86400e3);
  utimesSync(path, date, date);
}

async function start(page: Page, deck: Deck) {
  const { url } = await deck.call("link");
  await page.goto(deck.url + "/" + new URL(url).hash);
  await expect(row(deckPane(page), "Downloads")).toBeVisible();
}

async function enter(page: Page, name: string) {
  const target = row(deckPane(page), name);
  if (mobile()) await target.tap();
  else await target.dblclick();
}

async function menuOf(page: Page, name: string) {
  const target = row(deckPane(page), name);
  if (mobile()) await target.getByRole("button", { name: "Actions" }).tap();
  else await target.click({ button: "right" });
}

async function place(page: Page, name: string) {
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
}

const settings = async (page: Page) => {
  await page.getByRole("button", { name: "Paramètres" }).click();
  return page.getByRole("dialog", { name: "Paramètres" });
};

function steamGame(deck: Deck, id: number, name: string, size: number, played: number) {
  const apps = join(deck.home, ".local/share/Steam/steamapps");
  put(join(apps, `common/${name}/jeu.exe`), "MZ");
  put(join(apps, `appmanifest_${id}.acf`), `"AppState"\n{\n"appid" "${id}"\n"name" "${name}"\n"installdir" "${name}"\n"SizeOnDisk" "${size}"\n"LastPlayed" "${played}"\n}\n`);
}

test("jeux : tri et filtre, gardés après un rechargement", async ({ page, deck }, info) => {
  steamGame(deck, 11, "Zèbre", 900 * 2 ** 20, 1700000000);
  steamGame(deck, 12, "Abeille", 100 * 2 ** 20, 1600000000);
  await start(page, deck);
  await place(page, "Jeux");
  const names = page.locator("[data-pane=games] li");
  const sort = async (name: string) => {
    await page.getByRole("button", { name: "Trier et filtrer" }).click();
    await choice(page, name).click();
  };
  await expect(names).toHaveCount(4);
  await expect(names.first()).toContainText("Zèbre");
  await sort("Nom");
  await expect(names.first()).toContainText("Abeille");
  await sort("Taille");
  await expect(names.first()).toContainText("Zèbre");
  await page.getByRole("button", { name: "Trier et filtrer" }).click();
  await expect(choice(page, "Taille")).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: info.outputPath("tri.png") });
  await choice(page, "Non Steam").click();
  await expect(names).toHaveCount(1);
  await page.reload();
  await expect(names).toHaveCount(1);
  await expect(names).toContainText("Raccourci");
  await sort("Sur carte SD ou disque externe");
  await page.getByRole("button", { name: "Afficher tous les jeux" }).click();
  await expect(names).toHaveCount(4);
});

test("jaquette : image choisie sur l'appareil, envoyée à Steam", async ({ page, deck }, info) => {
  let sent: any;
  deck.onEvent = ({ event, data }) => {
    if (event !== "steam") return;
    sent = data;
    if (data.action === "set_cover") put(join(deck.home, ".local/share/Steam/userdata/77/config/grid/3355640321p.jpg"), Buffer.from(data.data.image, "base64"));
    void deck.call("steam_result", { id: data.id, result: true });
  };
  await start(page, deck);
  await place(page, "Jeux");
  const open = async () => {
    await page.getByRole("button", { name: "Actions : Raccourci" }).click();
    await item(page, "Changer la jaquette…").click();
  };
  await open();
  const box = page.getByRole("dialog", { name: "Changer la jaquette" });
  await box.getByTestId("cover-file").setInputFiles({ name: "note.png", mimeType: "image/png", buffer: Buffer.from("pas une image") });
  await expect(box.getByRole("alert")).toHaveText("Ton navigateur ne sait pas lire cette image");
  await box.getByTestId("cover-file").setInputFiles({ name: "jaquette.png", mimeType: "image/png", buffer: picture });
  await expect(box.getByRole("img", { name: "Raccourci" })).toBeVisible();
  await box.getByRole("button", { name: "Image entière" }).click();
  await page.screenshot({ path: info.outputPath("jaquette.png") });
  await box.getByRole("button", { name: "Utiliser cette image" }).click();
  await expect(page.getByText("Jaquette changée")).toBeVisible();
  expect(sent.data).toMatchObject({ app: 3355640321, type: "jpg" });
  const shown = page.getByRole("button", { name: "Raccourci", exact: true }).locator("img");
  await expect(shown).toHaveAttribute("src", /cover\?v=\d+/);
  expect(await shown.evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth))).toBe(600);
  await open();
  await box.getByRole("button", { name: "Remettre celle de Steam" }).click();
  await expect(page.getByText("Jaquette de Steam remise")).toBeVisible();
  expect(sent.action).toBe("clear_cover");
});

test("sauvegardes : copier, perdre, restaurer", async ({ page, deck }, info) => {
  const save = join(deck.home, ".local/share/Steam/steamapps/compatdata/4242/pfx/drive_c/users/steamuser/Documents/Jeu Test/partie.sav");
  put(save, "niveau 1");
  put(join(deck.home, "Jeux/Perso/extra/profil.dat"), "profil");
  await start(page, deck);
  await place(page, "Jeux");
  await page.getByRole("button", { name: /^Actions : Jeu/ }).click();
  await item(page, "Sauvegardes…").click();
  const box = page.getByRole("dialog", { name: "Sauvegardes" });
  await expect(box.getByRole("checkbox")).toHaveCount(1);
  await box.getByLabel("Autre dossier du Deck").fill(deck.home);
  await box.getByRole("button", { name: "Ajouter" }).click();
  await expect(box.getByRole("alert")).toBeVisible();
  await box.getByLabel("Autre dossier du Deck").fill(join(deck.home, "Jeux/Perso/extra"));
  await box.getByRole("button", { name: "Ajouter" }).click();
  await expect(box.getByRole("checkbox")).toHaveCount(2);
  await box.getByRole("button", { name: "Sauvegarder maintenant" }).click();
  await expect(page.getByText(/^Sauvegarde créée/)).toBeVisible();
  writeFileSync(save, "perdu");
  await page.screenshot({ path: info.outputPath("sauvegardes.png") });
  await box.getByRole("button", { name: /^Restaurer :/ }).click();
  await page.getByRole("dialog", { name: "Restaurer cette sauvegarde ?" }).getByRole("button", { name: "Restaurer" }).click();
  await expect(page.getByText("Sauvegarde restaurée")).toBeVisible();
  expect(readFileSync(save, "utf8")).toBe("niveau 1");
  await expect(box.getByText("faite avant une restauration")).toBeVisible();
  await box.getByRole("button", { name: "Ouvrir le dossier" }).click();
  await expect(deckPane(page).locator("[data-path$='.zip']")).toHaveCount(2);
});

test("captures d'écran réunies, choisies et téléchargées", async ({ page, deck }, info) => {
  const shots = join(deck.home, ".local/share/Steam/userdata/77/760/remote/4242/screenshots");
  put(join(shots, "20260102100000_1.png"), picture, 3);
  put(join(shots, "20260102110000_1.png"), picture, 3);
  put(join(shots, "thumbnails/20260102110000_1.png"), picture, 3);
  put(join(shots, "../../999/screenshots/20250102110000_1.png"), picture, 300);
  await start(page, deck);
  await place(page, "Captures");
  const pane = page.locator("[data-pane=screenshots]");
  await expect(pane.getByRole("checkbox")).toHaveCount(3);
  await expect(pane.locator("[data-thumb=ready]")).toHaveCount(3);
  await pane.getByRole("button", { name: "Par jeu" }).click();
  await expect(pane.getByRole("region", { name: /Jeu "Test"/ }).getByRole("checkbox")).toHaveCount(2);
  await pane.getByRole("region", { name: /Jeu "Test"/ }).getByRole("button", { name: "Tout choisir" }).click();
  await page.screenshot({ path: info.outputPath("captures.png") });
  const saved = page.waitForEvent("download");
  await pane.getByRole("button", { name: "Télécharger" }).click();
  const list = execFileSync("python3", ["-c", "import sys,zipfile; print(len(zipfile.ZipFile(sys.argv[1]).namelist()))", await (await saved).path()]).toString().trim();
  expect(list).toBe("2");
  await pane.getByRole("button", { name: "Annuler la sélection" }).last().click();
  await pane.getByRole("button", { name: /^Jeu n° 999/ }).click();
  await expect(page.getByRole("dialog").getByRole("img")).toBeVisible();
});

test("vidéos de Steam : avec les captures, téléchargées en MP4", async ({ page, deck }, info) => {
  const user = join(deck.home, ".local/share/Steam/userdata/77");
  const clip = join(user, "gamerecordings/clips/clip_4242_20260103_101500");
  const parts = new URL("../../backend/src/internal/clips/testdata/fg_620_20260102_030405/", import.meta.url);
  for (const name of readdirSync(parts)) put(join(clip, "video/fg_4242_20260103_101500", name), readFileSync(new URL(name, parts)));
  put(join(clip, "thumbnail.jpg"), picture);
  put(join(user, "760/remote/4242/screenshots/20260102100000_1.png"), picture);
  await start(page, deck);
  await place(page, "Captures");
  const pane = page.locator("[data-pane=screenshots]");
  await expect(pane.locator("[data-thumb=ready]")).toHaveCount(2);
  await expect(pane.getByText("0:06")).toBeVisible();
  await page.screenshot({ path: info.outputPath("videos.png") });
  await pane.getByRole("button", { name: "Afficher", exact: true }).click();
  await choice(page, "Vidéos").click();
  await expect(pane.getByRole("checkbox")).toHaveCount(1);
  await pane.getByRole("button", { name: /^Vidéo, Jeu "Test"/ }).click();
  const box = page.getByRole("dialog");
  // Le MP4 assemblé se lit, et on peut y avancer.
  const video = box.locator("video");
  await expect(box.getByText(/^0:06 · /)).toBeVisible();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => [v.videoWidth, Math.round(v.duration)])).toEqual([480, 6]);
  await video.evaluate((v: HTMLVideoElement) => (v.pause(), (v.currentTime = 4.5)));
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.seeking && v.readyState >= 2 && v.currentTime)).toBe(4.5);
  await page.screenshot({ path: info.outputPath("lecture.png") });
  const saved = page.waitForEvent("download");
  await box.getByRole("button", { name: "Télécharger" }).first().click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^Jeu Test 2026-01-03 \d\d\.15\.00\.mp4$/);
  expect(readFileSync((await file.path())!).subarray(4, 8).toString()).toBe("ftyp");
});

test("messages sur un navigateur ancien", async ({ page, deck }, info) => {
  test.skip(info.project.name === "mobile", "clavier");
  // Safari 16 et Firefox 124 ne connaissent pas « popover ».
  await page.addInitScript(() => {
    for (const name of ["showPopover", "hidePopover", "togglePopover"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    Element.prototype.matches = new Proxy(Element.prototype.matches, {
      apply(real, self, [selector]) {
        if (String(selector).includes("popover-open")) throw new DOMException("sélecteur inconnu", "SyntaxError");
        return Reflect.apply(real, self, [selector]);
      },
    });
  });
  await start(page, deck);
  await page.addStyleTag({ content: "[popover] { display: flex !important; }" }); // attribut ignoré lui aussi
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("status")).toContainText("Rien à annuler");
  await expect(page.getByRole("navigation")).toBeVisible();
});

test("menu de gauche réduit aux icônes, puis gardé ainsi", async ({ page, deck }, info) => {
  const phone = info.project.name === "mobile";
  await start(page, deck);
  const side = page.getByRole("navigation", { name: "Emplacements" });
  const reduce = page.getByRole("button", { name: "Réduire le menu" });
  if (phone) {
    // Sur un téléphone, le menu s'ouvre à la demande et garde ses noms.
    await expect(reduce).toBeHidden();
    await page.evaluate(() => localStorage.setItem("menu", "false"));
    await page.reload();
    await page.getByRole("button", { name: "Emplacements" }).click();
    return expect(side.getByText("Jeux", { exact: true })).toBeVisible();
  }
  const width = async () => Math.round((await side.boundingBox())!.width);
  expect(await width()).toBe(240);
  await reduce.click();
  expect(await width()).toBe(56);
  await expect(side.getByText("Jeux", { exact: true })).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Agrandir le menu" })).toBeVisible();
  // Les icônes gardent leur nom au survol, et servent comme avant.
  const games = side.getByRole("button", { name: "Jeux", exact: true });
  await expect(games).toHaveAttribute("title", "Jeux");
  await games.click();
  await expect(page.locator("[data-pane=games]")).toBeVisible();
  await expect(side.getByRole("button", { name: "Ajouter un serveur" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("reduit.png") });
  await page.keyboard.press("Control+b");
  expect(await width()).toBe(240);
  await page.getByRole("button", { name: "Paramètres" }).click();
  await page.getByRole("switch", { name: "Réduire le menu aux icônes" }).click();
  await page.keyboard.press("Escape");
  expect(await width()).toBe(56);
});

test("menus au clavier", async ({ page, deck }, info) => {
  test.skip(info.project.name === "mobile", "clavier");
  put(join(deck.home, ".local/share/Steam/userdata/77/760/remote/4242/screenshots/20260102100000_1.png"), picture);
  await start(page, deck);
  await place(page, "Captures");
  const shot = page.locator("[data-pane=screenshots] li button").first();
  const menu = page.getByRole("menu");
  await shot.click({ button: "right" });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem").nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await shot.click({ button: "right" });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog").getByRole("img")).toBeVisible();
});

test("aperçu d'un PDF et d'un long texte", async ({ page, deck }, info) => {
  const outside: string[] = [];
  page.on("console", (m) => m.type() === "error" && outside.push(m.text()));
  const docs = join(deck.home, "Documents");
  put(join(docs, "guide.pdf"), Buffer.from(await pdf([["Guide", "Première page"], ["Suite", "Seconde page"]]).arrayBuffer()));
  put(join(docs, "abime.pdf"), "pas un pdf");
  put(join(docs, "journal.log"), `${"é".repeat(40)}\n`.repeat(80_000)); // plus gros que l'éditeur n'accepte
  put(join(docs, "note.txt"), "bonjour");
  await start(page, deck);
  await enter(page, "Documents");
  await enter(page, "guide.pdf");
  const box = page.getByRole("dialog", { name: "guide.pdf" });
  await expect(box.getByText("2 page(s)")).toBeVisible();
  await expect(box.locator("canvas[data-drawn]").first()).toBeVisible();
  const dark = await box.getByRole("img", { name: "Page 1", exact: true }).evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 100) n++;
    return n;
  });
  expect(dark, "le texte de la page est dessiné").toBeGreaterThan(50);
  await box.getByRole("button", { name: "Agrandir" }).click();
  await expect(box.getByText("125 %")).toBeVisible();
  await page.screenshot({ path: info.outputPath("pdf.png") });
  await box.getByRole("button", { name: "Suivant" }).click();
  const text = page.getByRole("dialog", { name: "journal.log" });
  await expect(text.getByText("Seul le début du fichier est affiché (512 Ko).")).toBeVisible();
  await expect(text.locator("pre")).not.toContainText("�");
  await page.screenshot({ path: info.outputPath("texte.png") });
  await text.getByRole("button", { name: "Suivant" }).click();
  const note = page.getByRole("dialog", { name: "note.txt" });
  await expect(note.locator("pre")).toHaveText("bonjour");
  await note.getByRole("button", { name: "Éditer" }).click();
  await expect(page.locator(".cm-content")).toContainText("bonjour");
  await page.getByRole("button", { name: "Fermer", exact: true }).click();
  await enter(page, "abime.pdf");
  await expect(page.getByText("Ton navigateur ne sait pas lire ce fichier")).toBeVisible();
  expect(outside.filter((m) => /Content Security|Refused/.test(m))).toEqual([]);
  if (mobile()) return;
  await page.keyboard.press("Escape");
  await row(deckPane(page), "note.txt").click();
  await page.keyboard.press("Space");
  await expect(note).toBeVisible();
});

test("contenu d'une archive, puis extraction de quelques fichiers", async ({ page, deck }, info) => {
  const dir = join(deck.home, "Downloads");
  put(join(dir, "src/mods/hd/a.pak"), "aaaa");
  put(join(dir, "src/mods/hd/b.pak"), "bb");
  put(join(dir, "src/lisez-moi.txt"), "lis");
  execFileSync("python3", ["-c", "import shutil,sys; shutil.make_archive(sys.argv[1]+'/mods','zip',sys.argv[1]+'/src')", dir]);
  rmSync(join(dir, "src"), { recursive: true });
  put(join(dir, "secret.7z"), readFileSync(new URL("../../backend/src/internal/jobs/testdata/entete.7z", import.meta.url)));
  await start(page, deck);
  await enter(page, "Downloads");
  await menuOf(page, "mods.zip");
  await item(page, "Voir le contenu").click();
  const box = page.getByRole("dialog", { name: "Contenu de l'archive" });
  await box.getByRole("button", { name: "mods", exact: true }).click();
  await box.getByRole("checkbox", { name: "Sélectionner : mods/hd" }).check();
  await box.getByRole("button", { name: "hd", exact: true }).click();
  await expect(box.getByRole("checkbox", { name: "Sélectionner : mods/hd/a.pak" })).toBeChecked();
  await box.getByRole("checkbox", { name: "Sélectionner : mods/hd/b.pak" }).uncheck();
  await page.screenshot({ path: info.outputPath("archive.png") });
  await box.getByRole("button", { name: "Extraire la sélection (1)" }).click();
  await expect.poll(() => existsSync(join(dir, "mods/a.pak"))).toBe(true);
  expect(readdirSync(join(dir, "mods"))).toEqual(["a.pak"]);
  // Une liste protégée demande le mot de passe avant de se montrer.
  await menuOf(page, "secret.7z");
  await item(page, "Voir le contenu").click();
  await box.getByLabel("Mot de passe").fill("faux");
  await box.getByRole("button", { name: "Ouvrir" }).click();
  await expect(box.getByRole("alert")).toBeVisible();
});

test("annuler un renommage, un déplacement et une mise à la corbeille", async ({ page, deck }, info) => {
  await start(page, deck);
  await enter(page, "Downloads");
  const notes = join(deck.home, "Downloads/notes.txt");
  const undo = page.getByRole("status").getByRole("button", { name: "Annuler" }).last();
  await menuOf(page, "notes.txt");
  await item(page, "Renommer").click();
  await page.getByRole("textbox", { name: "Nom" }).fill("autre.txt");
  await page.getByRole("dialog").getByRole("button", { name: "Renommer" }).click();
  await expect.poll(() => existsSync(join(deck.home, "Downloads/autre.txt"))).toBe(true);
  await page.screenshot({ path: info.outputPath("annuler.png") });
  await undo.click();
  await expect.poll(() => readFileSync(notes, "utf8")).toBe("bonjour");
  await menuOf(page, "notes.txt");
  await item(page, "Mettre à la corbeille").click();
  await expect(page.getByText("Placé dans la corbeille")).toBeVisible();
  expect(existsSync(notes)).toBe(false);
  await undo.click();
  await expect.poll(() => existsSync(notes)).toBe(true);
  await menuOf(page, "notes.txt");
  await item(page, "Couper").click();
  await menuOf(page, "Captures d'écran & co");
  await item(page, "Coller dans ce dossier").click();
  const moved = join(deck.home, "Downloads/Captures d'écran & co/notes.txt");
  await expect(page.getByText("1 élément(s) déplacé(s)")).toBeVisible();
  expect(existsSync(moved)).toBe(true);
  if (mobile()) await undo.click();
  else await page.keyboard.press("Control+z");
  await expect.poll(() => existsSync(notes) && !existsSync(moved)).toBe(true);
  await expect(page.getByText("Action annulée").last()).toBeVisible();
  if (mobile()) return;
  await page.waitForTimeout(700);
  await page.keyboard.press("Control+z");
  await expect(page.getByText("Rien à annuler")).toBeVisible();
});

test("doublons : un exemplaire est toujours gardé", async ({ page, deck }, info) => {
  const big = Buffer.alloc(2 ** 21, "a");
  put(join(deck.home, "Videos/film.mkv"), big, 40);
  put(join(deck.home, "Documents/film (copie).mkv"), big, 2);
  put(join(deck.home, "Documents/encore.mkv"), big, 1);
  put(join(deck.home, "Documents/autre.mkv"), Buffer.alloc(2 ** 21, "b"));
  await start(page, deck);
  await page.getByRole("banner").getByRole("button", { name: "Stockage" }).click();
  await page.getByRole("button", { name: /^Analyser/ }).first().click();
  await page.getByRole("tab", { name: "Doublons" }).click();
  const pane = page.locator("[data-pane=usage]");
  await pane.getByRole("button", { name: "Chercher les doublons" }).click();
  await expect(pane.getByRole("checkbox")).toHaveCount(3);
  await pane.getByRole("button", { name: "Garder les plus anciens" }).click();
  await expect(pane.getByRole("checkbox", { name: /Videos\/film\.mkv/ })).toBeDisabled();
  await page.screenshot({ path: info.outputPath("doublons.png") });
  await pane.getByRole("button", { name: "Mettre à la corbeille (2)" }).click();
  await expect.poll(() => readdirSync(join(deck.home, "Documents"))).toEqual(["autre.mkv"]);
  expect(existsSync(join(deck.home, "Videos/film.mkv"))).toBe(true);
  await expect(pane.getByText("Aucun doublon trouvé")).toBeVisible();
});

test("comparer deux dossiers et ne copier que les différences", async ({ page, deck }, info) => {
  const [a, b] = [join(deck.home, "Photos"), join(deck.home, "Sauvegarde")];
  put(join(a, "2026/neuve.jpg"), "neuve");
  put(join(a, "change.txt"), "version récente", 1);
  put(join(a, "pareil.txt"), "=", 5);
  put(join(a, "vieux.txt"), "ancien", 9);
  put(join(b, "change.txt"), "vieille", 3);
  put(join(b, "pareil.txt"), "=", 5);
  put(join(b, "vieux.txt"), "plus récent ici", 2);
  put(join(b, "seul.txt"), "reste");
  await start(page, deck);
  // Un second panneau sur le dossier d'arrivée.
  await menuOf(page, "Sauvegarde");
  await item(page, "Ouvrir à côté").click();
  if (mobile()) await page.getByRole("tab").nth(1).tap();
  const first = deckPane(page).first();
  if (mobile()) await row(first, "Photos").tap();
  else await row(first, "Photos").dblclick();
  await expect(row(first, "change.txt")).toBeVisible();
  await first.getByRole("button", { name: "Créer ou envoyer" }).click();
  await item(page, /Comparer avec .*Sauvegarde/).click();
  const box = page.getByRole("dialog", { name: "Synchroniser" });
  await expect(box.getByRole("checkbox", { name: "Sélectionner : 2026/neuve.jpg" })).toBeChecked();
  await expect(box.getByRole("checkbox", { name: "Sélectionner : change.txt" })).toBeChecked();
  await expect(box.getByRole("checkbox", { name: "Sélectionner : vieux.txt" })).not.toBeChecked();
  await expect(box.getByText(/1 fichier\(s\) identique/)).toBeVisible();
  await expect(box.getByText(/1 à remplacer/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("comparer.png") });
  await box.getByRole("button", { name: /^Copier 2 fichier/ }).click();
  await expect.poll(() => existsSync(join(b, "2026/neuve.jpg")) && readFileSync(join(b, "change.txt"), "utf8")).toBe("version récente");
  expect(readFileSync(join(b, "vieux.txt"), "utf8")).toBe("plus récent ici");
  expect(existsSync(join(b, "seul.txt"))).toBe(true);
  // Dans les deux sens, chaque côté reçoit ce qui lui manque et la version la plus récente gagne.
  await expect(box).toBeHidden();
  await first.getByRole("button", { name: "Créer ou envoyer" }).click();
  await item(page, /Comparer avec .*Sauvegarde/).click();
  await box.getByRole("button", { name: "Les deux sens" }).click();
  await box.getByRole("button", { name: /^Copier 2 fichier/ }).click();
  await expect.poll(() => existsSync(join(a, "seul.txt")) && readFileSync(join(a, "vieux.txt"), "utf8")).toBe("plus récent ici");
});

test("taille d'affichage : plus de vignettes, gardée sur cet appareil", async ({ page, deck }, info) => {
  for (let i = 0; i < 12; i++) put(join(deck.home, `Dossier ${i}/x.txt`), "x");
  await start(page, deck);
  const pane = deckPane(page);
  await pane.getByRole("button", { name: "Afficher en vignettes" }).click();
  const columns = () => pane.locator("[role=rowgroup]").evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
  const before = await columns();
  const box = await settings(page);
  await box.getByRole("button", { name: "Petite" }).click();
  // Tout tient sans défiler sur un ordinateur.
  if (!mobile()) expect(await box.evaluate((d) => [d, ...d.querySelectorAll("*")].some((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)))).toBe(false);
  await page.screenshot({ path: info.outputPath("parametres-taille.png") });
  await page.keyboard.press("Escape");
  expect(await columns()).toBeGreaterThan(before);
  await page.reload();
  await expect(row(pane, "Downloads")).toBeVisible();
  expect(await columns()).toBeGreaterThan(before);
  await page.screenshot({ path: info.outputPath("petite.png") });
  await place(page, "Jeux");
  await page.screenshot({ path: info.outputPath("jeux-petite.png") });
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await expect(page.getByRole("button", { name: "Ajouter un serveur" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("menu.png") });
});

test("limite de vitesse et appareils connectés", async ({ page, deck, browser }, info) => {
  await start(page, deck);
  const box = await settings(page);
  await box.getByLabel("Limite de vitesse").selectOption("5");
  await box.getByRole("switch", { name: "Seulement pendant un jeu" }).check();
  await expect.poll(async () => (await page.request.get(`${deck.url}/api/speed`, { headers: { "X-DeckDrop": "1" } })).json()).toEqual({ limit: 5, game: true, active: false });
  await page.screenshot({ path: info.outputPath("parametres.png") });
  const other = await browser.newPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0" });
  const { url } = await deck.call("link");
  await other.goto(deck.url + "/" + new URL(url).hash);
  await expect(other.getByRole("button", { name: "Paramètres" })).toBeVisible();
  await box.getByRole("button", { name: "Appareils connectés" }).click();
  const list = page.getByRole("dialog", { name: "Appareils connectés" });
  await expect(list.getByText("Cet appareil")).toBeVisible();
  await page.screenshot({ path: info.outputPath("appareils.png") });
  await list.getByRole("button", { name: "Déconnecter : Firefox sur Windows" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await other.reload();
  await expect(other.getByRole("button", { name: "Se connecter" })).toBeVisible();
  await other.close();
});

test("« ? » montre les raccourcis, sauf pendant une saisie", async ({ page, deck }, info) => {
  test.skip(mobile(), "sans clavier");
  await start(page, deck);
  await deckPane(page).getByRole("button", { name: "Filtrer" }).click();
  await page.keyboard.type("?");
  const box = page.getByRole("dialog", { name: "Raccourcis clavier" });
  await expect(deckPane(page).getByRole("searchbox")).toHaveValue("?");
  await expect(box).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.type("?");
  await expect(box.getByText("Annuler la dernière action")).toBeVisible();
  await page.screenshot({ path: info.outputPath("raccourcis.png") });
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
});

test("synchroniser avec un serveur : tout est identique ensuite", async ({ page, deck }) => {
  test.skip(!process.env.DECKDROP_SERVEURS || mobile(), "serveurs de test non lancés");
  const dir = `/partage/sync-${Date.now()}`;
  put(join(deck.home, "Photos/2026/une.jpg"), "une", 4);
  put(join(deck.home, "Photos/deux.txt"), "version deux", 2);
  await start(page, deck);
  const headers = { "X-DeckDrop": "1", Origin: deck.url };
  const call = async (method: string, path: string, data?: object) => (await page.request.fetch(`${deck.url}/api/${path}`, { method, headers, data })).json();
  const nas = { type: "sftp", name: "NAS", host: "127.0.0.1", port: 12022, user: "marin", password: "secret-marin", start: "/partage" };
  const { host_key } = await call("POST", "remotes", nas);
  const { id: src } = await call("POST", "remotes", { ...nas, host_key });
  const tree = async (src: string, path: string) =>
    (await (await page.request.get(`${deck.url}/api/tree?${new URLSearchParams({ src, path })}`, { headers })).text()).trim().split("\n").map((l) => JSON.parse(l)).filter(Array.isArray).map(([name, size, time]) => [name, size, Math.floor(time / 1000)]).sort();
  const copy = async (from: string, path: string, to: string, dir: string, only: string[], conflict: string) => {
    const { id, ...rest } = await call("POST", "jobs", { kind: "sync", src: from, paths: [path], dst: to, dir, only, conflict });
    expect(id, JSON.stringify(rest)).toBeTruthy();
    await expect.poll(async () => (await call("GET", "jobs")).find((j: { id: string }) => j.id === id)?.state).toBe("done");
  };
  expect((await call("POST", "folders", { src, path: "/partage", name: dir.split("/").at(-1) })).code).toBeUndefined();
  await copy("deck", join(deck.home, "Photos"), src, dir, ["2026/une.jpg", "deux.txt"], "skip");
  expect(await tree(src, dir)).toEqual(await tree("deck", join(deck.home, "Photos")));
  // Puis un remplacement dans l'autre sens.
  put(join(deck.home, "Photos/deux.txt"), "abîmé", 9);
  await copy(src, dir, "deck", join(deck.home, "Photos"), ["deux.txt"], "replace");
  expect(readFileSync(join(deck.home, "Photos/deux.txt"), "utf8")).toBe("version deux");
  expect(await tree(src, dir)).toEqual(await tree("deck", join(deck.home, "Photos")));
  await call("POST", "jobs", { kind: "delete", src, paths: [dir] });
  await expect.poll(async () => (await tree(src, dir)).length).toBe(0);
});

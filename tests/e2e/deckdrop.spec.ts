import type { Locator, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";
import { expect, test, type Deck } from "./deck";

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const status = (page: Page, value: string) => page.locator(`[data-status="${value}"]`);

const deckPane = (page: Page) => page.locator("[data-pane=deck]");
const row = (pane: Locator, name: string) => pane.locator(`[data-path$="/${name}"]`);
const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });
const mobile = () => test.info().project.name === "mobile";

/** Ouvre l'interface comme en scannant le QR code du plugin. */
async function scan(page: Page, deck: Deck) {
  const { url } = await deck.call("link");
  await page.goto(deck.url + "/" + new URL(url).hash);
  await expect(row(deckPane(page), "Downloads")).toBeVisible();
}

/** Double-clic à la souris, simple appui au doigt. */
const open = (target: Locator) => (mobile() ? target.tap() : target.dblclick());

async function openDownloads(page: Page) {
  await open(row(deckPane(page), "Downloads"));
  await expect(row(deckPane(page), "notes.txt")).toBeVisible();
}

/** Clic droit à la souris, bouton « ⋮ » au doigt. */
async function menuOf(page: Page, name: string) {
  const target = row(deckPane(page), name);
  if (mobile()) await target.getByRole("button", { name: "Actions" }).tap();
  else await target.click({ button: "right" });
}

/** Déplie le détail des transferts depuis le bloc de la barre du haut. */
async function details(page: Page) {
  const block = page.getByTestId("transfert");
  await expect(block).toBeVisible();
  if ((await block.getAttribute("aria-expanded")) === "false") await block.click();
}

const makeZip = (path: string, files: Record<string, string>) =>
  execFileSync("python3", ["-c", "import sys,json,zipfile\nz=zipfile.ZipFile(sys.argv[1],'w',8)\nfor n,t in json.loads(sys.argv[2]).items(): z.writestr(n,t)\nz.close()", path, JSON.stringify(files)]);

/** Retarde chaque morceau, pour avoir le temps d'observer un envoi. */
const slowDown = (page: Page) =>
  page.route("**/api/uploads/*?offset=*", async (route) => {
    await new Promise((r) => setTimeout(r, 120));
    await route.continue();
  });

async function pick(page: Page, files: Parameters<Locator["setInputFiles"]>[0], folder = false) {
  await deckPane(page).getByRole("button", { name: "Créer ou envoyer" }).click();
  const chooser = page.waitForEvent("filechooser");
  await item(page, folder ? "Envoyer un dossier" : "Envoyer des fichiers").click();
  await (await chooser).setFiles(files as string);
}

test("connexion par code, fichiers cachés, navigation et bouton Retour", async ({ page, deck }, info) => {
  const { code } = await deck.call("status");
  await page.goto(deck.url);
  await page.getByLabel("Code ou mot de passe").fill("00000000x");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("alert")).toHaveText("Code ou mot de passe incorrect");
  await page.screenshot({ path: info.outputPath("connexion.png") });
  await page.getByLabel("Code ou mot de passe").fill(code);
  await page.getByRole("button", { name: "Se connecter" }).click();

  const pane = deckPane(page);
  await expect(row(pane, ".local")).toBeVisible();
  if (!mobile()) await expect(page.locator("[data-pane=local]")).toContainText("Les fichiers de cet appareil");
  await page.screenshot({ path: info.outputPath("accueil.png") });
  await openDownloads(page);
  await expect(row(pane, ".cache-cachée")).toBeVisible();
  await open(row(pane, "Captures d'écran & co"));
  await expect(pane.getByText("Ce dossier est vide")).toBeVisible();
  await page.goBack();
  await expect(row(pane, "notes.txt")).toBeVisible();
  await page.reload();
  await expect(row(pane, "notes.txt")).toBeVisible();

  await page.getByRole("button", { name: "Paramètres" }).click();
  await page.getByRole("switch", { name: "Afficher les fichiers cachés" }).uncheck();
  await page.getByRole("button", { name: "Clair" }).click();
  await page.screenshot({ path: info.outputPath("parametres.png") });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "English" }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(row(pane, "notes.txt")).toBeVisible();
  await expect(row(pane, ".cache-cachée")).toBeHidden();
  await page.reload();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page.getByLabel("Code or password")).toBeVisible();
});

test("menu contextuel : créer, renommer, copier, corbeille, restaurer", async ({ page, deck }, info) => {
  await scan(page, deck);
  await openDownloads(page);
  const pane = deckPane(page);
  const dir = join(deck.home, "Downloads");

  if (mobile()) await pane.getByRole("button", { name: "Créer ou envoyer" }).tap();
  else await pane.getByRole("grid").click({ button: "right", position: { x: 200, y: 560 } });
  await expect(item(page, "Envoyer des fichiers")).toBeVisible();
  await page.screenshot({ path: info.outputPath("menu-vide.png") });
  await item(page, "Nouveau dossier").click();
  await page.getByLabel("Nom", { exact: true }).fill("Rangé");
  await page.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(row(pane, "Rangé")).toBeVisible();

  await menuOf(page, "notes.txt");
  await page.screenshot({ path: info.outputPath("menu-fichier.png") });
  await item(page, "Renommer").click();
  await page.getByLabel("Nom", { exact: true }).fill("film.mkv");
  await page.getByRole("button", { name: "Renommer" }).click();
  await expect(page.getByRole("alert")).toHaveText("Un élément porte déjà ce nom");
  await page.getByLabel("Nom", { exact: true }).fill("idées.txt");
  await page.getByRole("button", { name: "Renommer" }).click();
  await expect(row(pane, "idées.txt")).toBeVisible();

  await menuOf(page, "idées.txt");
  await item(page, "Copier").first().click();
  await menuOf(page, "Rangé");
  await item(page, "Coller dans ce dossier").click();
  await expect.poll(() => existsSync(join(dir, "Rangé/idées.txt"))).toBe(true);
  await details(page);
  await expect(page.locator('[data-status="done"]')).toBeVisible();

  // Deuxième fois : rien n'est écrasé sans accord.
  writeFileSync(join(dir, "Rangé/idées.txt"), "ancien");
  await menuOf(page, "Rangé");
  await item(page, "Coller dans ce dossier").click();
  await expect(page.getByText("Ces éléments existent déjà")).toBeVisible();
  await page.screenshot({ path: info.outputPath("conflit.png") });
  await page.getByRole("button", { name: "Garder les deux" }).click();
  await expect.poll(() => existsSync(join(dir, "Rangé/idées (1).txt"))).toBe(true);
  expect(readFileSync(join(dir, "Rangé/idées.txt"), "utf8")).toBe("ancien");
  await details(page);
  await page.getByRole("button", { name: "Effacer les éléments terminés" }).click();

  await menuOf(page, "idées.txt");
  await item(page, "Mettre à la corbeille").click();
  await expect(row(pane, "idées.txt")).toBeHidden();
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await page.getByRole("navigation").getByRole("button", { name: "Corbeille", exact: true }).click();
  await expect(page.locator("[data-pane=trash]")).toContainText("idées.txt");
  await page.getByRole("button", { name: "Restaurer" }).click();
  await expect(page.locator("[data-pane=trash]")).toContainText("La corbeille est vide");
  expect(readFileSync(join(dir, "idées.txt"), "utf8")).toBe("bonjour");
});

test("jeux : jaquette et ouverture du dossier", async ({ page, deck }, info) => {
  await scan(page, deck);
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await page.getByRole("navigation").getByRole("button", { name: "Jeux", exact: true }).click();
  const games = page.locator("[data-pane=games]");
  const cover = games.getByRole("button", { name: 'Jeu "Test"', exact: true });
  await expect(cover).toContainText("512 Mo");
  await expect.poll(() => cover.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await expect(games.getByRole("button", { name: "Raccourci", exact: true })).toContainText("2 Mo · Non Steam");
  await expect(games.getByText("Proton Experimental")).toBeHidden();
  await page.screenshot({ path: info.outputPath("jeux.png") });
  await open(cover);
  await expect(row(deckPane(page).first(), "jeu.exe").or(row(deckPane(page).last(), "jeu.exe")).first()).toBeVisible();
  await page.goBack();
  expect(((await (await page.request.get(`${deck.url}/api/places`, { headers: { "X-DeckDrop": "1" } })).json()) as { id: string; path: string }[]).find((p) => p.id === "steam")?.path).toMatch(/Steam\/steamapps$/);
  await games.getByRole("button", { name: "Actions : Raccourci" }).click();
  await item(page, "Dossier du jeu").click();
  await expect(page.getByText("Perso", { exact: true })).toBeVisible();
});

test("jeux : liste avec les icônes carrées", async ({ page, deck }, info) => {
  await scan(page, deck);
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await page.getByRole("navigation").getByRole("button", { name: "Jeux", exact: true }).click();
  const games = page.locator("[data-pane=games]");
  await games.getByRole("button", { name: "Afficher en liste" }).click();
  const game = games.getByRole("button", { name: 'Jeu "Test"', exact: true });
  await expect(game).toContainText("512 Mo");
  const image = game.locator("img");
  await expect(image).toHaveAttribute("src", /\/icon$/);
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  const box = (await image.boundingBox())!;
  expect(box.width).toBe(box.height);
  await expect(games.getByRole("button", { name: "Raccourci", exact: true })).toContainText("Non Steam");
  await page.screenshot({ path: info.outputPath("jeux-liste.png") });
  await page.reload();
  await expect(games.getByRole("button", { name: "Afficher en vignettes" })).toBeVisible();
  await open(game);
  await expect(row(deckPane(page).first(), "jeu.exe").or(row(deckPane(page).last(), "jeu.exe")).first()).toBeVisible();
});

test("panneaux : largeur réglable", async ({ page, deck }) => {
  test.skip(mobile(), "un seul panneau sur téléphone");
  await scan(page, deck);
  const widths = () => page.locator("main > section").evaluateAll((all) => all.map((s) => Math.round(s.getBoundingClientRect().width)));
  const bar = page.getByRole("separator", { name: "Largeur des panneaux" });
  const drag = async (by: number) => {
    const b = (await bar.boundingBox())!;
    await page.mouse.move(b.x, b.y + 300);
    await page.mouse.down();
    await page.mouse.move(b.x + by / 2, b.y + 300);
    await page.mouse.move(b.x + by, b.y + 300);
    await page.mouse.up();
  };
  const [left, right] = await widths();
  expect(Math.abs(left! - right!)).toBeLessThan(3);
  await drag(-120);
  const moved = await widths();
  expect(Math.abs(moved[0]! - (left! - 120))).toBeLessThan(3);
  expect(Math.abs(moved[0]! + moved[1]! - left! - right!)).toBeLessThan(3);
  await page.reload();
  await expect.poll(widths).toEqual(moved);
  await drag(-2000);
  expect((await widths())[0]).toBe(288);
  await bar.press("ArrowRight");
  expect((await widths())[0]).toBe(320);
  // Fermer un panneau ne laisse pas de vide.
  await page.locator("main > section").last().getByRole("button", { name: "Fermer le panneau" }).click();
  const alone = await widths();
  expect(alone).toHaveLength(1);
  expect(Math.abs(alone[0]! - left! - right!)).toBeLessThan(3);
  await page.goBack();
  await expect(page.locator("main > section")).toHaveCount(2);
  const b = (await bar.boundingBox())!;
  await page.mouse.dblclick(b.x, b.y + 300);
  expect(Math.abs((await widths())[0]! - left!)).toBeLessThan(3);
});

test("barre du haut : système et répartition du stockage", async ({ page, deck }, info) => {
  await scan(page, deck);
  await page.getByRole("banner").getByRole("button", { name: "Stockage" }).click();
  const detail = page.getByRole("dialog", { name: "Stockage" });
  await expect(detail).toContainText("Stockage interne");
  await expect(detail).toContainText("Jeux512 Mo");
  await page.screenshot({ path: info.outputPath("stockage.png") });
});

test("glisser du Poste vers le Deck, puis entre deux panneaux", async ({ page, deck }, info) => {
  test.skip(mobile(), "souris seulement");
  // Comme Firefox : aucun accès au disque, donc une liste de fichiers choisis.
  await page.addInitScript(() => delete (window as any).showDirectoryPicker);
  await scan(page, deck);
  await openDownloads(page);
  const source = info.outputPath("Photos");
  mkdirSync(join(source, "Été/plage"), { recursive: true });
  writeFileSync(join(source, "un.txt"), "1");
  writeFileSync(join(source, "Été/plage/deux.txt"), "2");
  const local = page.locator("[data-pane=local]");
  const chooser = page.waitForEvent("filechooser");
  await local.getByRole("button", { name: "Choisir un dossier" }).click();
  await (await chooser).setFiles(source);
  await row(local, "Photos").dragTo(row(deckPane(page), "Captures d'écran & co"));
  const dir = join(deck.home, "Downloads/Captures d'écran & co");
  await expect.poll(() => existsSync(join(dir, "Photos/Été/plage/deux.txt"))).toBe(true);
  expect(readFileSync(join(dir, "Photos/un.txt"), "utf8")).toBe("1");
  await page.screenshot({ path: info.outputPath("scinde.png") });

  // Troisième panneau, ouvert à côté.
  await menuOf(page, "Captures d'écran & co");
  await item(page, "Ouvrir à côté").click();
  await expect(deckPane(page)).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("trois.png") });
  await row(deckPane(page).first(), "notes.txt").dragTo(deckPane(page).last().getByRole("grid"));
  await expect.poll(() => existsSync(join(dir, "notes.txt"))).toBe(true);
  expect(existsSync(join(deck.home, "Downloads/notes.txt"))).toBe(true);

  // Du Deck vers le Poste : téléchargement du navigateur.
  const download = page.waitForEvent("download");
  await row(deckPane(page).first(), "film.mkv").dragTo(local.getByRole("grid"));
  const file = await (await download).path();
  expect(sha(file)).toBe(sha(join(deck.home, "Downloads/film.mkv")));
});

/** Remplace le sélecteur du système par un vrai dossier, privé au navigateur. */
const fakePicker = (page: Page) =>
  page.addInitScript(() => {
    if (!isSecureContext) return;
    (window as any).showDirectoryPicker = async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Documents", { create: true });
      const out = await (await dir.getFileHandle("poste.ini", { create: true })).createWritable();
      await out.write("cle=poste\n");
      await out.close();
      return dir;
    };
  });

const diskFile = (page: Page, path: string) =>
  page.evaluate(async (path) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Documents");
    const names = path.split("/");
    try {
      for (const n of names.slice(0, -1)) dir = await dir.getDirectoryHandle(n);
      return await (await (await dir.getFileHandle(names.at(-1)!)).getFile()).text();
    } catch {
      return "absent";
    }
  }, path);

test.describe("adresse sécurisée", () => {
  test.use({ ignoreHTTPSErrors: true });

  test("copie vers le poste : reprise après l'arrêt du Deck", async ({ page, deck }) => {
    test.skip(mobile(), "ordinateur seulement");
    const size = 150 << 20;
    const source = join(deck.home, "Downloads", "gros.bin");
    writeFileSync(source, randomBytes(size));
    await fakePicker(page);
    // Compte les octets demandés, et ralentit la lecture pour couper en plein milieu.
    await page.addInitScript(() => {
      const real = window.fetch;
      const ranges: string[] = ((window as any).ranges = []);
      window.fetch = async (...args) => {
        const response = await real(...args);
        if (!String(args[0]).includes("/api/download")) return response;
        ranges.push(new Headers(args[1]?.headers).get("Range") ?? "début");
        const slow = new TransformStream({ transform: async (c, o) => (await new Promise((r) => setTimeout(r, 25)), o.enqueue(c)) });
        return new Response(response.body!.pipeThrough(slow), response);
      };
    });
    const { url } = await deck.call("link");
    await page.goto(deck.url.replace("http:", "https:") + "/" + new URL(url).hash);
    const local = page.locator("[data-pane=local]");
    await openDownloads(page);
    await local.getByRole("button", { name: "Choisir un dossier" }).click();
    await expect(row(local, "poste.ini")).toBeVisible();
    await row(deckPane(page), "gros.bin").dragTo(local.getByRole("grid"));
    await expect(page.getByTestId("transfert")).toContainText(/[1-9]\d\s%/);
    await details(page);
    await page.getByRole("button", { name: "Mettre en pause", exact: true }).click();
    await page.waitForTimeout(600); // laisse l'affichage se stabiliser
    const held = await status(page, "paused").textContent();
    await page.waitForTimeout(600);
    expect(await status(page, "paused").textContent()).toBe(held);
    await page.getByRole("button", { name: "Reprendre", exact: true }).click();
    await expect(status(page, "running")).toBeVisible();
    await deck.kill();
    await page.waitForTimeout(1500);
    await deck.start();
    await expect(page.getByTestId("transfert")).toContainText("Terminé", { timeout: 40_000 });
    const ranges = await page.evaluate(() => (window as any).ranges as string[]);
    expect(ranges.length).toBeGreaterThan(1);
    expect(ranges.at(-1)).toMatch(/^bytes=[1-9]\d+-$/);
    const copy = await page.evaluate(async () => {
      const root = await (window as any).showDirectoryPicker();
      const data = await (await (await root.getFileHandle("gros.bin")).getFile()).arrayBuffer();
      return [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
    });
    expect(copy).toBe(sha(source));
  });

  test("copie vers le poste : réessayer les échecs ne refait pas le reste", async ({ page, deck }) => {
    test.skip(mobile(), "ordinateur seulement");
    mkdirSync(join(deck.home, "Downloads/lot"));
    for (const n of ["a", "b"]) writeFileSync(join(deck.home, `Downloads/lot/${n}.txt`), n);
    await fakePicker(page);
    const asked: string[] = [];
    await page.route("**/api/download?*", (route) => {
      const name = new URL(route.request().url()).searchParams.get("path")!.slice(-5);
      asked.push(name);
      if (name === "b.txt" && asked.filter((n) => n === name).length === 1) return route.fulfill({ status: 403, json: { error: "denied" } });
      return route.continue();
    });
    const { url } = await deck.call("link");
    await page.goto(deck.url.replace("http:", "https:") + "/" + new URL(url).hash);
    const local = page.locator("[data-pane=local]");
    await openDownloads(page);
    await local.getByRole("button", { name: "Choisir un dossier" }).click();
    await expect(row(local, "poste.ini")).toBeVisible();
    await row(deckPane(page), "lot").dragTo(local.getByRole("grid"));
    await expect(status(page, "partial")).toContainText("b.txt");
    await page.getByRole("button", { name: "Réessayer les échecs" }).click();
    await expect(status(page, "done")).toBeVisible();
    await expect(status(page, "done")).toContainText("2 / 2");
    expect(asked).toEqual(["a.txt", "b.txt", "b.txt"]);
    await row(local, "lot").dblclick();
    await expect(row(local, "b.txt")).toBeVisible();
    await expect(row(local, "lot (1)")).toBeHidden();
  });

  test("accès direct au disque du poste", async ({ page, deck }, info) => {
    test.skip(mobile(), "ordinateur seulement");
    await fakePicker(page);
    const { url } = await deck.call("link");
    await page.goto(deck.url.replace("http:", "https:") + "/" + new URL(url).hash);
    const [pane, local] = [deckPane(page), page.locator("[data-pane=local]")];
    await openDownloads(page);
    await local.getByRole("button", { name: "Choisir un dossier" }).click();
    await expect(row(local, "poste.ini")).toBeVisible();

    // Du Deck vers le disque, sans passer par les téléchargements.
    await row(pane, "film.mkv").dragTo(local.getByRole("grid"));
    await expect(row(local, "film.mkv")).toContainText("3,3 Mo");
    writeFileSync(join(deck.home, "Downloads/Captures d'écran & co/une.txt"), "1");
    await row(pane, "Captures d'écran & co").dragTo(local.getByRole("grid"));
    await expect.poll(() => diskFile(page, "Captures d'écran & co/une.txt")).toBe("1");

    // Un fichier déjà présent n'est jamais écrasé sans accord.
    writeFileSync(join(deck.home, "Downloads/poste.ini"), "cle=deck\n");
    await pane.getByRole("button", { name: "Actualiser" }).click();
    await row(pane, "poste.ini").dragTo(local.getByRole("grid"));
    await expect(page.getByText("Ces éléments existent déjà")).toBeVisible();
    await page.getByRole("button", { name: "Garder les deux" }).click();
    await expect.poll(() => diskFile(page, "poste (1).ini")).toBe("cle=deck\n");
    expect(await diskFile(page, "poste.ini")).toBe("cle=poste\n");
    await page.screenshot({ path: info.outputPath("disque.png") });

    // Modifier, renommer, déplacer et supprimer sur le disque.
    await row(local, "poste.ini").dblclick();
    await page.getByRole("textbox", { name: "poste.ini" }).press("Control+End");
    await page.keyboard.type("ajout=1");
    await page.keyboard.press("Control+s");
    await expect(page.getByText("Enregistré", { exact: true })).toBeVisible();
    expect(await diskFile(page, "poste.ini")).toBe("cle=poste\najout=1");
    await page.getByRole("button", { name: "Fermer", exact: true }).click();
    await row(local, "Captures d'écran & co").click();
    await page.keyboard.press("F2");
    await page.getByLabel("Nom", { exact: true }).fill("Images");
    await page.getByRole("button", { name: "Renommer" }).click();
    await expect.poll(() => diskFile(page, "Images/une.txt")).toBe("1");
    await expect(row(local, "Captures d'écran & co")).toBeHidden();
    await row(local, "poste (1).ini").dragTo(row(local, "Images"));
    await expect.poll(() => diskFile(page, "Images/poste (1).ini")).toBe("cle=deck\n");
    await expect.poll(() => diskFile(page, "poste (1).ini")).toBe("absent");
    await row(local, "film.mkv").click();
    await page.keyboard.press("Delete");
    await page.getByRole("dialog").getByRole("button", { name: "Supprimer définitivement" }).click();
    await expect(row(local, "film.mkv")).toBeHidden();

    // Du disque vers le Deck, puis l'accès survit au rechargement.
    await row(local, "Images").dragTo(pane.getByRole("grid"));
    await expect.poll(() => existsSync(join(deck.home, "Downloads/Images/une.txt"))).toBe(true);
    page.on("dialog", (d) => d.accept());
    await page.reload();
    await expect(row(local, "Images")).toBeVisible();
    await local.getByRole("button", { name: "Dossier parent" }).click();
    await row(local, "Documents").click({ button: "right" });
    await item(page, "Retirer de la liste").click();
    await expect(local).toContainText("Les fichiers de cet appareil");
    expect(await diskFile(page, "Images/une.txt")).toBe("1");
  });
});

test("éditeur : encodage conservé, conflit détecté, rien de perdu", async ({ page, deck }, info) => {
  const file = join(deck.home, "Downloads", "jeu.ini");
  writeFileSync(file, Buffer.from("[vid\xe9o]\r\nlargeur=1280\r\n", "latin1"));
  await scan(page, deck);
  await openDownloads(page);
  await menuOf(page, "jeu.ini");
  await item(page, "Éditer").click();
  const text = page.getByRole("textbox", { name: "jeu.ini" });
  await expect(text).toContainText("[vidéo]");
  await text.press("Control+End");
  await page.keyboard.type("hauteur=800 ; é");
  await expect(page.getByText("Non enregistré")).toBeVisible();
  await page.screenshot({ path: info.outputPath("editeur.png") });
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Non enregistré")).toBeHidden();
  expect(readFileSync(file, "latin1")).toBe("[vid\xe9o]\r\nlargeur=1280\r\nhauteur=800 ; \xe9");

  // Le jeu écrit pendant que l'éditeur est ouvert.
  writeFileSync(file, "modifié par le jeu");
  await page.keyboard.type("x");
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Le fichier a changé entre-temps")).toBeVisible();
  expect(readFileSync(file, "utf8")).toBe("modifié par le jeu");
  await page.getByRole("button", { name: "Recharger" }).click();
  await expect(text).toContainText("modifié par le jeu");

  // Fermer demande confirmation, et une session expirée ne perd pas la saisie.
  await text.press("Control+End");
  await page.keyboard.type(" brouillon");
  await page.keyboard.press("Escape");
  await expect(page.getByText("Fermer sans enregistrer ?")).toBeVisible();
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await deck.call("set_password", { password: "nouveau secret" });
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await page.getByLabel("Code ou mot de passe").fill("nouveau secret");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(text).toContainText("modifié par le jeu brouillon");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => readFileSync(file, "utf8")).toBe("modifié par le jeu brouillon");
  await page.getByRole("button", { name: "Fermer", exact: true }).click();

  writeFileSync(join(deck.home, "Downloads", "binaire"), Buffer.from([1, 0, 2, 0]));
  await deckPane(page).getByRole("button", { name: "Actualiser" }).click();
  await menuOf(page, "binaire");
  await item(page, "Éditer").click();
  await expect(page.getByText("Ce n'est pas un fichier texte")).toBeVisible();
});

test("favoris : ajout, ouverture, retrait", async ({ page, deck }, info) => {
  await scan(page, deck);
  await menuOf(page, "Downloads");
  await item(page, "Ajouter aux favoris").click();
  await openDownloads(page);
  await menuOf(page, "notes.txt");
  await item(page, "Ajouter aux favoris").click();
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  const places = page.getByRole("navigation").locator("button[aria-current], button:not([title])");
  await expect(places.last()).toHaveText("Corbeille");
  await page.getByRole("navigation").getByRole("button", { name: "Favoris", exact: true }).click();
  const pane = page.locator("[data-pane=favorites]");
  await expect(pane.getByRole("listitem")).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("favoris.png") });
  await pane.getByRole("button", { name: /^notes.txt/ }).click();
  await expect(page.getByRole("textbox", { name: "notes.txt" })).toContainText("bonjour");
  await page.getByRole("button", { name: "Fermer", exact: true }).click();
  await pane.getByRole("button", { name: "Retirer des favoris : notes.txt" }).click();
  await expect(pane.getByRole("listitem")).toHaveCount(1);
  // Pseudo : pour distinguer des dossiers de même nom, sans toucher au vrai dossier.
  const nickname = async (from: string, to: string) => {
    await pane.getByRole("button", { name: `Actions : ${from}` }).click();
    await item(page, "Donner un pseudo").click();
    await page.getByRole("textbox", { name: "Nom" }).fill(to);
    await page.getByRole("button", { name: "Enregistrer" }).click();
  };
  await nickname("Downloads", "Mes sauvegardes");
  await expect(pane.getByRole("listitem")).toContainText(["Mes sauvegardes"]);
  await page.reload();
  await expect(pane.getByRole("listitem")).toContainText(["Mes sauvegardes"]);
  await expect(pane.getByRole("listitem")).toContainText("/Downloads");
  await page.screenshot({ path: info.outputPath("pseudo.png") });
  await nickname("Mes sauvegardes", "");
  await pane.getByRole("button", { name: /^Downloads/ }).click();
  await expect(row(deckPane(page), "notes.txt")).toBeVisible();
});

test("serveur SFTP : identité, envoi et copie", async ({ page, deck }, info) => {
  test.skip(!process.env.DECKDROP_SERVEURS, "serveurs de test non lancés");
  await scan(page, deck);
  await openDownloads(page);
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await page.getByRole("button", { name: /Ajouter un serveur/ }).click();
  await page.getByLabel("Adresse").fill("127.0.0.1");
  await page.getByLabel("Port").fill("12022");
  await page.getByLabel("Utilisateur").fill("marin");
  await page.getByLabel("Mot de passe").fill("secret-marin");
  await page.getByLabel("Dossier de départ (facultatif)").fill("/partage");
  await page.getByLabel("Nom affiché (facultatif)").fill("NAS");
  await page.screenshot({ path: info.outputPath("serveur.png") });
  await page.getByRole("button", { name: "Tester et enregistrer" }).click();
  await expect(page.getByText(/^SHA256:/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("empreinte.png") });
  await page.getByRole("button", { name: "Faire confiance" }).click();

  const nas = page.getByRole("region", { name: "NAS" });
  await expect(nas).toBeVisible();
  const name = `envoi-${info.project.name}-${Date.now()}.bin`;
  const data = randomBytes(3_000_000);
  await nas.getByRole("button", { name: "Créer ou envoyer" }).click();
  const chooser = page.waitForEvent("filechooser");
  await item(page, "Envoyer des fichiers").click();
  await (await chooser).setFiles({ name, mimeType: "application/octet-stream", buffer: data });
  await expect(row(nas, name)).toBeVisible();
  const raw = await page.evaluate(async (path) => {
    const r = await fetch(`/api/remotes`, { headers: { "X-DeckDrop": "1" } });
    const text = await r.text();
    const file = await fetch(`/api/download?src=${JSON.parse(text)[0].id}&path=${encodeURIComponent(path)}`);
    return { text, size: (await file.arrayBuffer()).byteLength };
  }, `/partage/${name}`);
  expect(raw.text).not.toContain("secret-marin");
  expect(raw.size).toBe(data.length);

  // Gardé par le navigateur, le serveur marche encore après un redémarrage du Deck.
  await deck.call("set_storage", { in_browser: true });
  await page.reload();
  await expect(row(nas, name)).toBeVisible();
  await deck.kill();
  await deck.start();
  await page.reload();
  await expect(row(nas, name)).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("secret-marin");

  const target = row(nas, name);
  if (mobile()) await target.getByRole("button", { name: "Actions" }).tap();
  else await target.click({ button: "right" });
  await item(page, "Supprimer définitivement").click();
  await page.getByRole("dialog").getByRole("button", { name: "Supprimer définitivement" }).click();
  await expect(target).toBeHidden();
});

test("le QR code connecte une seule fois et disparaît de l'adresse", async ({ page, deck, browser }) => {
  const { url } = await deck.call("link");
  const link = deck.url + "/" + new URL(url).hash;
  await page.goto(link);
  await expect(row(deckPane(page), "Downloads")).toBeVisible();
  expect(page.url()).not.toContain("connexion");

  const other = await (await browser.newContext({ locale: "fr-FR" })).newPage();
  await other.goto(link);
  await expect(other.getByRole("alert")).toContainText("Ce QR code a expiré");
});

test("sans mot de passe, accès direct ; réactivé, retour à la connexion", async ({ page, deck }) => {
  await deck.call("disable_auth");
  await page.goto(deck.url);
  await openDownloads(page);
  await deck.call("set_password", { password: "nouveau secret" });
  await deckPane(page).getByRole("button", { name: "Actualiser" }).click();
  await expect(page.getByLabel("Code ou mot de passe")).toBeVisible();
});

test("envoi de fichiers et gestion des doublons", async ({ page, deck }, info) => {
  await scan(page, deck);
  await openDownloads(page);
  const file = (text: string) => ({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from(text) });

  await pick(page, [
    { name: "été 100%.png", mimeType: "image/png", buffer: randomBytes(20_000) },
    { name: "vide.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
    file("remplacé"),
  ]);
  await expect(status(page, "done")).toHaveCount(2);
  await expect(row(deckPane(page), "été 100%.png")).toBeVisible();
  await expect(status(page, "conflict")).toBeVisible();
  await page.screenshot({ path: info.outputPath("envois.png") });

  const target = join(deck.home, "Downloads", "notes.txt");
  expect(readFileSync(target, "utf8")).toBe("bonjour");
  await page.getByRole("button", { name: "Garder les deux" }).click();
  await expect(status(page, "done")).toHaveCount(3);
  expect(readFileSync(target, "utf8")).toBe("bonjour");
  expect(readFileSync(join(deck.home, "Downloads", "notes (1).txt"), "utf8")).toBe("remplacé");

  await pick(page, file("définitif"));
  await page.getByRole("button", { name: "Remplacer" }).click();
  await expect(status(page, "done")).toHaveCount(4);
  expect(readFileSync(target, "utf8")).toBe("définitif");
  expect(deck.events.filter((e) => e.event === "uploaded")).toHaveLength(4);
});

test("un gros envoi survit à l'arrêt brutal du Deck", async ({ page, deck }, info) => {
  const source = info.outputPath("gros.bin");
  writeFileSync(source, randomBytes(400 << 20));
  await slowDown(page);
  await scan(page, deck);
  await openDownloads(page);
  await pick(page, source);

  const dir = join(deck.home, "Downloads");
  const partial = () => readdirSync(dir).find((n) => n.startsWith(".deckdrop-partiel-"));
  await expect.poll(() => (partial() ? statSync(join(dir, partial()!)).size : 0), { intervals: [10], timeout: 20_000 }).toBeGreaterThan(40 << 20);
  await deck.kill();
  const kept = statSync(join(dir, partial()!)).size;
  expect(kept).toBeLessThan(400 << 20);
  await details(page);
  await expect(status(page, "reconnecting")).toBeVisible();
  await page.screenshot({ path: info.outputPath("coupure.png") });

  await deck.start();
  await expect(status(page, "done")).toBeVisible({ timeout: 40_000 });
  expect(sha(join(dir, "gros.bin"))).toBe(sha(source));
  expect(partial()).toBeUndefined();
});

test("annuler supprime le fichier partiel", async ({ page, deck }, info) => {
  const source = info.outputPath("gros.bin");
  writeFileSync(source, randomBytes(300 << 20));
  await slowDown(page);
  await scan(page, deck);
  await openDownloads(page);
  await pick(page, source);
  await details(page);
  await page.getByRole("button", { name: "Annuler l'envoi" }).click();
  await expect(status(page, "cancelled")).toBeVisible();
  const dir = join(deck.home, "Downloads");
  await expect.poll(() => readdirSync(dir).filter((n) => n.startsWith(".deckdrop-partiel-")).length).toBe(0);
  expect(existsSync(join(dir, "gros.bin"))).toBe(false);
});

test("un autre site ne peut pas piloter le Deck", async ({ page, deck }) => {
  await deck.call("disable_auth");
  await page.route("http://pirate.example/", (r) => r.fulfill({ contentType: "text/html", body: "<p>piège</p>" }));
  await page.goto("http://pirate.example/");
  const results = await page.evaluate(
    async ({ url, dir }) => {
      const body = JSON.stringify({ dir, name: "intrus.txt", size: 0 });
      const attempts = [
        fetch(`${url}/api/uploads`, { method: "POST", mode: "no-cors", body }).then((r) => r.type),
        fetch(`${url}/api/uploads`, { method: "POST", headers: { "X-DeckDrop": "1" }, body }).then((r) => r.status),
        fetch(`${url}/api/places`).then((r) => r.text()),
      ];
      return Promise.all(attempts.map((a) => a.catch(() => "bloqué")));
    },
    { url: deck.url, dir: join(deck.home, "Downloads") },
  );
  expect(results.slice(1)).toEqual(["bloqué", "bloqué"]);
  expect(readdirSync(join(deck.home, "Downloads")).filter((n) => n.includes("intrus") || n.startsWith(".deckdrop-partiel"))).toEqual([]);
});

test("bloc de transfert puis historique", async ({ page, deck }, info) => {
  const source = info.outputPath("gros.bin");
  writeFileSync(source, randomBytes(400 << 20));
  await slowDown(page);
  await scan(page, deck);
  await openDownloads(page);
  const block = page.getByTestId("transfert");
  await expect(block).toBeHidden();
  await pick(page, source);
  await expect(block).toContainText("gros.bin");
  await expect(block).toContainText(/Mo \/ 400 Mo · .*\/s/);
  await page.screenshot({ path: info.outputPath("transfert.png") });
  await expect(block).toContainText(/Terminé en .*400 Mo · .*\/s/, { timeout: 40_000 });
  await page.screenshot({ path: info.outputPath("termine.png") });

  await page.getByRole("button", { name: "Historique" }).click();
  const list = page.getByRole("dialog", { name: "Historique" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("listitem")).toContainText("Envoi : gros.bin");
  await page.screenshot({ path: info.outputPath("historique.png") });
  await list.getByLabel("Rechercher").fill("rien de tel");
  await expect(list).toContainText("Aucun résultat");
  await list.getByLabel("Rechercher").fill("gros downloads");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("button", { name: "Vider l'historique" }).click();
  await page.getByRole("dialog", { name: "Vider l'historique ?" }).getByRole("button", { name: "Vider l'historique" }).click();
  await expect(list).toContainText("Aucun transfert pour l'instant");
});

test("chemin écrit à la main et colonne du format", async ({ page, deck }, info) => {
  await scan(page, deck);
  const pane = deckPane(page);
  const write = async (path: string) => {
    await pane.getByRole("button", { name: "Écrire un chemin" }).click();
    await page.getByLabel("Chemin du dossier").fill(path);
    await page.getByLabel("Chemin du dossier").press("Enter");
  };
  await write("~/Downloads");
  await expect(row(pane, "notes.txt")).toBeVisible();
  await expect(row(pane, "notes.txt")).toContainText("TXT");
  await page.screenshot({ path: info.outputPath("format.png") });
  if (!mobile()) {
    const files = () => pane.locator("[data-path]").evaluateAll((all) => all.map((e) => e.getAttribute("data-path")!.split("/").at(-1)));
    await pane.getByRole("columnheader", { name: "Format" }).getByRole("button").click();
    await expect.poll(async () => (await files()).filter((f) => /^[^.]+\.\w+$/.test(f!))).toEqual(["film.mkv", "notes.txt", "sauvegarde.zip"]);
  }
  await write("Captures d'écran & co");
  await expect(pane.getByText("Ce dossier est vide")).toBeVisible();
  await write("/nulle/part");
  await expect(page.getByRole("alert")).toHaveText("Ce dossier n'existe pas");
  await page.screenshot({ path: info.outputPath("chemin.png") });
  await page.getByLabel("Chemin du dossier").press("Escape");
  await write(join(deck.home, "Downloads/film.mkv"));
  await expect(row(pane, "film.mkv")).toBeVisible();
});

test("aperçu des images et du son", async ({ page, deck }, info) => {
  const dir = join(deck.home, "Downloads");
  writeFileSync(join(dir, "a.png"), readFileSync(new URL("../../web/public/icon-512.png", import.meta.url)));
  writeFileSync(join(dir, "b.svg"), readFileSync(new URL("../../web/public/icon.svg", import.meta.url)));
  const wav = Buffer.alloc(44 + 16_000);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + 16_000, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(16_000, 40);
  writeFileSync(join(dir, "c.wav"), wav);
  await scan(page, deck);
  await openDownloads(page);
  // Les images se voient sans les ouvrir, en liste comme en vignettes.
  await expect(row(deckPane(page), "a.png").locator("[data-thumb=ready]")).toBeVisible();
  await deckPane(page).getByRole("button", { name: "Afficher en vignettes" }).click();
  await expect(row(deckPane(page), "b.svg").locator("[data-thumb=ready]")).toBeVisible();
  await page.screenshot({ path: info.outputPath("vignettes.png") });
  await page.reload();
  await expect(deckPane(page).getByRole("button", { name: "Afficher en liste" })).toBeVisible();
  await open(row(deckPane(page), "a.png"));
  const view = page.getByRole("dialog");
  await expect.poll(() => view.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(512);
  await page.screenshot({ path: info.outputPath("apercu.png") });
  await view.getByRole("button", { name: "Suivant" }).click();
  await expect.poll(() => view.getByAltText("b.svg").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => view.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBe(1);
  await page.screenshot({ path: info.outputPath("son.png") });
  // film.mkv ne contient que des zéros.
  await view.getByRole("button", { name: "Suivant" }).click();
  await expect(view).toContainText("Ton navigateur ne sait pas lire ce fichier");
  await view.getByRole("button", { name: "Fermer" }).click();
  await expect(view).toBeHidden();
});

test("extraire une archive sur le Deck", async ({ page, deck }, info) => {
  const dir = join(deck.home, "Downloads");
  makeZip(join(dir, "mods.zip"), { "lisez-moi.txt": "salut", "data/é.ini": "a=1" });
  await scan(page, deck);
  await openDownloads(page);
  for (const folder of ["mods", "mods (1)"]) {
    await menuOf(page, "mods.zip");
    await item(page, "Extraire ici").click();
    await expect(row(deckPane(page), folder)).toBeVisible();
    expect(readFileSync(join(dir, folder, "data/é.ini"), "utf8")).toBe("a=1");
  }
  // Un « .tar.gz », ouvert directement.
  execFileSync("tar", ["-czf", join(dir, "Outil-v1.5.0.tar.gz"), "-C", dir, "notes.txt"]);
  await deckPane(page).getByRole("button", { name: "Actualiser" }).click();
  if (mobile()) await menuOf(page, "Outil-v1.5.0.tar.gz");
  else await row(deckPane(page), "Outil-v1.5.0.tar.gz").dblclick();
  await page.screenshot({ path: info.outputPath("extraire.png") });
  if (mobile()) await item(page, "Extraire ici").click();
  else await page.getByRole("dialog").getByRole("button", { name: "Extraire ici" }).click();
  await expect.poll(() => existsSync(join(dir, "Outil-v1.5.0/notes.txt"))).toBe(true);
  await menuOf(page, "notes.txt");
  await expect(item(page, "Extraire ici")).toBeHidden();
});

test("réglages et favoris : communs par le plugin, ou propres au navigateur", async ({ page, deck, browser }) => {
  const star = async (p: Page, name: string) => {
    await menuOf(p, name);
    await item(p, "Ajouter aux favoris").click();
  };
  const favorites = async (p: Page) => {
    if (mobile()) await p.getByRole("button", { name: "Emplacements" }).tap();
    await p.getByRole("navigation").getByRole("button", { name: "Favoris", exact: true }).click();
    return p.locator("[data-pane=favorites]").getByRole("listitem");
  };
  const theme = async (p: Page, name: string) => {
    await p.getByRole("button", { name: "Paramètres" }).click();
    await p.getByRole("button", { name }).click();
    await p.getByRole("button", { name: "Fermer", exact: true }).click();
  };
  const visitor = async () => {
    const context = await browser.newContext({ locale: "fr-FR", ...(mobile() ? { hasTouch: true, isMobile: true, viewport: { width: 412, height: 839 } } : {}) });
    const other = await context.newPage();
    await scan(other, deck);
    return other;
  };
  await scan(page, deck);
  await star(page, "Downloads");
  await theme(page, "Sombre");
  const second = await visitor();
  await expect(second.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(await favorites(second)).toHaveCount(1);

  // Chaque navigateur garde maintenant les siens, en partant de l'existant.
  await deck.call("set_storage", { in_browser: true });
  const third = await visitor();
  await expect(third.locator("html")).toHaveAttribute("data-theme", "dark");
  await theme(third, "Clair");
  await expect(third.locator("html")).toHaveAttribute("data-theme", "light");
  await star(third, "Desktop");
  await expect(await favorites(third)).toHaveCount(2);
  await second.reload();
  await expect(second.locator("[data-pane=favorites]").getByRole("listitem")).toHaveCount(1);
  await expect(second.locator("html")).toHaveAttribute("data-theme", "dark");
  // Aller et retour : ni les choix du Deck ni ceux du navigateur ne sont perdus.
  await deck.call("set_storage", { in_browser: false });
  await third.reload();
  await expect(third.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(third.locator("[data-pane=favorites]").getByRole("listitem")).toHaveCount(1);
  await deck.call("set_storage", { in_browser: true });
  await third.reload();
  await expect(third.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(third.locator("[data-pane=favorites]").getByRole("listitem")).toHaveCount(2);
  await second.context().close();
  await third.context().close();
});

test("la langue suit l'appareil : français, sinon anglais", async ({ deck, browser }) => {
  for (const [locale, lang, label] of [["fr-CA", "fr", "Paramètres"], ["de-DE", "en", "Settings"]] as const) {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    await scan(page, deck);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await page.getByRole("button", { name: label }).click();
    await page.getByRole("button", { name: lang === "fr" ? "English" : "Français" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", lang === "fr" ? "en" : "fr");
    await page.getByRole("button", { name: "Auto", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await context.close();
  }
});

test("réponse finale perdue : l'envoi se termine sans faux conflit", async ({ page, deck }) => {
  await scan(page, deck);
  await openDownloads(page);
  let lost = 0;
  await page.route("**/api/uploads/*/finish", async (route) => {
    if (lost++) return route.continue();
    await route.fetch(); // le Deck a bien terminé, mais la page n'en sait rien
    await route.abort("connectionreset");
  });
  await pick(page, { name: "perdu.txt", mimeType: "text/plain", buffer: Buffer.from("bonjour") } as never);
  await expect(page.getByTestId("transfert")).toContainText("Terminé");
  expect(lost).toBe(2);
  expect(readdirSync(join(deck.home, "Downloads")).filter((n) => n.startsWith("perdu"))).toEqual(["perdu.txt"]);
});

test("les paramètres tiennent sur un petit écran", async ({ page, deck }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await scan(page, deck);
  await page.getByRole("button", { name: "Paramètres" }).click();
  const dialog = page.getByRole("dialog", { name: "Paramètres" });
  await expect(dialog).toBeVisible();
  for (const group of await dialog.getByRole("group").all()) {
    const boxes = await Promise.all((await group.getByRole("button").all()).map((b) => b.boundingBox()));
    expect(new Set(boxes.map((b) => Math.round(b!.y))).size).toBe(1); // une seule ligne
    expect(await group.getByRole("button").evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth).length)).toBe(0);
  }
  await page.screenshot({ path: info.outputPath("parametres.png") });
});

test("les vignettes ne changent que le panneau choisi", async ({ page, deck }) => {
  test.skip(mobile(), "un seul panneau à la fois");
  await scan(page, deck);
  await openDownloads(page);
  await page.getByRole("button", { name: "À côté : Bureau" }).click();
  const [first, second] = [page.locator("[data-pane=deck]").first(), page.locator("[data-pane=deck]").last()];
  await expect(page.locator("[data-pane=deck]")).toHaveCount(2);
  await first.getByRole("button", { name: "Dossier parent" }).click();
  await first.getByRole("button", { name: "Afficher en vignettes" }).click();
  await second.getByRole("button", { name: "Dossier parent" }).click();
  await expect(second.getByRole("button", { name: "Afficher en vignettes" })).toBeVisible();
  // Le choix suit le panneau : autre dossier, bouton Retour, rechargement.
  await row(first, "Downloads").dblclick();
  await expect(first.getByRole("button", { name: "Afficher en liste" })).toBeVisible();
  await page.goBack();
  await expect(row(first, "Downloads")).toBeVisible();
  await expect(first.getByRole("button", { name: "Afficher en liste" })).toBeVisible();
  await page.reload();
  await expect(first.getByRole("button", { name: "Afficher en liste" })).toBeVisible();
  await expect(second.getByRole("button", { name: "Afficher en vignettes" })).toBeVisible();
});

test("petits fichiers : envoyés ensemble, même si une réponse se perd", async ({ page, deck }, info) => {
  await scan(page, deck);
  await openDownloads(page);
  const dir = join(deck.home, "Downloads");
  writeFileSync(join(dir, "petit-7.txt"), "ancien");
  let sent = 0;
  let alone = 0;
  await page.route("**/api/uploads", (route) => (alone++, route.continue()));
  await page.route("**/api/uploads/batch?*", async (route) => {
    if (sent++) return route.continue();
    await route.fetch(); // le lot est bien posé, mais la page n'en sait rien
    await route.abort("connectionreset");
  });
  const files = Array.from({ length: 400 }, (_, i) => ({ name: `petit-${i}.txt`, mimeType: "text/plain", buffer: Buffer.from(`contenu ${i}`) }));
  await pick(page, files as never);
  await expect(status(page, "conflict")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("lot.png") });
  await expect.poll(() => readdirSync(dir).filter((n) => n.startsWith("petit-")).length).toBe(400);
  expect(sent).toBeLessThan(8);
  expect(alone).toBe(0);
  expect(readFileSync(join(dir, "petit-7.txt"), "utf8")).toBe("ancien");
  expect(readFileSync(join(dir, "petit-399.txt"), "utf8")).toBe("contenu 399");
  await page.getByRole("button", { name: "Garder les deux" }).click();
  await expect.poll(() => existsSync(join(dir, "petit-7 (1).txt"))).toBe(true);
  expect(readdirSync(dir).filter((n) => n.startsWith(".deckdrop"))).toEqual([]);
});

test("pause d'un envoi, puis reprise au même endroit", async ({ page, deck }, info) => {
  const source = info.outputPath("gros.bin");
  writeFileSync(source, randomBytes(160 << 20));
  await slowDown(page);
  await scan(page, deck);
  await openDownloads(page);
  await pick(page, source);
  const dir = join(deck.home, "Downloads");
  const size = () => {
    const partial = readdirSync(dir).find((n) => n.startsWith(".deckdrop-partiel-"));
    return partial ? statSync(join(dir, partial)).size : 0;
  };
  await expect.poll(size, { intervals: [10] }).toBeGreaterThan(16 << 20);
  await details(page);
  await page.getByRole("button", { name: "Tout mettre en pause" }).click();
  await expect(status(page, "paused")).toBeVisible();
  await page.waitForTimeout(300);
  const held = size();
  await page.waitForTimeout(700);
  expect(size()).toBe(held);
  await expect(page.getByTestId("transfert")).toContainText("En pause");
  await page.screenshot({ path: info.outputPath("pause.png") });
  await page.getByRole("button", { name: "Tout reprendre" }).click();
  await expect(status(page, "done")).toBeVisible({ timeout: 20_000 });
  expect(sha(join(dir, "gros.bin"))).toBe(sha(source));
});

test("copie interrompue par un arrêt : elle reprend seule, sans rien écraser", async ({ page, deck }) => {
  await scan(page, deck);
  await deck.kill();
  const [from, to] = [join(deck.home, "Downloads"), join(deck.home, "Desktop")];
  // Ce que laisse un arrêt brutal : le journal, et un fichier posé entre-temps par quelqu'un.
  mkdirSync(join(to, "Downloads"));
  writeFileSync(join(to, "Downloads/notes.txt"), "à garder");
  const journal = [{ spec: { kind: "copy", src: "deck", paths: [from], dst: "deck", dir: to, conflict: "" }, created: new Date() }, { item: from, target: join(to, "Downloads") }];
  writeFileSync(join(deck.root, "reglages/transferts/essai.jsonl"), journal.map((l) => JSON.stringify(l) + "\n").join("") + '{"begin":"/cou');
  await deck.start();
  await expect.poll(() => existsSync(join(to, "Downloads/sauvegarde.zip"))).toBe(true);
  await expect.poll(() => readdirSync(join(deck.root, "reglages/transferts"))).toEqual([]);
  expect(readFileSync(join(to, "Downloads/notes.txt"), "utf8")).toBe("à garder");
  expect(statSync(join(to, "Downloads/film.mkv")).size).toBe(3_500_000);
  expect(readdirSync(to)).toEqual(["Downloads"]);
});

/** Liaison vers le serveur SFTP, lente et coupable à volonté. */
async function weakLink(target: number, bytesPerSecond: number) {
  const sockets = new Set<Socket>();
  const link = { port: 0, sent: 0, up: true, cut: () => sockets.forEach((s) => s.destroy()), close: () => (link.cut(), server.close()) };
  const server = createServer((client) => {
    if (!link.up) return void client.destroy();
    const remote = connect(target, "127.0.0.1");
    for (const s of [client, remote]) {
      sockets.add(s);
      s.on("error", () => {});
      s.on("close", () => (sockets.delete(s), client.destroy(), remote.destroy()));
    }
    remote.pipe(client);
    client.on("data", (data) => {
      link.sent += data.length;
      client.pause();
      remote.write(data);
      setTimeout(() => client.resume(), (data.length / bytesPerSecond) * 1000);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  link.port = (server.address() as AddressInfo).port;
  return link;
}

test("vers un serveur : coupure, pause et arrêt du Deck, sans repartir de zéro", async ({ page, deck }, info) => {
  test.skip(!process.env.DECKDROP_SERVEURS || mobile(), "serveurs de test non lancés");
  test.setTimeout(120_000);
  const link = await weakLink(12022, 12 << 20);
  const size = 120 << 20;
  const name = `reprise-${Date.now()}.bin`;
  const source = join(deck.home, "Downloads", name);
  writeFileSync(source, randomBytes(size));
  await scan(page, deck);
  const call = (method: string, path: string, body?: object) =>
    page.evaluate(async ([m, p, b]) => {
      const r = await fetch(`/api/${p}`, { method: m, headers: { "X-DeckDrop": "1", "Content-Type": "application/json" }, body: b });
      return r.json();
    }, [method, path, body && JSON.stringify(body)] as const);
  const nas = { type: "sftp", name: "NAS", host: "127.0.0.1", port: link.port, user: "marin", password: "secret-marin", start: "/partage" };
  const { host_key } = await call("POST", "remotes", nas);
  const { id: src } = await call("POST", "remotes", { ...nas, host_key });
  const { id } = await call("POST", "jobs", { kind: "copy", src: "deck", paths: [source], dst: src, dir: "/partage", conflict: "" });
  const job = async () => (await call("GET", "jobs")).find((j: any) => j.id === id);
  const reach = (bytes: number) => expect.poll(async () => (await job()).bytes_done, { timeout: 30_000, intervals: [50] }).toBeGreaterThan(bytes);

  await reach(30 << 20);
  link.up = false;
  link.cut();
  await expect.poll(async () => (await job()).waiting, { timeout: 10_000 }).toBe(true);
  await details(page);
  await expect(page.getByText("Serveur ou disque injoignable")).toBeVisible();
  await page.screenshot({ path: info.outputPath("serveur-coupe.png") });
  link.up = true;
  await reach(50 << 20);

  await page.getByRole("button", { name: "Mettre en pause", exact: true }).click();
  await expect(status(page, "paused")).toBeVisible();
  await page.waitForTimeout(800);
  const held = link.sent;
  await page.waitForTimeout(500);
  expect(link.sent - held).toBeLessThan(1 << 20);
  await page.getByRole("button", { name: "Reprendre", exact: true }).click();
  await reach(75 << 20);

  await deck.kill();
  await deck.start();
  await expect.poll(async () => (await job())?.state, { timeout: 40_000 }).toBe("done");
  // Trois interruptions coûtent quelques Mo à renvoyer, pas le fichier entier.
  console.log(`envoyé ${(link.sent / 2 ** 20).toFixed(1)} Mo pour un fichier de ${size >> 20} Mo`);
  expect(link.sent).toBeLessThan(size + (40 << 20));
  const back = join(deck.home, "Desktop", name);
  await call("POST", "jobs", { kind: "copy", src, paths: [`/partage/${name}`], dst: "deck", dir: join(deck.home, "Desktop"), conflict: "" });
  await expect.poll(() => existsSync(back), { timeout: 30_000 }).toBe(true);
  expect(sha(back)).toBe(sha(source));
  const { entries } = await call("GET", `files?src=${src}&path=/partage`);
  expect(entries.map((e: any) => e.name)).toContain(name);
  const { id: cleaning } = await call("POST", "jobs", { kind: "delete", src, paths: [`/partage/${name}`] });
  await expect.poll(async () => (await call("GET", "jobs")).find((j: any) => j.id === cleaning)?.state).toBe("done");
  link.close();
});

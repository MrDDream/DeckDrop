import { expect, test as base, type Page } from "@playwright/test";
import { createReadStream, existsSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

// Démo publique : servie comme par GitHub Pages, dans un sous-dossier et sans serveur DeckDrop.
const docs = fileURLToPath(new URL("../../docs", import.meta.url));
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".webm": "video/webm" };

const test = base.extend<{ site: string }>({
  site: async ({ page }, use) => {
    const missing: string[] = [];
    const server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url!, "http://x").pathname);
      let file = normalize(join(docs, path.replace(/^\/DeckDrop/, "")));
      if (path.startsWith("/DeckDrop/") && existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!path.startsWith("/DeckDrop/") || !file.startsWith(docs) || !existsSync(file)) {
        if (path !== "/favicon.ico") missing.push(path);
        return res.writeHead(404).end();
      }
      res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
      createReadStream(file).pipe(res);
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/DeckDrop/`;
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("request", (r) => /^(blob|data):/.test(r.url()) || r.url().startsWith(url) || problems.push(`requête vers ${r.url()}`));
    await use(url);
    server.closeAllConnections();
    server.close();
    expect(missing).toEqual([]);
    expect(problems).toEqual([]);
  },
});

const mobile = () => test.info().project.name === "mobile";
const deck = (page: Page) => page.locator("[data-pane=deck]");
const row = (scope: ReturnType<typeof deck>, name: string) => scope.getByRole("row").filter({ hasText: name });
const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });
async function places(page: Page, name: string) {
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await page.getByRole("navigation").getByRole("button", { name, exact: true }).click();
}
const actions = (page: Page, name: string) => deck(page).getByRole("button", { name: `Actions : ${name}` }).click();

test("démo : depuis le site, dans sa langue", async ({ page, site }) => {
  await page.goto(`${site}fr/`);
  await page.getByRole("link", { name: "Essayer la démo" }).click();
  await expect(page).toHaveURL(/\/demo\/$/);
  await expect(row(deck(page), "sauvegarde-complète.img")).toBeVisible();
  await page.getByRole("link", { name: "Site" }).click();
  await expect(page).toHaveURL(/\/fr\/$/);
  await page.goto(site);
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(row(deck(page), "full-backup.img")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Demo" })).toBeVisible();
  // Le bandeau ne pousse pas l'interface hors de l'écran.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
});

test("démo : copie vers le NAS, pause et conflit", async ({ page, site }, info) => {
  await page.goto(`${site}demo/?lang=fr`);
  await actions(page, "sauvegarde-complète.img");
  await item(page, "Copier vers NAS de démo · Maison").click();
  const block = page.getByTestId("transfert");
  await block.click();
  await page.getByRole("button", { name: "Mettre en pause", exact: true }).click();
  await expect(block).toContainText("En pause");
  await page.screenshot({ path: info.outputPath("copie.png") });
  await page.getByRole("button", { name: "Reprendre", exact: true }).click();
  await expect(block).toContainText("Terminé en", { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await actions(page, "sauvegarde-complète.img");
  await item(page, "Copier vers NAS de démo · Maison").click();
  await page.getByRole("button", { name: "Garder les deux" }).click();
  if (mobile()) await page.getByRole("tab", { name: "NAS de démo" }).click();
  await expect(row(page.locator("[data-pane=nas]"), "sauvegarde-complète (1).img")).toBeVisible({ timeout: 30_000 });
});

test("démo : envoi, corbeille, extraction et éditeur", async ({ page, site }, info) => {
  await page.goto(`${site}demo/?lang=fr`);
  await expect(row(deck(page), "mods.zip")).toBeVisible();
  const [small, big] = [info.outputPath("photo.txt"), info.outputPath("gros.bin")];
  writeFileSync(small, "à moi");
  writeFileSync(big, Buffer.alloc(20 << 20, 7));
  await deck(page).getByRole("button", { name: "Créer ou envoyer" }).click();
  const picker = page.waitForEvent("filechooser");
  await item(page, "Envoyer des fichiers").click();
  await (await picker).setFiles([small, big]);
  await expect(row(deck(page), "photo.txt")).toBeVisible();
  await expect(row(deck(page), "gros.bin")).toContainText("20 Mo", { timeout: 15_000 });

  await actions(page, "photo.txt");
  const saved = page.waitForEvent("download");
  await item(page, /^Télécharger$/).click();
  expect((await saved).suggestedFilename()).toBe("photo.txt");

  await actions(page, "photo.txt");
  await item(page, /^Mettre à la corbeille/).click();
  await expect(row(deck(page), "photo.txt")).toBeHidden();

  await actions(page, "mods.zip");
  await item(page, "Extraire ici").click();
  await expect(deck(page).locator("[data-folder$='/Downloads/mods']")).toBeVisible();

  await actions(page, "À essayer.txt");
  await item(page, /^Éditer/).click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("ma ligne");
  await page.keyboard.press("Control+s");
  await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await page.getByRole("button", { name: "Fermer" }).last().click();

  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await page.getByRole("navigation").getByRole("button", { name: "Corbeille", exact: true }).click();
  await expect(page.locator("[data-pane=trash]").getByText("photo.txt").first()).toBeVisible();
});

test("démo : jeux, aperçu et archive d'un dossier", async ({ page, site }, info) => {
  await page.goto(`${site}demo/?lang=fr`);
  await places(page, "Jeux");
  const games = page.locator("[data-pane=games]");
  const cover = games.getByRole("button", { name: "Turbo Comète", exact: true }).locator("img");
  await expect.poll(() => cover.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(300);
  await games.getByRole("button", { name: "Afficher en liste" }).click();
  await expect.poll(() => cover.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(64);
  await page.screenshot({ path: info.outputPath("jeux.png") });

  await places(page, "Dossier personnel");
  const open = async (name: string) => (mobile() ? row(deck(page), name).first().tap() : row(deck(page), name).first().dblclick());
  await open("Pictures");
  await expect(row(deck(page), "Captures")).toBeVisible();
  await actions(page, "Captures");
  const saved = page.waitForEvent("download");
  await item(page, "Télécharger (ZIP)").click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("Captures.zip");
  await file.saveAs(info.outputPath("Captures.zip"));
  if (mobile()) await open("Captures"); // retire la sélection laissée par le menu
  await open("Captures");
  await open("capture-02.png");
  await expect.poll(() => page.getByRole("dialog").getByRole("img", { name: "capture-02.png" }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(640);
});

test("démo : archive, recherche, analyse et corbeille", async ({ page, site }, info) => {
  await page.goto(`${site}demo/?lang=fr`);
  await actions(page, "À essayer.txt");
  await item(page, "Compresser…").click();
  await page.getByRole("dialog").getByRole("button", { name: "Compresser" }).click();
  await expect(row(deck(page), "À essayer.zip")).toBeVisible();

  await places(page, "Dossier personnel");
  await deck(page).getByRole("button", { name: "Filtrer" }).click();
  await page.keyboard.type("capture-02");
  await deck(page).getByRole("button", { name: "Chercher dans les sous-dossiers" }).click();
  await expect(row(deck(page), "capture-02.png")).toContainText("Pictures/Captures");

  await page.getByRole("banner").getByRole("button", { name: "Stockage" }).click();
  await page.getByRole("button", { name: /^Analyser/ }).first().click();
  const usage = page.locator("[data-pane=usage]");
  await usage.getByRole("tab", { name: "Restes de jeux" }).click();
  await expect(usage.getByRole("listitem")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("analyse.png") });
  await usage.getByRole("button", { name: /^Actions/ }).click();
  await item(page, /^Mettre à la corbeille/).click();
  await expect(usage.getByRole("tab", { name: "Restes de jeux" })).toBeHidden();
  await places(page, "Corbeille");
  const trash = page.locator("[data-pane=trash]");
  await trash.getByRole("button", { name: /^Restaurer : 9300010/ }).click();
  await expect(trash.getByText("9300010")).toHaveCount(0);

  await page.getByRole("button", { name: "Paramètres" }).click();
  await page.getByRole("button", { name: "Rapport de bug" }).click();
  await expect(page.getByRole("dialog", { name: "Rapport de bug" }).locator("pre")).toContainText("DeckDrop");
});

test("démo : script, droits et ajout à Steam", async ({ page, site }) => {
  await page.goto(`${site}demo/?lang=fr`);
  await actions(page, "nettoyer-cache.sh");
  await item(page, "Droits…").click();
  await page.getByRole("checkbox", { name: "Propriétaire : Exécution" }).check();
  await page.getByRole("button", { name: "Appliquer" }).click();
  await actions(page, "nettoyer-cache.sh");
  await item(page, "Droits…").click();
  await expect(page.getByRole("dialog")).toContainText("744");
  await page.getByRole("dialog").getByRole("button", { name: "Annuler" }).click();

  await actions(page, "nettoyer-cache.sh");
  await item(page, "Exécuter…").click();
  await page.getByRole("dialog").getByRole("button", { name: "Exécuter", exact: true }).click();
  const box = page.getByRole("dialog", { name: "nettoyer-cache.sh" });
  await box.getByLabel("Mot de passe", { exact: true }).fill("demo");
  await page.keyboard.press("Enter");
  await expect(box.getByRole("status")).toHaveText("Terminé");
  await expect(box.locator("pre")).not.toContainText("demo\n");
  await box.getByRole("button", { name: "Fermer" }).last().click();

  if (mobile()) await page.getByRole("button", { name: "Annuler la sélection" }).tap(); // laissée par le menu
  if (mobile()) await row(deck(page), "Puits sans fond").tap();
  else await row(deck(page), "Puits sans fond").dblclick();
  await actions(page, "Puits sans fond.exe");
  await item(page, "Ajouter à Steam…").click();
  await page.getByRole("dialog").getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(page.getByText("« Puits sans fond » ajouté à Steam")).toBeVisible();

  await places(page, "Jeux");
  for (const value of ["", "mangohud %command%"]) {
    await page.locator("[data-pane=games]").getByRole("button", { name: "Actions : Puits sans fond" }).click();
    await item(page, "Options de lancement…").click();
    const field = page.getByRole("dialog").getByRole("textbox");
    await expect(field).toHaveValue(value);
    if (value) break;
    await field.fill("mangohud %command%");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
});

test("démo : captures, sauvegardes, doublons et contenu d'une archive", async ({ page, site }, info) => {
  await page.goto(`${site}demo/?lang=fr`);
  await places(page, "Captures");
  const shots = page.locator("[data-pane=screenshots]");
  await expect.poll(() => shots.locator("img").first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100);
  await page.screenshot({ path: info.outputPath("captures.png") });

  await places(page, "Jeux");
  await page.locator("[data-pane=games]").getByRole("button", { name: "Actions : Turbo Comète" }).click();
  await item(page, /^Sauvegardes/).click();
  const box = page.getByRole("dialog");
  await box.getByRole("button", { name: "Sauvegarder maintenant" }).click();
  await expect(box.getByRole("button", { name: "Restaurer" }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("sauvegardes.png") });
  await box.getByRole("button", { name: "Fermer", exact: true }).click();

  await places(page, "Téléchargements");
  await actions(page, "mods.zip");
  await item(page, /contenu/i).click();
  await page.getByRole("dialog").getByRole("checkbox").first().check();
  await page.screenshot({ path: info.outputPath("archive.png") });
  await page.getByRole("dialog").getByRole("button", { name: /^Extraire la sélection/ }).click();
  await expect(deck(page).getByRole("button", { name: "Actions : mods", exact: true })).toBeVisible();

  await page.getByRole("banner").getByRole("button", { name: "Stockage" }).click();
  await page.getByRole("button", { name: /^Analyser/ }).first().click();
  await page.getByRole("tab", { name: "Doublons" }).click();
  await page.getByRole("button", { name: "Chercher les doublons" }).click();
  await expect(page.getByText(/à récupérer/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("doublons.png") });
});

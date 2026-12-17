import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test, type Deck } from "./deck";

const fixtures = new URL("../../backend/src/internal/jobs/testdata/", import.meta.url).pathname;
const deckPane = (page: Page) => page.locator("[data-pane=deck]");
const row = (pane: Locator, name: string) => pane.locator(`[data-path$="/${name}"]`);
const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });
const mobile = () => test.info().project.name === "mobile";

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

test("créer une archive, sans écraser la précédente", async ({ page, deck }, info) => {
  const dir = join(deck.home, "Downloads");
  mkdirSync(join(dir, "saves/niveau"), { recursive: true });
  writeFileSync(join(dir, "saves/niveau/partie.sav"), "partie".repeat(1000));
  await start(page, deck);
  await enter(page, "Downloads");
  const create = async (format: string) => {
    await menuOf(page, "saves");
    await item(page, "Compresser…").click();
    const box = page.getByRole("dialog", { name: "Créer une archive" });
    await expect(box.getByLabel("Nom de l'archive")).toHaveValue("saves");
    await box.getByRole("radio", { name: format }).click();
    await page.screenshot({ path: info.outputPath(`creer-${format}.png`) });
    await box.getByRole("button", { name: "Compresser" }).click();
    return box;
  };
  await create("ZIP");
  await expect(row(deckPane(page), "saves.zip")).toBeVisible();
  execFileSync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None and len(z.read('saves/niveau/partie.sav'))==6000", join(dir, "saves.zip")]);
  const before = readFileSync(join(dir, "saves.zip"));
  const box = await create("ZIP");
  await expect(box.getByRole("alert")).toBeVisible();
  await page.screenshot({ path: info.outputPath("existe.png") });
  await box.getByRole("button", { name: "Garder les deux" }).click();
  await expect(row(deckPane(page), "saves (1).zip")).toBeVisible();
  expect(readFileSync(join(dir, "saves.zip")).equals(before)).toBe(true);
  await create("TAR.ZST");
  await expect(row(deckPane(page), "saves.tar.zst")).toBeVisible();
});

test("archive protégée : mot de passe demandé, puis oublié", async ({ page, deck }, info) => {
  const dir = join(deck.home, "Downloads");
  copyFileSync(join(fixtures, "aes.zip"), join(dir, "coffre.zip"));
  await start(page, deck);
  await enter(page, "Downloads");
  await menuOf(page, "coffre.zip");
  await item(page, "Extraire ici").click();
  const box = page.getByRole("dialog", { name: "Archive protégée" });
  const field = box.getByLabel("Mot de passe de l'archive");
  await field.fill("mauvais");
  await field.press("Enter");
  await expect(box.getByRole("alert")).toHaveText("Mot de passe incorrect");
  await page.screenshot({ path: info.outputPath("mot-de-passe.png") });
  await field.fill("secret");
  await field.press("Enter");
  await expect(box).toBeHidden();
  await expect(row(deckPane(page), "coffre")).toBeVisible();
  expect(readFileSync(join(dir, "coffre/sous/b.txt"), "utf8")).toBe("b");
  const settings = join(deck.root, "reglages");
  for (const name of readdirSync(settings, { recursive: true, withFileTypes: true })) {
    if (name.isFile()) expect(readFileSync(join(name.parentPath, name.name), "utf8"), name.name).not.toContain('"secret"');
  }
});

test("recherche dans les sous-dossiers", async ({ page, deck }, info) => {
  mkdirSync(join(deck.home, "Downloads/a/b"), { recursive: true });
  writeFileSync(join(deck.home, "Downloads/a/b/Été 2026.txt"), "x");
  await start(page, deck);
  const pane = deckPane(page);
  await pane.getByRole("button", { name: "Filtrer" }).click();
  await page.keyboard.type("ete");
  await expect(row(pane, "Été 2026.txt")).toBeHidden();
  await pane.getByRole("button", { name: "Chercher dans les sous-dossiers" }).click();
  await expect(row(pane, "Été 2026.txt")).toBeVisible();
  await expect(row(pane, "Été 2026.txt")).toContainText("Downloads/a/b");
  await expect(pane.getByRole("status").filter({ hasText: "1 trouvé" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("recherche.png") });
  await menuOf(page, "Été 2026.txt");
  await item(page, "Ouvrir l'emplacement").click();
  await expect(row(pane, "Été 2026.txt")).toBeVisible();
  await expect(pane.getByRole("button", { name: "Chercher dans les sous-dossiers" })).toBeHidden();
});

test("corbeille : tailles, sélection, conflit et vidage automatique", async ({ page, deck }, info) => {
  const dir = join(deck.home, "Downloads");
  await start(page, deck);
  await enter(page, "Downloads");
  for (const name of ["notes.txt", "film.mkv"]) {
    await menuOf(page, name);
    await item(page, "Mettre à la corbeille").click();
    await expect(row(deckPane(page), name)).toBeHidden();
  }
  writeFileSync(join(dir, "notes.txt"), "nouveau");
  await place(page, "Corbeille");
  const trash = page.locator("[data-pane=trash]");
  await expect(trash).toContainText("2 élément(s) · 3,3 Mo");
  await trash.getByRole("checkbox", { name: "Sélectionner notes.txt" }).check();
  await trash.getByRole("button", { name: "Tout sélectionner" }).click();
  await page.screenshot({ path: info.outputPath("corbeille.png") });
  await trash.getByRole("button", { name: "Restaurer", exact: true }).click();
  const box = page.getByRole("dialog");
  await expect(box).toContainText("notes.txt");
  await expect(box.getByRole("button", { name: "Remplacer" })).toBeHidden();
  expect(existsSync(join(dir, "film.mkv"))).toBe(false);
  await box.getByRole("button", { name: "Garder les deux" }).click();
  await expect(trash).toContainText("La corbeille est vide");
  expect(readFileSync(join(dir, "notes.txt"), "utf8")).toBe("nouveau");
  expect(readFileSync(join(dir, "notes (1).txt"), "utf8")).toBe("bonjour");

  await trash.getByRole("button", { name: "Vidage automatique" }).click();
  await item(page, "Après 30 jours").click();
  await page.getByRole("dialog").getByRole("button", { name: "Activer" }).click();
  await expect(trash.getByRole("button", { name: /Vidage automatique : Après 30 jours/ })).toBeVisible();
});

test("analyse du stockage : dossiers, gros fichiers et restes de jeux", async ({ page, deck }, info) => {
  const steam = join(deck.home, ".local/share/Steam/steamapps");
  mkdirSync(join(steam, "compatdata/777/pfx"), { recursive: true });
  writeFileSync(join(steam, "compatdata/777/pfx/save.dat"), Buffer.alloc(50_000));
  writeFileSync(join(steam, "libraryfolders.vdf"), `"libraryfolders" { "0" { "path" "${join(deck.home, ".local/share/Steam")}" "apps" { "4242" "1" } } }`);
  await start(page, deck);
  await page.getByRole("banner").getByRole("button", { name: "Stockage" }).click();
  await page.getByRole("button", { name: /^Analyser/ }).first().click();
  const pane = page.locator("[data-pane=usage]");
  await expect(pane.getByRole("listitem").first()).toContainText("Downloads");
  await page.screenshot({ path: info.outputPath("analyse.png") });
  await pane.getByRole("tab", { name: "Restes de jeux" }).click();
  await expect(pane.getByRole("listitem")).toHaveCount(1);
  await expect(pane.getByRole("listitem")).toContainText("777");
  await page.screenshot({ path: info.outputPath("restes.png") });
  await pane.getByRole("tab", { name: "Gros fichiers" }).click();
  await expect(pane.getByRole("listitem").first()).toContainText("film.mkv");
  await pane.getByRole("tab", { name: "Contenu" }).click();
  await pane.getByTitle(join(deck.home, "Downloads"), { exact: true }).click();
  await expect(pane.getByRole("listitem").first()).toContainText("film.mkv");
  await pane.getByRole("button", { name: /Actions.*film\.mkv|film\.mkv.*Actions/ }).click();
  await item(page, "Mettre à la corbeille").click();
  await expect(pane.getByRole("listitem").first()).not.toContainText("film.mkv");
  await page.goBack();
  await expect(pane.getByRole("listitem").first()).toBeVisible();
});

test("le tri reste après un rechargement", async ({ page, deck }) => {
  test.skip(mobile(), "colonnes masquées sur téléphone");
  await start(page, deck);
  await enter(page, "Downloads");
  const names = () => deckPane(page).locator("[data-path]").evaluateAll((all) => all.map((e) => e.getAttribute("data-path")!.split("/").pop()));
  await deckPane(page).getByRole("button", { name: "Taille" }).click();
  const sorted = await names();
  await page.reload();
  await expect(row(deckPane(page), "notes.txt")).toBeVisible();
  expect(await names()).toEqual(sorted);
  await expect(deckPane(page).getByRole("button", { name: "Taille" })).toBeVisible();
});

test("un favori suit son dossier renommé", async ({ page, deck }) => {
  await start(page, deck);
  await menuOf(page, "Emulation");
  await item(page, "Ajouter aux favoris").click();
  await menuOf(page, "Emulation");
  await item(page, "Renommer").click();
  await page.getByLabel("Nom", { exact: true }).fill("Consoles");
  await page.getByRole("button", { name: "Renommer" }).click();
  await expect(row(deckPane(page), "Consoles")).toBeVisible();
  const list = await page.evaluate(() => fetch("/api/favorites", { headers: { "X-DeckDrop": "1" } }).then((r) => r.json()));
  expect(list.map((f: { path: string }) => f.path)).toEqual([join(deck.home, "Consoles")]);
});

test("raccourcis en anglais", async ({ browser, deck }) => {
  test.skip(mobile(), "pas de clavier");
  const page = await (await browser.newContext({ locale: "en-US" })).newPage();
  await start(page, deck);
  await menuOf(page, "Downloads");
  await expect(item(page, /Move to trash.*Del/)).toBeVisible();
  await expect(page.getByRole("menu")).toContainText("Shift Del");
  await expect(page.getByRole("menu")).not.toContainText("Suppr");
  await page.context().close();
});

test("rapport : lisible avant d'être téléchargé", async ({ page, deck }, info) => {
  await start(page, deck);
  await page.getByRole("button", { name: "Paramètres" }).click();
  await page.getByRole("button", { name: "Rapport de bug" }).click();
  const box = page.getByRole("dialog", { name: "Rapport de bug" });
  await expect(box.locator("pre")).toContainText("DeckDrop");
  await page.screenshot({ path: info.outputPath("rapport.png") });
  const download = page.waitForEvent("download");
  await box.getByRole("button", { name: "Télécharger le rapport" }).click();
  expect((await download).suggestedFilename()).toBe("DeckDrop-rapport.txt");
});

test("le panneau du Deck suit et arrête un transfert", async ({ page, deck }) => {
  const big = join(deck.home, "Downloads/enorme.bin");
  writeFileSync(big, "");
  truncateSync(big, 6 * 2 ** 30); // fichier creux : long à compresser, sans occuper le disque
  await start(page, deck);
  await page.evaluate(
    (home) => fetch("/api/jobs", { method: "POST", headers: { "X-DeckDrop": "1", "Content-Type": "application/json" }, body: JSON.stringify({ kind: "compress", src: "deck", dst: "deck", dir: home, paths: [`${home}/Downloads/enorme.bin`], name: "enorme.zip" }) }),
    deck.home,
  );
  await expect.poll(async () => (await deck.call("transfers"))[0]?.bytes_done ?? 0).toBeGreaterThan(0);
  const [job] = await deck.call("transfers");
  expect(job).toMatchObject({ kind: "compress", name: "enorme.zip", pausable: true, paused: false });
  expect((await deck.call("transfer", { id: job.id, action: "pause" }))[0].paused).toBe(true);
  expect((await deck.call("transfer", { id: job.id, action: "resume" }))[0].paused).toBe(false);
  await deck.call("transfer", { id: job.id, action: "cancel" });
  await expect.poll(() => deck.call("transfers")).toEqual([]);
  expect(readdirSync(deck.home).filter((n) => n.includes("enorme"))).toEqual([]);
});

test("droits : une case par droit, et le contenu des dossiers", async ({ page, deck }, info) => {
  const script = join(deck.home, "Downloads/outils/lancer.sh");
  mkdirSync(join(deck.home, "Downloads/outils"));
  writeFileSync(script, "#!/bin/sh\n", { mode: 0o644 });
  const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
  await start(page, deck);
  await enter(page, "Downloads");
  await enter(page, "outils");
  await menuOf(page, "lancer.sh");
  await item(page, "Droits…").click();
  const box = page.getByRole("dialog", { name: "Droits" });
  await expect(box).toContainText("644");
  await box.getByRole("checkbox", { name: "Propriétaire : Exécution" }).check();
  await page.screenshot({ path: info.outputPath("droits.png") });
  await box.getByRole("button", { name: "Appliquer" }).click();
  await expect(box).toBeHidden();
  expect(mode(script)).toBe("744");
  await deckPane(page).getByRole("button", { name: "Dossier parent" }).click();
  await menuOf(page, "outils");
  await item(page, "Droits…").click();
  await box.getByRole("checkbox", { name: "Autres : Lecture" }).uncheck();
  await box.getByRole("checkbox", { name: "Appliquer aussi au contenu des dossiers" }).check();
  await page.screenshot({ path: info.outputPath("droits-dossier.png") });
  await box.getByRole("button", { name: "Appliquer" }).click();
  await expect(box).toBeHidden();
  expect(mode(script).at(-1)).toBe("1");
});

test("script : désactivé par défaut, questions, mot de passe et arrêt", async ({ page, deck }, info) => {
  writeFileSync(
    join(deck.home, "Downloads/question.sh"),
    "read -p 'Ton nom : ' nom\necho \"Bonjour $nom\"\nread -s -p 'Password: ' secret\necho\nprintf '\\033[32m10%%\\r100%%\\033[0m\\n'\necho \"${#secret} lettres\"\necho ok > resultat.txt\nexit 4\n",
  );
  writeFileSync(join(deck.home, "Downloads/boucle.sh"), "echo prêt\nwhile true; do sleep 1; done\n");
  await start(page, deck);
  await enter(page, "Downloads");
  const run = async (name: string) => {
    await menuOf(page, name);
    await item(page, "Exécuter…").click();
  };
  await run("question.sh");
  await expect(page.getByRole("dialog", { name: "Exécution de scripts désactivée" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Fermer" }).last().click();

  await deck.call("set_scripts", { scripts: true });
  await run("question.sh");
  await page.getByRole("dialog").getByRole("button", { name: "Exécuter", exact: true }).click();
  const box = page.getByRole("dialog", { name: "question.sh" });
  const output = box.getByLabel("Sortie du script");
  await expect(output).toContainText("Ton nom :");
  await box.getByLabel("Répondre au script").fill("Marin");
  await page.keyboard.press("Enter");
  await expect(output).toContainText("Bonjour Marin");
  const secret = box.getByLabel("Mot de passe", { exact: true });
  await expect(secret).toHaveAttribute("type", "password");
  await expect(box).toContainText("Cette page n'est pas chiffrée");
  await secret.fill("abc-secret");
  await page.screenshot({ path: info.outputPath("script-secret.png") });
  await page.keyboard.press("Enter");
  await expect(box.getByRole("status")).toHaveText("Terminé avec le code d'erreur 4");
  await expect(output).toContainText("10 lettres");
  await expect(output).toContainText("100%");
  await expect(output).not.toContainText("secret");
  await page.screenshot({ path: info.outputPath("script-fin.png") });
  await box.getByRole("button", { name: "Fermer" }).last().click();
  await expect(row(deckPane(page), "resultat.txt")).toBeVisible();

  // Laissé en cours, il se retrouve après un rechargement.
  await run("boucle.sh");
  await page.getByRole("dialog").getByRole("button", { name: "Exécuter", exact: true }).click();
  const loop = page.getByRole("dialog", { name: "boucle.sh" });
  await expect(loop).toContainText("prêt");
  await loop.getByRole("button", { name: "Fermer" }).click();
  await page.getByRole("button", { name: "Laisser tourner" }).click();
  await expect(loop).toBeHidden();
  await page.reload();
  await expect(loop).toContainText("prêt");
  await loop.getByRole("button", { name: "Arrêter" }).click();
  await expect(loop.getByRole("status")).toHaveText("Arrêté", { timeout: 10_000 });

  await deck.call("disable_auth");
  await expect(deck.call("set_scripts", { scripts: true })).rejects.toThrow("mot de passe");
});

test("ajouter un jeu à Steam", async ({ page, deck }, info) => {
  mkdirSync(join(deck.home, "Downloads/Mon jeu"));
  const exe = join(deck.home, "Downloads/Mon jeu/Aventure.exe");
  writeFileSync(exe, "MZ");
  deck.onEvent = ({ event, data }) => {
    if (event !== "steam") return;
    const result = data.action === "tools" ? [{ id: "proton_experimental", name: "Proton Experimental" }, { id: "GE-Proton10", name: "GE-Proton10" }] : { app: 3_000_000_001 };
    void deck.call("steam_result", { id: data.id, result });
  };
  await start(page, deck);
  await enter(page, "Downloads");
  await enter(page, "Mon jeu");
  await menuOf(page, "Aventure.exe");
  await item(page, "Ajouter à Steam…").click();
  const box = page.getByRole("dialog", { name: "Ajouter à Steam" });
  await expect(box.getByLabel("Nom dans la bibliothèque")).toHaveValue("Aventure");
  await box.getByLabel("Lancer avec").selectOption("GE-Proton10");
  await box.getByLabel("Options de lancement").fill("-windowed");
  await page.screenshot({ path: info.outputPath("steam.png") });
  await box.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(page.getByText("« Aventure » ajouté à Steam")).toBeVisible();
  const asked = deck.events.filter((e) => e.event === "steam" && e.data.action === "add");
  expect(asked).toHaveLength(1);
  expect(asked[0]!.data.data).toEqual({ name: "Aventure", exe, dir: join(deck.home, "Downloads/Mon jeu"), options: "-windowed", tool: "GE-Proton10" });
});

test("pas de raccourci vers la racine, mais elle reste accessible", async ({ page, deck }) => {
  await start(page, deck);
  if (mobile()) await page.getByRole("button", { name: "Emplacements" }).tap();
  await expect(page.getByRole("navigation").getByRole("button", { name: "Dossier personnel", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation").getByRole("button", { name: "Système", exact: true })).toHaveCount(0);
});

test("options de lancement d'un jeu", async ({ page, deck }, info) => {
  const steam = join(deck.home, ".local/share/Steam/steamapps");
  mkdirSync(join(steam, "common/Portal 2"), { recursive: true });
  writeFileSync(join(steam, "appmanifest_620.acf"), '"AppState"\n{\n"appid" "620"\n"name" "Portal 2"\n"installdir" "Portal 2"\n}\n');
  let [current, refuse] = ["mangohud %command%", true];
  deck.onEvent = ({ event, data }) => {
    if (event !== "steam") return;
    if (refuse) return void deck.call("steam_result", { id: data.id, error: "non" });
    if (data.action === "set_options") current = data.data.options;
    void deck.call("steam_result", { id: data.id, result: data.action === "options" ? { options: current } : true });
  };
  await start(page, deck);
  await place(page, "Jeux");
  const open = async () => {
    await page.getByRole("button", { name: "Actions : Portal 2" }).click();
    await item(page, "Options de lancement…").click();
  };
  await open();
  const box = page.getByRole("dialog", { name: "Options de lancement" });
  // Sans les options actuelles, rien à modifier : on risquerait de les effacer.
  await expect(box.getByRole("alert")).toHaveText("Steam a refusé la demande");
  await expect(box.getByRole("textbox")).toHaveCount(0);
  refuse = false;
  await box.getByRole("button", { name: "Réessayer" }).click();
  const field = box.getByLabel("Options de lancement", { exact: true });
  await expect(field).toHaveValue("mangohud %command%");
  await expect(box.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await field.fill("PROTON_LOG=1 %command%\n-novid");
  await page.screenshot({ path: info.outputPath("options.png") });
  await field.press("Enter");
  await expect(page.getByText("Options de lancement enregistrées")).toBeVisible();
  expect(current).toBe("PROTON_LOG=1 %command% -novid");
  expect(deck.events.findLast((e) => e.event === "steam")!.data.data).toMatchObject({ app: 620, steam: true });
  await open();
  await expect(field).toHaveValue(current);
  await field.fill("");
  await box.getByRole("button", { name: "Enregistrer" }).click();
  await expect(box).toBeHidden();
  expect(current).toBe("");
});

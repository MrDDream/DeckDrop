// Captures pour le README et la page du projet, prises sur la démo en marche :
//   make demo LANGUE=en && node scripts/captures.mjs en
//   make demo && node scripts/captures.mjs fr
// L'adresse et le code d'accès réels de la machine sont remplacés par des exemples.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(new URL("../tests/", import.meta.url))("@playwright/test");
const lang = process.argv[2] === "fr" ? "fr" : "en";
const say = (fr, en) => (lang === "fr" ? fr : en);
const out = new URL(`../docs/img/${lang}/`, import.meta.url).pathname;
mkdirSync(out, { recursive: true });

const WEB = "http://localhost:8790";
const PANEL = "http://localhost:8791";
const call = (method, params = {}) =>
  fetch(`${PANEL}/call`, { method: "POST", headers: { "X-DeckDrop-Demo": "1" }, body: JSON.stringify({ method, params }) }).then((r) => r.json()).then((r) => r.result);

const browser = await chromium.launch();
const tools = await browser.newPage();

/** Playwright ne sait pas écrire de WebP : Chromium s'en charge. */
async function save(name, shot) {
  const url = await tools.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.86);
  }, shot.toString("base64"));
  writeFileSync(`${out}${name}.webp`, Buffer.from(url.split(",")[1], "base64"));
  console.log(`${lang}/${name}.webp`);
}

async function open(options) {
  const context = await browser.newContext({ locale: say("fr-FR", "en-US"), colorScheme: "dark", ...options });
  const page = await context.newPage();
  await page.goto(`${WEB}/${new URL((await call("link")).url).hash}`);
  await page.locator("[data-pane=deck]").waitFor();
  await page.waitForTimeout(900);
  return page;
}
const api = (page, method, path, body) =>
  page.evaluate(async ([m, p, b]) => (await fetch(`/api/${p}`, { method: m, headers: { "X-DeckDrop": "1", "Content-Type": "application/json" }, body: b })).json(), [method, path, body && JSON.stringify(body)]);

async function goTo(page, path) {
  const deck = page.locator("[data-pane=deck]");
  await deck.getByRole("button", { name: say("Écrire un chemin", "Type a path") }).click();
  await page.getByLabel(say("Chemin du dossier", "Folder path")).fill(path);
  await page.getByLabel(say("Chemin du dossier", "Folder path")).press("Enter");
  await page.waitForTimeout(700);
}

// Ordinateur : serveur à gauche, Deck à droite, une copie en cours.
const page = await open({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1.5 });
const nas = say("NAS de démo", "Home NAS");
await page.locator("[data-pane=local]").getByRole("button", { name: say("Poste", "This device") }).first().click();
await page.getByRole("menuitem", { name: nas }).click();
await goTo(page, "~/Pictures/Captures");
await page.locator("[data-pane=deck]").getByRole("button", { name: say("Afficher en vignettes", "Show as thumbnails") }).click();
await page.waitForTimeout(1500);
const [{ id: server }] = await api(page, "GET", "remotes");
const card = `/run/media/deck/${say("CarteSD/Films/Le voyage", "SDCard/Movies/The Journey")}.mkv`;
const copy = () => api(page, "POST", "jobs", { kind: "copy", src: "deck", paths: [card], dst: server, dir: say("/partage/Maison/Films", "/partage/Home/Movies"), conflict: "rename" });
const reach = async (id, share) => {
  for (;;) {
    const job = (await api(page, "GET", "jobs")).find((j) => j.id === id);
    if (job.bytes && job.bytes_done / job.bytes > share) return;
    await page.waitForTimeout(60);
  }
};
/** La page ne demande les travaux que toutes les cinq secondes : une pause l'attend. */
const seen = async (where, share) => {
  await reach(job.id, share);
  await api(page, "POST", `jobs/${job.id}/pause`);
  await where.getByTestId("transfert").waitFor();
  await api(page, "POST", `jobs/${job.id}/resume`);
  await where.waitForTimeout(1200);
};
let job = await copy();
await seen(page, 0.15);
await save("desktop", await page.screenshot());
await page.getByTestId("transfert").click();
await api(page, "POST", `jobs/${job.id}/pause`);
await page.waitForTimeout(900);
await save("transfers", await page.screenshot({ clip: { x: 720, y: 0, width: 720, height: 430 } }));
await api(page, "DELETE", `jobs/${job.id}`);
await page.waitForTimeout(1200);
await page.keyboard.press("Escape");

await page.reload(); // retire le travail annulé de la barre
await page.waitForTimeout(1200);
await page.getByRole("button", { name: say("Jeux", "Games"), exact: true }).first().click();
await page.waitForTimeout(1200);
await save("games", await page.screenshot());

// Options de lancement, puis un script qui tourne.
const dialog = page.getByRole("dialog");
await page.getByRole("button", { name: say("Actions : Les Brumes d'Orval", "Actions: Mists of Orval") }).first().click();
await page.getByRole("menuitem", { name: say("Options de lancement…", "Launch options…") }).click();
await dialog.getByRole("textbox").waitFor();
await page.waitForTimeout(500);
await save("options", await page.screenshot({ clip: { x: 360, y: 215, width: 720, height: 430 } }));
await page.keyboard.press("Escape");
await call("set_scripts", { scripts: true });
await page.setViewportSize({ width: 900, height: 538 });
await page.reload();
await page.waitForTimeout(900);
await page.getByRole("navigation").getByRole("button", { name: say("Téléchargements", "Downloads"), exact: true }).click();
const file = say("nettoyer-cache.sh", "clean-cache.sh");
await page.locator(`[data-path$="/${file}"]`).first().click({ button: "right" });
await page.getByRole("menuitem", { name: say("Exécuter…", "Run…") }).click();
await dialog.getByRole("button", { name: say("Exécuter", "Run"), exact: true }).click();
await dialog.getByRole("textbox").fill("Marin");
await page.keyboard.press("Enter");
await page.waitForTimeout(3600);
await save("script", await page.screenshot());
await page.keyboard.press("Enter");
await page.waitForTimeout(800);
await call("set_scripts", { scripts: false });

// Captures et vidéos de Steam par jeu, puis sauvegardes d'un jeu.
await page.reload();
await page.waitForTimeout(900);
await page.locator("[data-pane=deck]").first().click();
await page.getByRole("navigation").getByRole("button", { name: "Captures", exact: true }).click();
await page.locator("section[aria-label]:not([data-pane])").first().waitFor();
const other = page.locator("[data-pane]:not([data-pane=screenshots])").first();
while (await other.count()) await other.getByRole("button", { name: say("Fermer le panneau", "Close pane") }).click();
await page.getByRole("button", { name: say("Par jeu", "By game") }).click();
await page.waitForTimeout(1200);
await save("shots", await page.screenshot());
await page.setViewportSize({ width: 1080, height: 645 });
await page.getByRole("navigation").getByRole("button", { name: say("Jeux", "Games"), exact: true }).click();
await page.getByRole("button", { name: say("Actions : Les Brumes d'Orval", "Actions: Mists of Orval") }).first().click();
await page.getByRole("menuitem", { name: say("Sauvegardes…", "Saves…") }).click();
await dialog.getByRole("button", { name: say("Sauvegarder", "Back up") }).first().click();
await dialog.getByRole("button", { name: say(/^Restaurer/, /^Restore/) }).first().waitFor();
await page.waitForTimeout(4500); // le message de fin disparaît
await save("saves", await page.screenshot());
await page.keyboard.press("Escape");

// Téléphone.
const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2, viewport: { width: 390, height: 800 } };
const mobile = await open(phone);
await goTo(mobile, "~/Downloads");
job = await copy();
await seen(mobile, 0.3);
await save("phone", await mobile.screenshot());
await api(page, "DELETE", `jobs/${job.id}`);
await mobile.getByRole("button", { name: say("Emplacements", "Places") }).tap();
await mobile.waitForTimeout(400);
await save("phone-menu", await mobile.screenshot());

// Console : le panneau du plugin devant une bibliothèque inventée.
const deck = await browser.newPage({ locale: say("fr-FR", "en-US"), viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
await deck.route("**/call", async (route) => {
  const response = await route.fetch();
  const body = await response.json();
  if (body.result?.urls) Object.assign(body.result, { urls: ["http://192.168.1.20:8787"], local_name: "http://steamdeck.local:8787", code: "48291507", update: null, version: body.result.version.replace("-demo", "") });
  await route.fulfill({ response, json: body });
});
await deck.goto(PANEL);
await deck.waitForTimeout(800);
const covers = [];
for (const game of await api(page, "GET", "games")) {
  const image = await page.evaluate(async (id) => {
    const r = await fetch(`/api/games/${id}/cover`);
    if (!r.ok) return "";
    const bytes = new Uint8Array(await r.arrayBuffer());
    return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
  }, game.id);
  covers.push({ name: game.name, image });
}
await deck.evaluate(
  ([list, title]) => {
    const home = document.querySelector(".home");
    home.style.cssText = "padding:56px 44px;overflow:hidden;background:radial-gradient(120% 90% at 20% 0,#23262c,#0d0e10 70%)";
    home.innerHTML = `<p style="margin:0 0 22px;color:#e3e6ea;font-size:22px;font-weight:600">${title}</p><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:18px"></div>`;
    for (const { name, image } of list) {
      if (!image) {
        const tile = Object.assign(document.createElement("div"), { textContent: name });
        tile.style.cssText = "display:grid;place-items:center;aspect-ratio:2/3;padding:12px;border-radius:8px;background:linear-gradient(160deg,#3a3d43,#1b1d20);color:#e3e6ea;font-weight:600;text-align:center";
        home.lastChild.append(tile);
        continue;
      }
      const img = Object.assign(new Image(), { src: `data:image/png;base64,${image}`, alt: name });
      img.style.cssText = "width:100%;border-radius:8px;display:block;box-shadow:0 10px 24px #0009";
      home.lastChild.append(img);
    }
  },
  [covers, say("Bibliothèque", "Library")],
);
await deck.waitForTimeout(400);
await save("panel", await deck.screenshot());

// Les trois appareils réunis, tels que la page du projet les montre.
const site = await browser.newPage({ viewport: { width: 1240, height: 900 }, deviceScaleFactor: 1.5 });
await site.goto(new URL(`../docs/${say("fr/", "")}index.html`, import.meta.url).href);
await site.waitForLoadState("networkidle");
await save("hero", await site.locator(".stage").screenshot());
await browser.close();

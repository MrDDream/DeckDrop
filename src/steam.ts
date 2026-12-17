import { callable, toaster } from "@decky/api";
import { texts } from "./texts";

/** Demandes du serveur au client Steam : lui seul peut modifier la bibliothèque pendant qu'il tourne. */
type App = { app: number; steam: boolean };
type Details = { strLaunchOptions?: string; strShortcutLaunchOptions?: string };
type Shortcut = { name: string; exe: string; dir: string; options: string; tool: string };
export type Question = { id: string } & ({ action: "tools"; data: { apps: number[] } } | { action: "add"; data: Shortcut } | { action: "options"; data: App } | { action: "set_options"; data: App & { options: string } });

const call = callable<[method: string, params?: object], unknown>("call");

/** Versions de Proton. Steam les donne pour un jeu : on essaie ceux qu'il connaît. */
async function tools(apps: number[]) {
  for (const app of [...apps, 0]) {
    const list = await SteamClient.Apps.GetAvailableCompatTools(app).catch(() => []);
    const proton = (list ?? []).filter((x) => !/linux ?runtime/i.test(`${x.strToolName} ${x.strDisplayName}`.replace(/_/g, " ")));
    if (proton.length) return proton.map((x) => ({ id: x.strToolName, name: x.strDisplayName || x.strToolName }));
  }
  return [];
}

/** Fiche d'un jeu, dès qu'elle convient. Rien si Steam ne la donne pas à temps. */
const details = (app: number, fits: (known: Details) => boolean = () => true) =>
  new Promise<Details | undefined>((resolve) => {
    let watch: { unregister: () => void } | undefined;
    const timer = setTimeout(done, 3000);
    function done(known?: Details) {
      clearTimeout(timer);
      setTimeout(() => watch?.unregister());
      resolve(known);
    }
    watch = SteamClient.Apps.RegisterForAppDetails(app, (known: Details) => known && fits(known) && done(known));
  });

const optionsOf = (known: Details, steam: boolean) => (steam ? known.strLaunchOptions : known.strShortcutLaunchOptions || known.strLaunchOptions) ?? "";

async function options({ app, steam }: App) {
  const known = await details(app);
  if (!known) throw new Error("RegisterForAppDetails");
  return { options: optionsOf(known, steam) };
}

async function setOptions({ app, steam, options: wanted }: App & { options: string }) {
  if (steam) SteamClient.Apps.SetAppLaunchOptions(app, wanted);
  else SteamClient.Apps.SetShortcutLaunchOptions(app, wanted);
  // Steam ne dit pas s'il a accepté : on relit.
  if (!(await details(app, (known) => optionsOf(known, steam).trim() === wanted))) throw new Error("SetLaunchOptions");
  return true;
}

async function add({ name, exe, dir, options, tool }: Shortcut) {
  const apps = SteamClient.Apps;
  const [program, folder] = [`"${exe}"`, `"${dir}"`]; // Steam sépare la commande aux espaces
  const app = await apps.AddShortcut(name, program, folder, options);
  if (!app) throw new Error("AddShortcut");
  await details(app); // avant de connaître le nouveau jeu, Steam ignore ses réglages
  // Steam reprend parfois le nom du fichier et oublie les options données à l'ajout.
  apps.SetShortcutName(app, name);
  apps.SetShortcutExe(app, program);
  apps.SetShortcutStartDir(app, folder);
  apps.SetShortcutLaunchOptions(app, options);
  if (tool) apps.SpecifyCompatTool(app, tool);
  toaster.toast({ title: texts().steamAdded, body: name });
  return { app };
}

function run(question: Question): Promise<unknown> {
  switch (question.action) {
    case "tools": return tools(question.data.apps);
    case "add": return add(question.data);
    case "options": return options(question.data);
    case "set_options": return setOptions(question.data);
  }
}

export async function answerSteam(question: Question) {
  const answer = await run(question).then(
    (result) => ({ result }),
    (e: unknown) => ({ error: e instanceof Error ? e.message || "Steam" : String(e) }),
  );
  await call("steam_result", { id: question.id, ...answer }).catch(() => {}); // demande abandonnée
}

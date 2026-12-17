import { base, disks, Refusal, say } from "./disk";

// Faux terminal de la démo : un scénario écrit d'avance, avec une demande de mot de passe.

type Run = { id: string; path: string; text: string; alive: boolean; secret: boolean; stopped: boolean; code: number };
const runs = new Map<string, Run>();
let last = 0;

export function startScript(path: string) {
  disks.get("deck")!.get(path);
  if (!/\.(sh|bash|py)$/i.test(path)) throw new Refusal(400, "not_script");
  const known = [...runs.values()].find((r) => r.alive && r.path === path);
  if (known) return { id: known.id };
  const run: Run = { id: `s${++last}`, path, text: say(`Démo : ${base(path)} n'est pas vraiment exécuté.\r\n`, `Demo: ${base(path)} is not really run.\r\n`), alive: true, secret: false, stopped: false, code: 0 };
  runs.set(run.id, run);
  setTimeout(() => {
    if (!run.alive) return;
    run.text += say("Recherche des caches…\r\n[sudo] Mot de passe de deck : ", "Looking for caches…\r\n[sudo] password for deck: ");
    run.secret = true;
  }, 700);
  return { id: run.id };
}

function find(id: string) {
  const run = runs.get(id);
  if (!run) throw new Refusal(404, "script_gone");
  return run;
}

export const listScripts = () => [...runs.values()].filter((r) => r.alive).map((r) => ({ ...r, text: "", next: 0, lost: false }));

/** Comme le Deck, attend du nouveau un moment. */
export async function readScript(id: string, after: number, secret: boolean) {
  const run = find(id);
  for (let i = 0; i < 50 && run.alive && run.text.length <= after && run.secret === secret; i++) await new Promise((r) => setTimeout(r, 100));
  return { ...run, text: run.text.slice(after), next: run.text.length, lost: false };
}

export function tellScript(id: string, text: string, secret: boolean) {
  const run = find(id);
  if (!run.alive) throw new Refusal(409, "script_ended");
  if (!secret) return void (run.text += `${text}\r\n`);
  if (!run.secret) throw new Refusal(409, "script_visible");
  run.secret = false;
  run.text += "\r\n";
  setTimeout(() => {
    if (!run.alive) return;
    run.text += say("Terminé.\r\n", "Done.\r\n");
    run.alive = false;
  }, 900);
}

export function stopScript(id: string) {
  const run = find(id);
  if (run.alive) Object.assign(run, { alive: false, secret: false, stopped: true, code: -1 });
}

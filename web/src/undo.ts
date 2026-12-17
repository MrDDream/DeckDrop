import { api, errorCode, post, type Job, type TrashItem } from "./api";
import { client, refreshAll } from "./client";
import { t } from "./i18n";
import { parentPath } from "./local";
import { notify, notifyError } from "./ui";

/**
 * Dernières actions faites depuis cette page, et comment revenir en arrière. Rien n'est
 * gardé après un rechargement : le dossier a pu changer entre-temps.
 */
type Step = { run: () => Promise<boolean> }; // vrai si le retour est déjà terminé
const steps: Step[] = [];
const MAX = 10;

function remember(text: string, run: Step["run"]) {
  const step = { run };
  steps.push(step);
  if (steps.length > MAX) steps.shift();
  notify(text, false, { label: t("undo.run"), run: () => void undo(step) });
}

export async function undo(step = steps.at(-1)) {
  const at = step ? steps.indexOf(step) : -1;
  if (at < 0) return notify(t("undo.nothing"));
  steps.splice(at, 1);
  try {
    if (await step!.run()) notify(t("undo.done"));
  } catch (e) {
    const code = errorCode(e);
    if (code === "not_found") notify(t("undo.gone"), true);
    else if (["exists", "conflict", "bad_target"].includes(code)) notify(t("undo.taken"), true);
    else notifyError(e);
  }
  refreshAll();
}

export const renamed = (name: string, back: () => Promise<unknown>) => remember(t("undo.renamed", { name }), () => back().then(() => true));

/* Travaux du Deck : on ne peut y revenir qu'une fois terminés. */

const mine = new Set<string>();
const backwards = new Set<string>();

/** Retient un déplacement ou une mise à la corbeille lancés ici. */
export const follow = (job: Job) => void mine.add(job.id);

/** Appelé à la fin de chaque travail. Vrai si un message a été montré. */
export function finished(j: Job): boolean {
  if (backwards.delete(j.id)) {
    if (j.state === "done") notify(t("undo.done"));
    return true;
  }
  if (!mine.delete(j.id) || j.state !== "done" || j.skipped > 0) return false;
  if (j.kind === "trash") {
    remember(t("trash.moved"), async () => {
      const bin = await api<TrashItem[]>("trash");
      const since = Date.parse(j.started ?? "") - 2000; // la corbeille note des secondes entières
      const ids = j.paths.map((path) => bin.filter((i) => i.from === path && !(Date.parse(i.deleted) < since)).sort((a, b) => Date.parse(b.deleted) - Date.parse(a.deleted))[0]?.id);
      if (ids.includes(undefined)) return notify(t("undo.gone"), true), false;
      await post("trash/restore", { ids, conflict: "" });
      return true;
    });
    return true;
  }
  // Un élément renommé à l'arrivée ne retrouverait pas son nom.
  const moves = j.renamed ?? [];
  if (j.kind !== "move" || moves.length !== j.paths.length || moves.some((m) => m.from.split("/").at(-1) !== m.to.split("/").at(-1))) return false;
  remember(t("undo.moved", { n: moves.length }), async () => {
    for (const dir of new Set(moves.map((m) => parentPath(m.from)))) {
      const paths = moves.filter((m) => parentPath(m.from) === dir).map((m) => m.to);
      const back = await post<Job>("jobs", { kind: "move", src: j.dst, paths, dst: j.src, dir, conflict: "" });
      backwards.add(back.id);
    }
    void client.invalidateQueries({ queryKey: ["jobs"] });
    return false;
  });
  return true;
}

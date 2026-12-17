import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { errorCode, post, type Entry } from "./api";
import { client, refreshAll } from "./client";
import { errorText, pair, t } from "./i18n";
import { Button, Dialog, notify, openDialog } from "./ui";

/** Droits des fichiers du Deck : neuf cases, comme « chmod ». */
const who = ["rights.owner", "rights.group", "rights.others"] as const;
const what = ["rights.read", "rights.write", "rights.run"] as const;

/** Vrai, faux, ou indéfini quand les éléments choisis n'ont pas tous le même droit. */
type Grid = (boolean | undefined)[];

const gridOf = (entries: Entry[]): Grid =>
  Array.from({ length: 9 }, (_, i) => {
    const all = entries.map((e) => (e.mode ?? "").slice(-9)[i] !== "-");
    return all.every((on) => on === all[0]) ? all[0] : undefined;
  });

export const showRights = (entries: Entry[]) => openDialog((close) => <RightsDialog entries={entries} close={close} />);

function RightsDialog({ entries, close }: { entries: Entry[]; close: () => void }) {
  const [grid, setGrid] = useState<Grid>(() => gridOf(entries));
  const [deep, setDeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const folder = entries.some((e) => e.dir);
  const mask = (wanted: boolean) => grid.reduce((n, on, i) => (on === wanted ? n | (1 << (8 - i)) : n), 0);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const { failed } = await post<{ failed: number }>("mode", { paths: entries.map((e) => e.path), on: mask(true), off: mask(false), deep: deep && folder });
      if (failed) notify(t("rights.failed", { n: failed }), true);
      await client.invalidateQueries({ queryKey: ["files"] }); // rouvrir la fenêtre montre les nouveaux droits
      // Un transfert qui finit au même moment remplace cette lecture par la sienne : l'attendre aussi.
      await client.refetchQueries({ queryKey: ["files"], predicate: (q) => q.state.fetchStatus === "fetching" }, { cancelRefetch: false });
      close();
    } catch (e) {
      setError(errorText(errorCode(e)));
      setBusy(false);
      refreshAll();
    }
  };
  return (
    <Dialog title={t("rights.title")} subtitle={entries.length === 1 ? entries[0]!.name : t("pane.count", { n: entries.length })} icon={ShieldCheck} close={close}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-soft">
            <td />
            {what.map((w) => <th key={w} scope="col" className="pb-2 font-medium">{t(w)}</th>)}
          </tr>
        </thead>
        <tbody>
          {who.map((person, y) => (
            <tr key={person} className="border-t border-line">
              <th scope="row" className="py-2.5 text-left font-medium">{t(person)}</th>
              {what.map((right, x) => {
                const i = y * 3 + x;
                const on = grid[i];
                return (
                  <td key={right} className="text-center">
                    <input
                      type="checkbox"
                      aria-label={pair(t(person), t(right))}
                      checked={on ?? false}
                      ref={(box) => void (box && (box.indeterminate = on === undefined))}
                      onChange={() => setGrid(grid.map((v, k) => (k === i ? !v : v)))}
                      className="size-5 accent-fill"
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {!grid.includes(undefined) && <p className="mt-2 text-right font-mono text-xs text-soft">{mask(true).toString(8).padStart(3, "0")}</p>}
      {folder && (
        <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-2xl bg-raised/60 p-3.5 text-sm">
          <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-fill" />
          <span>
            {t("rights.deep")}
            <span className="mt-1 block text-xs text-soft">{t("rights.deepHelp")}</span>
          </span>
        </label>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={close}>{t("dialog.cancel")}</Button>
        <Button tone="accent" disabled={busy} onClick={() => void save()}>{t("rights.save")}</Button>
      </div>
    </Dialog>
  );
}

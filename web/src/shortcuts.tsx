import { Keyboard } from "lucide-react";
import { t } from "./i18n";
import { toggleSide } from "./settings";
import { Dialog, openDialog } from "./ui";
import { undo } from "./undo";

export const showShortcuts = () => openDialog((close) => <ShortcutsDialog close={close} />);

/** « ? » ouvre l'aide, Ctrl+Z annule la dernière action et Ctrl+B réduit le menu de gauche, sauf pendant la saisie d'un texte ou dans une fenêtre. */
export function listenKeys() {
  const press = (e: KeyboardEvent) => {
    const held = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase();
    const back = held === "z";
    const side = held === "b";
    if ((!back && !side && (e.key !== "?" || e.ctrlKey || e.metaKey)) || e.defaultPrevented || e.repeat) return;
    if ((e.target as Element).closest?.("input,textarea,select,[contenteditable],dialog,[role=menu]") || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    if (back) void undo();
    else if (side) toggleSide();
    else showShortcuts();
  };
  addEventListener("keydown", press);
  return () => removeEventListener("keydown", press);
}

function ShortcutsDialog({ close }: { close: () => void }) {
  const ctrl = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : t("key.ctrl");
  const groups: [string, [string[], string][]][] = [
    [t("keys.files"), [
      [["↑", "↓"], t("keys.move")],
      [[t("key.shift"), "↑↓"], t("keys.extend")],
      [[ctrl, t("keys.click")], t("keys.toggle")],
      [[t("key.enter")], t("keys.open")],
      [[t("key.space")], t("keys.look")],
      [[t("key.back")], t("keys.up")],
      [["F2"], t("menu.rename")],
      [[t("key.delete")], t("menu.trash")],
      [[t("key.shiftDelete")], t("menu.delete")],
      [[ctrl, "C"], t("menu.copy")],
      [[ctrl, "X"], t("menu.cut")],
      [[ctrl, "V"], t("menu.paste", { n: "" }).replace(/\s*\(.*\)$/, "")],
      [[ctrl, "A"], t("menu.selectAll")],
      [[ctrl, "F"], t("keys.filter")],
      [[ctrl, "L"], t("keys.path")],
      [[t("key.escape")], t("keys.unselect")],
    ]],
    [t("keys.preview"), [[["←", "→"], t("keys.steps")]]],
    [t("keys.anywhere"), [
      [[ctrl, "Z"], t("keys.undo")],
      [[ctrl, "B"], t("keys.side")],
      [["?"], t("keys.help")],
      [[t("key.escape")], t("keys.close")],
    ]],
  ];
  return (
    <Dialog title={t("keys.title")} icon={Keyboard} size="lg" close={close}>
      {groups.map(([title, list]) => (
        <section key={title} className="mb-5 last:mb-0">
          <h3 className="mb-1 text-sm font-semibold">{title}</h3>
          <dl className="text-sm">
            {list.map(([keys, text]) => (
              <div key={text} className="flex items-center justify-between gap-4 border-line py-1.5 not-first:border-t">
                <dt className="text-soft">{text}</dt>
                <dd className="flex shrink-0 gap-1">
                  {keys.map((k) => <kbd key={k} className="rounded-md border border-line bg-ink px-2 py-0.5 font-sans text-xs">{k}</kbd>)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Dialog>
  );
}

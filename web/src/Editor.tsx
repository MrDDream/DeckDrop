import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, HighlightStyle, indentOnInput, StreamLanguage, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import { css } from "@codemirror/legacy-modes/mode/css";
import { javascript, json } from "@codemirror/legacy-modes/mode/javascript";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { python } from "@codemirror/legacy-modes/mode/python";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { xml } from "@codemirror/legacy-modes/mode/xml";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Text } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { Download, LoaderCircle, Save, Search, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { readContent, sourceName, writeContent } from "./actions";
import { ApiError, errorCode } from "./api";
import { errorText, t } from "./i18n";
import { link } from "./link";
import { language } from "./settings";
import { decodeText, encodeText, type Decoded } from "./text";
import { Button, Confirm, IconButton, Message, notify, openDialog } from "./ui";

/**
 * Fichier ouvert. Cet objet vit hors du composant : si la session expire, l'écran de
 * connexion remplace la page, et les modifications doivent être là au retour.
 */
export type OpenFile = { src: string; path: string; name: string; version?: string; format?: Omit<Decoded, "text">; state?: EditorState; saved?: Text };

const modes: [RegExp, StreamParser<unknown>][] = [
  [/\.(json5?|jsonc)$/i, json],
  [/\.(jsx?|tsx?)$/i, javascript],
  [/\.ya?ml$/i, yaml],
  [/\.toml$/i, toml],
  [/\.(xml|html?|svg)$/i, xml],
  [/\.(sh|bash|zsh)$|^\.(bash|zsh|profile)/i, shell],
  [/\.lua$/i, lua],
  [/\.py$/i, python],
  [/\.css$/i, css],
  [/\.(ini|inf|cfg|cnf|conf|config|properties|prefs|env|desktop|service|reg|theme)$/i, properties],
];

const colors = HighlightStyle.define([
  { tag: [tags.comment, tags.meta], color: "var(--soft)", fontStyle: "italic" },
  { tag: [tags.keyword, tags.heading, tags.tagName], color: "var(--accent)", fontWeight: "600" },
  { tag: [tags.string, tags.quote], color: "var(--good)" },
  { tag: [tags.number, tags.bool, tags.atom], color: "var(--warn)" },
  { tag: [tags.propertyName, tags.attributeName, tags.definition(tags.variableName)], color: "var(--link)" },
]);

const look = EditorView.theme({
  "&": { height: "100%", fontSize: "14px", backgroundColor: "var(--panel)", color: "var(--fg)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "ui-monospace, 'Cascadia Code', Consolas, monospace", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "var(--panel)", color: "var(--soft)", border: "none", paddingLeft: "6px" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--accent) 8%, transparent)" },
  ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "color-mix(in srgb, var(--accent) 28%, transparent)" },
  ".cm-panels": { backgroundColor: "var(--raised)", color: "var(--fg)", border: "none" },
  ".cm-textfield": { backgroundColor: "var(--ink)", border: "1px solid var(--line)", borderRadius: "8px", padding: "4px 8px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "var(--panel)", border: "1px solid var(--line)", borderRadius: "99px", padding: "3px 12px" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--warn) 35%, transparent)" },
});

const french = {
  Find: "Rechercher", Replace: "Remplacer par", next: "suivant", previous: "précédent", all: "tout", "match case": "casse",
  "by word": "mot entier", regexp: "expression", replace: "remplacer", "replace all": "tout remplacer", close: "fermer",
  "replaced $ matches": "$ remplacements", "current match": "résultat actuel", "on line": "à la ligne",
};

export default function Editor({ file, close }: { file: OpenFile; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(undefined);
  const [problem, setProblem] = useState<string>();
  const [ready, setReady] = useState(!!file.state);
  const [dirty, setDirty] = useState(() => !!file.state && !file.saved!.eq(file.state.doc));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const { state, format } = file;
    if (!state || !format || saving) return;
    setSaving(true);
    try {
      const doc = state.doc;
      file.version = await writeContent(file, encodeText(state.sliceDoc(), format), file.version!);
      file.saved = doc;
      // La frappe a pu continuer pendant l'enregistrement.
      setDirty(!doc.eq(file.state!.doc));
      notify(t("edit.saved"));
    } catch (e) {
      const code = errorCode(e);
      if (code === "changed") askChanged();
      else notify(code === "bad_char" ? t("edit.badChar", { char: String((e as ApiError).body.char) }) : errorText(code), true);
    } finally {
      setSaving(false);
    }
  };
  const ongoing = useRef<Promise<void>>(undefined);
  /** Enregistre, sauf si c'est déjà en cours : on attend alors le même enregistrement. */
  const saveOnce = () => (ongoing.current ??= save().finally(() => (ongoing.current = undefined)));
  const latestSave = useRef(saveOnce);
  latestSave.current = saveOnce;

  const load = async () => {
    setProblem(undefined);
    try {
      const { data, version } = await readContent(file);
      const { text, ...format } = decodeText(data);
      const mode = modes.find(([pattern]) => pattern.test(file.name))?.[1];
      file.version = version;
      file.format = format;
      file.state = EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), indentOnInput(), bracketMatching(),
          highlightActiveLine(), highlightSelectionMatches(), search({ top: true }), EditorView.lineWrapping, look, syntaxHighlighting(colors),
          keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (void latestSave.current(), true) }, ...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ "aria-label": file.name, spellcheck: "false", autocapitalize: "off" }),
          // Conserve telles quelles les fins de ligne mélangées.
          text.includes("\r") ? EditorState.lineSeparator.of("\n") : [],
          language() === "fr" ? EditorState.phrases.of(french) : [],
          mode ? StreamLanguage.define(mode) : [],
          EditorView.updateListener.of((u) => {
            file.state = u.state;
            if (u.docChanged) setDirty(!file.saved!.eq(u.state.doc));
          }),
        ],
      });
      file.saved = file.state.doc;
      setDirty(false);
      setReady(true);
      view.current?.setState(file.state);
    } catch (e) {
      setProblem(errorCode(e));
    }
  };

  const askChanged = () =>
    openDialog((done) => (
      <Confirm
        title={t("edit.changedTitle")}
        text={t("edit.changedText")}
        action={t("edit.reload")}
        close={done}
        run={() => void load()}
        other={{
          label: t("edit.overwrite"),
          run: () =>
            void readContent(file).then(
              ({ version }) => {
                file.version = version;
                void latestSave.current();
              },
              (e) => notify(errorText(errorCode(e)), true),
            ),
        }}
      />
    ));

  useEffect(() => {
    const d = dialog.current!;
    if (!d.open) d.showModal();
    if (!file.state) void load();
    return () => d.close();
  }, []);
  useEffect(() => {
    if (!ready || !host.current) return;
    view.current = new EditorView({ state: file.state!, parent: host.current });
    view.current.focus();
    return () => {
      view.current?.destroy();
      view.current = undefined;
    };
  }, [ready]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Compare le texte lui-même : l'affichage peut être en retard sur la dernière frappe.
  const unsaved = () => !!file.state && !file.saved!.eq(file.state.doc);
  const leave = async () => {
    // Enregistrement demandé à l'instant : rien à abandonner. Un Deck muet ne bloque pas la sortie.
    if (ongoing.current) await Promise.race([ongoing.current, new Promise((done) => setTimeout(done, 3000))]);
    if (!unsaved()) return close();
    openDialog((done) => <Confirm title={t("edit.leaveTitle")} text={t("edit.leaveText", { name: file.name })} action={t("edit.discard")} close={done} run={close} />);
  };
  return (
    <dialog
      ref={dialog}
      aria-label={file.name}
      onCancel={(e) => {
        e.preventDefault();
        if (e.target === e.currentTarget) void leave();
      }}
      onKeyDown={(e) => {
        // L'éditeur a déjà traité le raccourci quand le curseur est dans le texte.
        if ((e.ctrlKey || e.metaKey) && e.key === "s" && !e.defaultPrevented) {
          e.preventDefault();
          void save();
        }
        // La recherche ouverte se ferme d'abord, sans toucher au fichier.
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          void leave();
        }
        e.stopPropagation();
      }}
      onClose={() => {
        // Chrome peut fermer sans demander (geste Retour) : la saisie ne doit pas disparaître.
        if (!dialog.current || dialog.current.open) return;
        if (unsaved()) dialog.current.showModal();
        void leave();
      }}
      className="h-dvh max-h-none w-screen max-w-none overflow-hidden border-line bg-panel p-0 shadow-2xl sm:h-[calc(100dvh-48px)] sm:w-[min(1100px,calc(100vw-48px))] sm:rounded-card sm:border"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-2 border-b border-line px-4 pb-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))]">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <span className="truncate">{file.name}</span>
              {dirty && <span className="shrink-0 rounded-full bg-warn/15 px-2 py-0.5 text-xs font-medium text-warn">{t("edit.unsaved")}</span>}
            </h2>
            <p className="truncate text-xs text-soft">{`${sourceName(file.src)} · ${file.path}`}</p>
          </div>
          {ready && (
            <>
              <IconButton label={t("edit.search")} icon={Search} onClick={() => view.current && openSearchPanel(view.current)} />
              {/* Garder le curseur dans le texte, pour continuer à écrire après l'enregistrement. */}
              <Button tone="accent" aria-label={t("edit.save")} disabled={!dirty || saving} onMouseDown={(e) => e.preventDefault()} onClick={() => void saveOnce()} className="flex items-center gap-2">
                {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
                <span className="max-sm:hidden">{t("edit.save")}</span>
              </Button>
            </>
          )}
          <IconButton label={t("nav.close")} icon={X} onClick={() => void leave()} />
        </header>
        {problem ? (
          <Message icon={TriangleAlert} title={errorText(problem)}>
            {file.src !== "local" && (
              <a href={link(`download?${new URLSearchParams({ src: file.src, path: file.path })}`)} download className="mt-4 flex items-center gap-2 rounded-full bg-raised px-4 py-2 text-sm font-semibold">
                <Download className="size-4" /> {t("menu.download")}
              </a>
            )}
          </Message>
        ) : ready ? (
          <div ref={host} className="min-h-0 flex-1" />
        ) : (
          <LoaderCircle className="m-auto size-8 animate-spin text-accent" />
        )}
        {ready && file.format && (
          <p className="border-t border-line px-4 py-1.5 text-xs text-soft">
            {file.format.encoding.toUpperCase()}
            {file.format.bom && " (BOM)"} · {file.format.crlf ? "CRLF (Windows)" : "LF"}
          </p>
        )}
      </div>
    </dialog>
  );
}

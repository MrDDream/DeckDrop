import { LockKeyhole, SendHorizontal, SquareTerminal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, errorCode, post, type Entry, type Session } from "./api";
import { client, refreshAll } from "./client";
import { errorText, t } from "./i18n";
import { Button, Confirm, Dialog, input, notifyError, openDialog } from "./ui";

/** Exécution d'un script sur le Deck, avec sa sortie et ses questions. */
type State = { id: string; path: string; text: string; next: number; lost: boolean; alive: boolean; secret: boolean; stopped: boolean; code: number };

const MAX = 1 << 20; // sortie gardée dans la page, comme sur le Deck
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Sortie d'un terminal réduite à du texte : sans couleurs, barres de progression à jour. */
export function plain(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b./g, "")
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map((line) => {
      let text = line.includes("\r") ? line.split("\r").reduce((old, next) => next + old.slice(next.length)) : line;
      while (/[^\b]\x08/.test(text)) text = text.replace(/[^\b]\x08/g, "");
      return text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
    })
    .join("\n");
}

/** Rouvre les scripts laissés en cours, après un rechargement de la page. */
export async function resumeScripts() {
  const list = await api<State[]>("scripts").catch(() => []);
  for (const s of list) show(s.id, s.path);
}

const shown = new Set<string>();
function show(id: string, path: string) {
  if (shown.has(id)) return;
  shown.add(id);
  openDialog((close) => <ScriptDialog id={id} path={path} close={close} />);
}

export async function runScript(entry: Entry, read: () => void) {
  // L'option a pu changer sur le Deck depuis l'ouverture de la page.
  await client.refetchQueries({ queryKey: ["session"] });
  if (!client.getQueryData<Session>(["session"])?.scripts) {
    return openDialog((close) => (
      <Dialog title={t("script.off")} icon={LockKeyhole} close={close}>
        <p className="text-sm text-soft">{t("script.offText")}</p>
        <div className="mt-6 flex justify-end"><Button tone="accent" onClick={close}>{t("nav.close")}</Button></div>
      </Dialog>
    ));
  }
  const running = (await api<State[]>("scripts").catch(() => [])).find((s) => s.path === entry.path);
  if (running) return show(running.id, running.path);
  const start = () => void post<{ id: string }>("scripts", { path: entry.path }).then(({ id }) => show(id, entry.path), notifyError);
  openDialog((close) => (
    <Confirm title={t("script.title", { name: entry.name })} text={t("script.text")} action={t("script.run")} other={{ label: t("script.read"), run: read }} run={start} close={close} />
  ));
}

function ScriptDialog({ id, path, close }: { id: string; path: string; close: () => void }) {
  const [raw, setRaw] = useState("");
  const [lost, setLost] = useState(false);
  const [state, setState] = useState<State>();
  const [gone, setGone] = useState(""); // le Deck ne connaît plus ce script
  const [away, setAway] = useState(false);
  const [typed, setTyped] = useState("");
  const output = useRef<HTMLPreElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const follow = useRef(true); // la vue suit la fin, sauf si on est remonté
  const alive = !gone && (state?.alive ?? true);
  const secret = alive && !!state?.secret;

  useEffect(() => {
    shown.add(id);
    const abort = new AbortController();
    void (async () => {
      let [after, known] = [0, false];
      setRaw("");
      while (!abort.signal.aborted) {
        try {
          const s = await api<State>(`scripts/${id}?${new URLSearchParams({ after: String(after), secret: known ? "1" : "0" })}`, { signal: abort.signal });
          if (abort.signal.aborted) return;
          [after, known] = [s.next, s.secret];
          setAway(false);
          setState(s);
          if (s.lost) setLost(true);
          if (s.text) setRaw((old) => (s.lost ? s.text : old + s.text).slice(-MAX));
          if (!s.alive) return refreshAll(); // le script a pu changer des fichiers
          await new Promise((done) => setTimeout(done, 100)); // une longue sortie arrive par paquets
        } catch (e) {
          if (abort.signal.aborted) return;
          if (e instanceof ApiError && e.status !== 0) return setGone(errorText(errorCode(e)));
          setAway(true);
          await new Promise((done) => setTimeout(done, 2000));
        }
      }
    })();
    return () => {
      abort.abort();
      shown.delete(id);
    };
  }, [id]);

  useEffect(() => {
    if (follow.current && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [raw, secret, alive]);
  // Rien de ce qui était écrit avant ne doit partir comme mot de passe, ni l'inverse.
  useEffect(() => {
    setTyped("");
    if (secret) field.current?.focus();
  }, [secret]);

  const send = async () => {
    const text = typed;
    setTyped("");
    follow.current = true;
    await post(`scripts/${id}/input`, { text, secret }).catch(notifyError);
  };
  const stop = () => void post(`scripts/${id}/stop`).catch(notifyError);
  const leave = () => {
    if (!alive) return close();
    openDialog((shut) => (
      <Confirm
        title={t("script.leave")}
        text={t("script.leaveText")}
        action={t("script.stop")}
        other={{ label: t("script.keep"), run: close }}
        run={() => (stop(), close())}
        close={shut}
      />
    ));
  };
  const status = gone || (away ? t("script.away") : alive ? t(secret ? "script.asks" : "script.running") : state!.stopped ? t("script.stopped") : state!.code === 0 ? t("script.done") : t("script.code", { n: state!.code }));
  return (
    <Dialog title={nameOf(path)} subtitle={path.slice(0, path.lastIndexOf("/"))} icon={SquareTerminal} size="xl" tall close={leave}>
      <pre
        ref={output}
        tabIndex={0}
        aria-label={t("script.output")}
        onScroll={(e) => void (follow.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 40)}
        className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-words rounded-xl bg-ink p-4 text-xs leading-relaxed"
      >
        {lost && <span className="text-soft">{t("script.lost")}{"\n"}</span>}
        {plain(raw)}
      </pre>
      {alive && (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!secret || typed) void send();
          }}
        >
          {secret && (
            <div className="mb-3 rounded-2xl bg-raised/60 p-3.5 text-sm">
              <p className="font-medium">{t("script.secret")}</p>
              <p className="mt-1 text-xs text-soft">{t("script.secretHelp")}</p>
              {location.protocol === "http:" && (
                <p className="mt-2 text-xs text-danger">
                  {t("script.clear")} <a className="underline" href={`https://${location.host}/`} target="_blank" rel="noreferrer">https://{location.host}</a>
                </p>
              )}
            </div>
          )}
          <div className="flex gap-2">
            <input
              key={String(secret)}
              ref={field}
              type={secret ? "password" : "text"}
              aria-label={t(secret ? "script.secretField" : "script.field")}
              placeholder={t(secret ? "script.secretField" : "script.field")}
              value={typed}
              autoFocus={secret}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
              className={input}
            />
            <Button type="submit" tone={secret ? "accent" : "plain"} aria-label={t("script.send")} disabled={secret && !typed}>
              <SendHorizontal className="size-4" />
            </Button>
          </div>
        </form>
      )}
      <div className="mt-3 flex items-center gap-3">
        <p role="status" className={`min-w-0 flex-1 truncate text-sm ${gone || (!alive && state!.code !== 0 && !state!.stopped) ? "text-danger" : "text-soft"}`}>{status}</p>
        {alive ? <Button tone="danger" onClick={stop}>{t("script.stop")}</Button> : <Button tone="accent" onClick={close}>{t("nav.close")}</Button>}
      </div>
    </Dialog>
  );
}

import { addEventListener, callable, definePlugin, removeEventListener, toaster } from "@decky/api";
import { ConfirmModal, DialogButton, Focusable, ModalRoot, NavEntryPositionPreferences, PanelSection, showModal, TextField, Toggle } from "@decky/ui";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState, type ReactNode } from "react";
import { FaArchive, FaBoxOpen, FaCheck, FaCog, FaCopy, FaDatabase, FaDownload, FaFileExport, FaLanguage, FaLock, FaLockOpen, FaMoon, FaNetworkWired, FaPause, FaPlay, FaPowerOff, FaQrcode, FaTerminal, FaTimes, FaTrash } from "react-icons/fa";
import { Glyph, Logo } from "./logo";
import { answerSteam, type Question } from "./steam";
import { createStore } from "./store";
import { amount, answer, changeLang, lang, texts, useTexts, type Lang } from "./texts";

type Status = {
  version: string;
  enabled: boolean;
  running: boolean;
  error: string;
  port: number;
  urls: string[];
  local_name: string;
  auth: boolean;
  code: string;
  sessions: number;
  awake: "idle" | "active" | "denied";
  awake_detail: string;
  in_browser: boolean;
  autostart: boolean;
  scripts: boolean;
  update: { version: string; url: string; hash: string } | null;
};

type Transfer = {
  id: string;
  kind: "copy" | "move" | "sync" | "extract" | "compress" | "trash" | "delete";
  name: string;
  count: number;
  state: "queued" | "running";
  paused: boolean;
  waiting: boolean;
  pausable: boolean;
  files: number;
  files_done: number;
  bytes: number;
  bytes_done: number;
};

const call = callable<[method: string, params?: object], any>("call");

const failed = (e: unknown) => toaster.toast({ title: texts().failed, body: answer(e instanceof Error ? e.message : String(e)) });

/** Decky télécharge, vérifie l'empreinte et remplace le plugin, après sa propre confirmation. */
async function install({ url, version, hash }: NonNullable<Status["update"]>) {
  const decky = (window as { DeckyBackend?: { call: (route: string, ...args: unknown[]) => Promise<unknown> } }).DeckyBackend;
  const UPDATE = 2;
  if (!decky) throw new Error(texts().updateOld);
  await decky.call("utilities/install_plugin", url, "DeckDrop", version, hash, UPDATE);
}

const shared = createStore<Status | undefined>(undefined);

/** État du serveur, commun au panneau et à la fenêtre des paramètres. */
function useServer() {
  const status = shared.use();
  const [busy, setBusy] = useState(false);
  const run = async (method: string, params?: object): Promise<Status | undefined> => {
    setBusy(true);
    try {
      const next: Status = await call(method, params);
      shared.set(next);
      return next;
    } catch (e) {
      failed(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const refresh = () => call("status").then(shared.set, () => {});
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, []);
  return { status, busy, run };
}

function Title() {
  const text = useTexts();
  return (
    <Focusable style={{ display: "flex", flex: 1, minWidth: 0, alignItems: "center", justifyContent: "space-between" }}>
      <div>DeckDrop</div>
      <style>{gear}</style>
      <DialogButton className="deckdrop-gear" aria-label={text.settings} onClick={() => showModal(<SettingsModal />)}>
        <FaCog />
      </DialogButton>
    </Focusable>
  );
}

function SettingsModal({ closeModal }: { closeModal?: () => void }) {
  const text = useTexts();
  const chosen = lang.use();
  const { status, busy, run } = useServer();
  const [port, setPort] = useState<string>();
  const [awake, setAwake] = useState<string>();

  const testAwake = async () => {
    const next = await run("test_awake");
    if (next) setAwake(next.awake === "denied" ? `${text.awakeNo}${text.colon}${next.awake_detail}` : text.awakeOk);
  };
  const moveStorage = (browser: boolean) =>
    showModal(
      <ConfirmModal
        strTitle={browser ? text.toBrowser : text.toDeck}
        strDescription={<><Rounded />{browser ? text.toBrowserText : text.toDeckText}</>}
        strOKButtonText={text.change}
        strCancelButtonText={text.cancel}
        onOK={() => void run("set_storage", { in_browser: browser })}
      />,
    );
  const allowScripts = (scripts: boolean) => {
    if (!scripts) return void run("set_scripts", { scripts });
    showModal(
      <ConfirmModal
        strTitle={text.scriptsTitle}
        strDescription={<><Rounded />{text.scriptsText}</>}
        strOKButtonText={text.allow}
        strCancelButtonText={text.cancel}
        bDestructiveWarning
        onOK={() => void run("set_scripts", { scripts })}
      />,
    );
  };
  const languages: [Lang, string][] = [["auto", text.auto], ["fr", "Français"], ["en", "English"]];
  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <Rounded />
      <style>{style}</style>
      <div style={heading}>{text.settings}</div>
      {/* Deux colonnes : l'écran du Deck est large mais peu haut. */}
      <Focusable className="deckdrop settings" flow-children="horizontal">
        <Focusable className="column" flow-children="vertical" navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_Y}>
          <div className="card">
            <Heading icon={<FaLanguage />} label={text.lang} help={text.langHelp} />
            <Focusable className="pills" flow-children="horizontal">
              {languages.map(([id, label]) => (
                <Pill key={id} chosen={chosen === id} onClick={() => changeLang(id)}>{label}</Pill>
              ))}
            </Focusable>
          </div>
          {status && (
            <>
              <div className="card">
                <Heading icon={<FaNetworkWired />} label={text.port} help={text.portHelp} />
                <Focusable className="pills" flow-children="horizontal">
                  <TextField value={port ?? String(status.port)} mustBeNumeric aria-label={text.port} onChange={(e) => setPort(e.target.value)} />
                  <Pill
                    disabled={busy || port === undefined || port === String(status.port)}
                    onClick={() => void run("set_port", { port: Number(port) || 0 }).then((done) => done && setPort(undefined))}
                  >
                    {text.apply}
                  </Pill>
                </Focusable>
              </div>
              <div className="card">
                <div className="line">
                  <div className="badge"><FaMoon /></div>
                  <div className="grow">
                    <div className="label">{text.awake}</div>
                    <div className="soft" role="status">{awake ?? text.awakeHelp}</div>
                  </div>
                  <div className="small"><Pill disabled={busy} onClick={testAwake}>{text.test}</Pill></div>
                </div>
              </div>
            </>
          )}
        </Focusable>
        {status && (
          <Focusable className="column" flow-children="vertical" navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_Y}>
            <div className="card">
              <div className="line">
                <div className="badge"><FaPowerOff /></div>
                <div className="grow">
                  <div className="label">{text.autostart}</div>
                  <div className="soft">{status.autostart ? text.autostartOn : text.autostartOff}</div>
                </div>
                <Toggle value={status.autostart} disabled={busy} onChange={(autostart) => void run("set_autostart", { autostart })} />
              </div>
            </div>
            <div className="card">
              <div className="line">
                <div className="badge"><FaTerminal /></div>
                <div className="grow">
                  <div className="label">{text.scripts}</div>
                  <div className="soft">{!status.auth ? text.scriptsLocked : status.scripts ? text.scriptsOn : text.scriptsOff}</div>
                </div>
                <Toggle value={status.scripts && status.auth} disabled={busy || !status.auth} onChange={allowScripts} />
              </div>
            </div>
            <div className="card">
              <Heading icon={<FaDatabase />} label={text.storage} help={text.storageWhat} />
              <Focusable className="pills" flow-children="horizontal">
                {[false, true].map((browser) => (
                  <Pill key={String(browser)} chosen={status.in_browser === browser} disabled={busy} onClick={() => status.in_browser !== browser && moveStorage(browser)}>
                    {browser ? text.inBrowser : text.onDeck}
                  </Pill>
                ))}
              </Focusable>
              <div className="soft">{status.in_browser ? text.inBrowserHelp : text.onDeckHelp}</div>
            </div>
          </Focusable>
        )}
      </Focusable>
    </ModalRoot>
  );
}

// Le titre du menu de Steam (staticClasses.Title) porte une bande floue, visible hors de ce menu.
const heading = { color: "#fff", fontSize: 22, fontWeight: 700, lineHeight: 1.3 };

const Heading = ({ icon, label, help }: { icon: ReactNode; label: string; help: string }) => (
  <div className="line">
    <div className="badge">{icon}</div>
    <div className="grow">
      <div className="label">{label}</div>
      <div className="soft">{help}</div>
    </div>
  </div>
);

function Content() {
  const text = useTexts();
  const { status, busy, run } = useServer();

  const openQr = async () => {
    try {
      const { url } = await call("link");
      showModal(<QrModal url={url} once={!!status?.auth} />);
    } catch (e) {
      failed(e);
    }
  };

  const togglePassword = (on: boolean) => {
    if (on) return void run("generate_code");
    showModal(
      <ConfirmModal
        strTitle={text.disableTitle}
        strDescription={<><Rounded />{text.disableText}</>}
        strOKButtonText={text.disable}
        strCancelButtonText={text.cancel}
        bDestructiveWarning
        onOK={() => void run("disable_auth")}
      />,
    );
  };

  if (!status) return <PanelSection spinner />;
  const { running, auth } = status;
  const edit = (props: Omit<InputModalProps, "closeModal">) => showModal(<InputModal {...props} />);
  return (
    <PanelSection>
      <style>{style}</style>
      <div className="deckdrop">
        {status.update && (
          <div className="card update">
            <div className="line">
              <div className="badge"><FaDownload /></div>
              <div className="grow">
                <div className="label">{text.update}</div>
                <div className="soft">{status.version} → {status.update.version}</div>
              </div>
            </div>
            <Pill main onClick={() => void install(status.update!).catch(failed)}>{text.updateNow}</Pill>
          </div>
        )}
        <div className={`card hero ${running ? "on" : ""}`}>
          <div className="line">
            <Logo size={46} />
            <div className="grow">
              <div className="name">DeckDrop</div>
              <div className="state">
                <i />
                <span>{answer(status.error) || (running ? text.running : text.stopped)}</span>
              </div>
            </div>
            <Toggle value={status.enabled} disabled={busy} onChange={(enabled) => void run("set_enabled", { enabled })} />
          </div>
          {running && (
            <>
              <div className="address">
                {status.urls.length ? status.urls.map((u) => <div key={u}>{u}</div>) : text.noNetwork}
                {status.urls.length > 0 && <div className="also">{text.or} {status.local_name}</div>}
              </div>
              <Pill main disabled={!status.urls.length} onClick={openQr}>
                <FaQrcode /> {text.openQr}
              </Pill>
            </>
          )}
        </div>

        <Transfers />

        <div className="card">
          <div className="line">
            <div className="badge">{auth ? <FaLock /> : <FaLockOpen />}</div>
            <div className="grow">
              <div className="label">{text.password}</div>
              <div className={auth ? "soft" : "warn"}>{auth ? text.passwordOn : text.passwordOff}</div>
            </div>
            <Toggle value={auth} disabled={busy} onChange={togglePassword} />
          </div>
          {auth && (
            <>
              <div className={status.code ? "code" : "soft center"}>{status.code || text.codeUnknown}</div>
              <Focusable className="pills" flow-children="horizontal">
                <Pill disabled={busy} onClick={() => void run("generate_code")}>{text.newCode}</Pill>
                <Pill disabled={busy} onClick={() => edit({ title: text.choose, help: text.chooseHelp, password: true, onSave: (password) => run("set_password", { password }) })}>
                  {text.chooseShort}
                </Pill>
              </Focusable>
              {status.sessions > 0 && (
                <Pill disabled={busy} onClick={() => void run("logout_all")}>
                  {text.logoutAll} ({status.sessions})
                </Pill>
              )}
            </>
          )}
        </div>

        <div className="foot">
          {text.http}
          <br />
          DeckDrop {status.version}
        </div>
      </div>
    </PanelSection>
  );
}

const kinds = { copy: FaCopy, move: FaFileExport, sync: FaCopy, extract: FaBoxOpen, compress: FaArchive, trash: FaTrash, delete: FaTrash };

/** Transferts lancés depuis la page web, pour les suivre quand elle est fermée. */
function Transfers() {
  const text = useTexts();
  const [list, setList] = useState<Transfer[]>([]);
  const [busy, setBusy] = useState(false);
  const active = list.length > 0;
  useEffect(() => {
    const refresh = () => call("transfers").then(setList, () => {});
    refresh();
    const timer = setInterval(refresh, active ? 1000 : 4000);
    return () => clearInterval(timer);
  }, [active]);
  const act = async (id: string, action: "pause" | "resume" | "cancel") => {
    setBusy(true);
    await call("transfer", { id, action }).then(setList, failed);
    setBusy(false);
  };
  return list.map((x) => {
    const Icon = kinds[x.kind];
    const part = x.bytes ? x.bytes_done / x.bytes : x.files ? x.files_done / x.files : 0;
    const percent = Math.min(100, Math.floor(part * 100));
    const state = x.paused ? text.paused : x.waiting ? text.waiting : x.state === "queued" ? text.queued : x.bytes ? `${percent} % · ${amount(x.bytes_done)} / ${amount(x.bytes)}` : text.preparing;
    const name = x.count > 1 && x.kind !== "compress" ? `${x.name} + ${x.count - 1}` : x.name;
    return (
      <div className="card" key={x.id}>
        <div className="line">
          <div className="badge"><Icon /></div>
          <div className="grow">
            <div className="label">{text.kinds[x.kind]}</div>
            <div className="soft name-line">{name}</div>
          </div>
        </div>
        <div className="bar" role="progressbar" aria-label={name} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
        <div className="soft">{state}</div>
        <Focusable className="pills" flow-children="horizontal">
          {x.pausable && (
            <Pill disabled={busy} onClick={() => void act(x.id, x.paused ? "resume" : "pause")}>
              {x.paused ? <FaPlay /> : <FaPause />} {x.paused ? text.resume : text.pause}
            </Pill>
          )}
          <Pill disabled={busy} onClick={() => void act(x.id, "cancel")}>
            <FaTimes /> {text.cancel}
          </Pill>
        </Focusable>
      </div>
    );
  });
}

const Pill = ({ main, chosen, ...props }: { main?: boolean; chosen?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) => (
  <DialogButton className={`pill ${main ? "main" : ""} ${chosen ? "chosen" : ""}`} aria-pressed={chosen} {...props}>
    {chosen && <FaCheck />}
    {props.children}
  </DialogButton>
);

// Steam dessine ses fenêtres à angles droits : mêmes formes que le panneau. Le style est
// dans la fenêtre, donc les autres fenêtres de Steam ne changent pas.
const rounded = `
.DialogContent:has(.deckdrop-window) { border-radius: 26px; overflow: hidden; background: #1b1c1f; }
.deckdrop-window { display: none; }
@media (min-width: 640px) {
  .DialogContent:has(.deckdrop-qr) { width: auto; min-width: 540px; max-width: 92vw; }
  .deckdrop-qr { white-space: nowrap; }
}
.DialogContent:has(.deckdrop-window) .DialogButton { border-radius: 99px !important; }
.DialogContent:has(.deckdrop-window) input, .DialogContent:has(.deckdrop-window) .DialogInput { border-radius: 99px !important; }
`;
const Rounded = () => <style className="deckdrop-window">{rounded}</style>;

// Steam fixe la taille et la forme de ses boutons par des règles plus précises que les
// nôtres : sans « !important », ils s'étirent et sortent du panneau.
const gear = `
.deckdrop-gear { display: flex !important; align-items: center; justify-content: center; flex: none !important; width: 34px !important; min-width: 0 !important; height: 34px !important; margin: 0 0 0 auto !important; padding: 0 !important; border-radius: 50% !important; font-size: 17px !important; line-height: 1 !important; }
.deckdrop-gear:not(.gpfocus):not(:hover) { background: transparent !important; color: #a3a7ae !important; }
`;

// « gpfocus » est la classe que Steam ajoute à l'élément visé par la manette.
const style = `
.deckdrop { display: flex; flex-direction: column; gap: 12px; margin: 4px 0 8px; }
.deckdrop.settings { max-height: calc(100vh - 200px); margin: 14px -16px 0 0; padding-right: 5px; border-radius: 22px 0 0 22px; overflow-y: auto; scrollbar-gutter: stable; scrollbar-width: thin; scrollbar-color: #55585f transparent; }
.deckdrop.settings > * { flex: none; }
.deckdrop .column { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
@media (min-width: 760px) {
  .DialogContent:has(.settings) { width: 880px !important; min-width: 0 !important; max-width: 94vw !important; }
  .deckdrop.settings { flex-direction: row; }
  .deckdrop.settings > .column { flex: 1 1 0; }
  .deckdrop .column > .card { flex: 1 0 auto; justify-content: center; }
}
@media (max-height: 620px) {
  .deckdrop.settings, .deckdrop .column { gap: 8px; }
  .deckdrop.settings { margin-top: 10px; }
  .deckdrop.settings .card { gap: 7px; padding: 8px 12px; }
  .deckdrop.settings .pill { min-height: 34px; padding: 6px 10px !important; }
}
.deckdrop .card { display: flex; flex-direction: column; gap: 12px; padding: 14px; border-radius: 22px; background: rgba(255,255,255,.06); }
.deckdrop .hero.on { background: rgba(255,255,255,.1); }
.deckdrop .update { background: rgba(255,255,255,.1); }
.deckdrop .line { display: flex; align-items: center; gap: 12px; }
.deckdrop .small { flex: none; width: 92px; }
.deckdrop .grow { flex: 1; min-width: 0; }
.deckdrop .name { font-size: 18px; font-weight: 700; color: #fff; line-height: 1.2; }
.deckdrop .label { font-size: 14px; font-weight: 600; color: #fff; }
.deckdrop .state, .deckdrop .soft, .deckdrop .warn { font-size: 12px; line-height: 1.35; color: #c3ccd8; overflow-wrap: anywhere; }
.deckdrop .warn { color: #fbbf24; }
.deckdrop .state { display: flex; gap: 7px; }
.deckdrop .state i { flex: none; width: 8px; height: 8px; margin-top: 4px; border-radius: 50%; background: #8b929a; }
.deckdrop .on .state i { background: #4ade80; box-shadow: 0 0 8px #4ade80; }
.deckdrop .address { padding: 10px 8px; border-radius: 14px; background: rgba(0,0,0,.28); color: #fff; font-size: 15px; font-weight: 600; text-align: center; overflow-wrap: anywhere; }
.deckdrop .also { margin-top: 3px; font-size: 12px; font-weight: 400; color: #a9b0ba; }
.deckdrop .badge { display: flex; flex: none; align-items: center; justify-content: center; width: 38px; height: 38px; border-radius: 50%; background: rgba(255,255,255,.1); color: #e3e6ea; }
.deckdrop .code { color: #fff; font-size: 25px; font-weight: 700; letter-spacing: .14em; text-align: center; }
.deckdrop .name-line { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.deckdrop .bar { height: 6px; border-radius: 99px; background: rgba(0,0,0,.35); overflow: hidden; }
.deckdrop .bar i { display: block; height: 100%; border-radius: 99px; background: #e3e6ea; transition: width .4s linear; }
.deckdrop .center { text-align: center; }
.deckdrop .pills { display: flex; gap: 8px; }
.deckdrop .pills > * { flex: 1 1 0 !important; min-width: 0; }
.deckdrop .pill { display: flex !important; align-items: center; justify-content: center; gap: 8px; width: 100% !important; min-width: 0 !important; height: auto !important; min-height: 38px; margin: 0 !important; padding: 8px 10px !important; border-radius: 99px !important; font-size: 13px !important; line-height: 1.2 !important; letter-spacing: 0 !important; text-align: center; }
.deckdrop .pill svg { flex: none; }
.deckdrop .pill.chosen:not(.gpfocus):not(:hover) { background: #e3e6ea; color: #141517; font-weight: 700; }
.deckdrop .pill.main:not(.gpfocus):not(:hover) { background: #fff; color: #141517; font-weight: 700; }
.deckdrop .foot { font-size: 11px; line-height: 1.5; text-align: center; color: #8b929a; }
`;

function QrModal({ url, once, closeModal }: { url: string; once: boolean; closeModal?: () => void }) {
  const text = useTexts();
  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <Rounded />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 12 }}>
        <div style={heading}>{text.qrTitle}</div>
        <div style={{ background: "#fff", borderRadius: 24, padding: 10, lineHeight: 0 }}>
          <QRCodeSVG value={url} size={260} marginSize={3} level="M" />
        </div>
        <div className="deckdrop-qr">
          {text.qrHelp}
          {once && (
            <>
              <br />
              {text.qrOnce}
            </>
          )}
        </div>
      </div>
    </ModalRoot>
  );
}

type InputModalProps = {
  title: string;
  help: string;
  initial?: string;
  password?: boolean;
  onSave: (value: string) => Promise<unknown>;
  closeModal?: () => void;
};

function InputModal({ title, help, initial = "", password, onSave, closeModal }: InputModalProps) {
  const text = useTexts();
  const [value, setValue] = useState(initial);
  return (
    <ConfirmModal
      strTitle={title}
      strOKButtonText={text.save}
      strCancelButtonText={text.cancel}
      closeModal={closeModal}
      onOK={() => void onSave(value)}
    >
      <Rounded />
      <TextField label={title} description={help} value={value} bIsPassword={password} focusOnMount onChange={(e) => setValue(e.target.value)} />
    </ConfirmModal>
  );
}

export default definePlugin(() => {
  // Regroupe les notifications quand plusieurs fichiers arrivent à la suite.
  let names: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listener = addEventListener<[{ path: string }]>("uploaded", ({ path }) => {
    names.push(path.split("/").pop() ?? path);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const [first = "", ...others] = names;
      toaster.toast(
        others.length ? { title: "DeckDrop", body: `${others.length + 1} ${texts().receivedMany}` } : { title: texts().received, body: first },
      );
      names = [];
    }, 2000);
  });
  // Copies lancées depuis l'interface web : utile quand la page est fermée.
  const jobs = addEventListener<[{ kind: string; state: string; files: number; errors: number }]>("job", ({ kind, state, files, errors }) => {
    if (!["copy", "move", "sync", "extract", "compress"].includes(kind) || state === "cancelled") return;
    toaster.toast({ title: errors ? texts().jobErrors : texts().jobDone, body: `${files} ${texts().files}` });
  });
  // La page web passe par le client Steam pour ajouter ou régler un jeu.
  const steam = addEventListener<[Question]>("steam", (question) => void answerSteam(question));
  return {
    name: "DeckDrop",
    titleView: <Title />,
    content: <Content />,
    icon: <Glyph />,
    onDismount() {
      clearTimeout(timer);
      removeEventListener("uploaded", listener);
      removeEventListener("job", jobs);
      removeEventListener("steam", steam);
    },
  };
});

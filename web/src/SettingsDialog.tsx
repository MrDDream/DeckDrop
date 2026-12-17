import { Bug, Database, Download, Eye, Gauge, Keyboard, Languages, LayoutPanelLeft, MonitorSmartphone, Palette, Scaling, Settings, type LucideIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { api, errorCode, type Session, type Speed, type SystemInfo } from "./api";
import { client } from "./client";
import { showDevices } from "./devices";
import { errorText, reportText, t } from "./i18n";
import { resetPanes } from "./panes";
import { changeSettings, changeSize, toggleSide, useSettings, useSide, useSize } from "./settings";
import { showShortcuts } from "./shortcuts";
import { Badge, Button, Dialog, input, notifyError, openDialog } from "./ui";

export function Choice<T extends string>({ label, icon, value, options, onChange }: { label: string; icon?: LucideIcon; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className={`flex items-center gap-3 text-sm font-medium ${icon ? "mb-3" : "mb-2"}`}>
        {icon && <Badge icon={icon} />} {label}
      </legend>
      <div className={`grid gap-1 bg-ink p-1 ${options.length > 3 ? "grid-cols-3 rounded-[22px] sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none sm:rounded-full" : "auto-cols-fr grid-flow-col rounded-full"}`}>
        {options.map(([id, text]) => (
          <button
            key={id}
            type="button"
            aria-pressed={value === id}
            onClick={() => onChange(id)}
            className={`truncate rounded-full px-0.5 py-2 text-[13px] sm:text-sm transition ${value === id ? "bg-fill font-semibold text-white" : "text-soft hover:text-fg"}`}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export const Switch = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) => (
  <label className="flex cursor-pointer items-center justify-between gap-4 text-sm font-medium">
    {label}
    <input
      type="checkbox"
      role="switch"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-line transition before:absolute before:left-0.5 before:top-0.5 before:size-5 before:rounded-full before:bg-white before:shadow before:transition checked:bg-fg checked:before:bg-panel checked:before:translate-x-5"
    />
  </label>
);

const Card = ({ icon, children }: { icon?: LucideIcon; children: ReactNode }) => (
  <section className="flex items-center gap-3 rounded-card bg-raised/50 p-3.5">
    {icon && <Badge icon={icon} />}
    <div className="min-w-0 flex-1">{children}</div>
  </section>
);

export function SettingsDialog({ session, info, close }: { session: Session; info?: SystemInfo; close: () => void }) {
  const { theme, lang, hidden } = useSettings();
  const size = useSize();
  const side = useSide();
  return (
    <Dialog title={t("nav.settings")} icon={Settings} size="xl" close={close}>
      {/* Deux colonnes dès que la place le permet : tout se voit sans défiler. */}
      <div className="grid gap-3 md:grid-cols-2">
        <Card>
          <Choice
            icon={Palette}
            label={t("settings.theme")}
            value={theme}
            options={[["system", t("settings.system")], ["light", t("settings.light")], ["dark", t("settings.dark")]]}
            onChange={(theme) => changeSettings({ theme })}
          />
        </Card>
        <Card>
          <Choice icon={Languages} label={t("settings.lang")} value={lang} options={[["auto", t("settings.auto")], ["fr", "Français"], ["en", "English"]]} onChange={(lang) => changeSettings({ lang })} />
        </Card>
        <Card>
          <Choice
            icon={Scaling}
            label={t("settings.size")}
            value={size}
            options={[["small", t("settings.small")], ["normal", t("settings.normal")], ["large", t("settings.large")]]}
            onChange={changeSize}
          />
          <p className="mt-2 text-xs text-soft">{t("settings.sizeHelp")}</p>
          <div className="mt-3 max-md:hidden">
            <Switch label={t("settings.side")} checked={!side} onChange={toggleSide} />
          </div>
        </Card>
        <SpeedCard />
        <Card icon={Eye}>
          <Switch label={t("settings.hidden")} checked={hidden} onChange={(hidden) => changeSettings({ hidden })} />
        </Card>
        <Card icon={Database}>
          <p className="text-xs text-soft">{t(session.storage === "browser" ? "settings.private" : "settings.shared")}</p>
        </Card>
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button
          className="flex grow items-center justify-center gap-2 max-md:w-full"
          onClick={() => {
            resetPanes();
            close();
          }}
        >
          <LayoutPanelLeft className="size-4" /> {t("settings.layout")}
        </Button>
        {session.auth && (
          <Button className="flex grow items-center justify-center gap-2 max-md:w-full" onClick={showDevices}>
            <MonitorSmartphone className="size-4" /> {t("devices.title")}
          </Button>
        )}
        <Button className="flex grow items-center justify-center gap-2 max-md:w-full pointer-coarse:hidden" onClick={showShortcuts}>
          <Keyboard className="size-4" /> {t("keys.title")}
        </Button>
        <Button className="flex grow items-center justify-center gap-2 max-md:w-full" onClick={() => openDialog((close) => <ReportDialog close={close} />)}>
          <Bug className="size-4" /> {t("settings.report")}
        </Button>
      </div>
      <p className="pt-4 text-center text-xs text-soft">
        {[`DeckDrop ${session.version}`, info?.os, info?.model].filter(Boolean).join(" · ")}
      </p>
    </Dialog>
  );
}

const speeds = [0, 1, 2, 5, 10, 20, 50]; // les mêmes que côté Deck
export const useSpeed = () => useQuery({ queryKey: ["speed"], queryFn: () => api<Speed>("speed"), refetchInterval: 15_000 }).data;

let sending: Promise<void> = Promise.resolve();

/** Débit maximal du Deck, commun à tous les appareils. */
function SpeedCard() {
  const known = useSpeed();
  const [mine, setMine] = useState<{ limit: number; game: boolean }>(); // choix fait ici, sans attendre la réponse
  const { limit, game } = mine ?? known ?? {};
  if (limit === undefined || game === undefined) return null;
  const save = (change: Partial<Speed>) => {
    const wanted = { limit, game, ...change };
    setMine(wanted);
    // L'un après l'autre : deux choix rapides ne doivent pas arriver dans le désordre.
    sending = sending.then(() => api<Speed>("speed", { method: "PUT", json: wanted })).then((now) => void client.setQueryData(["speed"], now), (e) => {
      setMine(undefined);
      notifyError(e);
    });
  };
  return (
    <Card icon={Gauge}>
      <label className="flex items-center justify-between gap-4 text-sm font-medium">
        {t("speed.title")}
        <select value={limit} onChange={(e) => save({ limit: Number(e.target.value) })} className={`${input} w-32! shrink-0 py-1.5!`}>
          {speeds.map((n) => <option key={n} value={n}>{n ? t("speed.value", { n }) : t("speed.none")}</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs text-soft">{t("speed.help")}</p>
      {limit > 0 && (
        <div className="mt-3">
          <Switch label={t("speed.game")} checked={game} onChange={(game) => save({ game })} />
        </div>
      )}
    </Card>
  );
}

/** Montre le rapport avant de l'enregistrer : c'est à la personne de juger ce qu'elle partage. */
function ReportDialog({ close }: { close: () => void }) {
  const report = useQuery({ queryKey: ["report"], queryFn: () => api<{ text: string }>("report"), gcTime: 0 });
  const save = () => {
    const url = URL.createObjectURL(new Blob([reportText(report.data!.text)], { type: "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: "DeckDrop-rapport.txt" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <Dialog title={t("settings.report")} icon={Bug} size="xl" close={close}>
      <p className="text-sm text-soft">{t("settings.reportText")}</p>
      <pre tabIndex={0} className="mt-4 max-h-[50dvh] select-text overflow-auto whitespace-pre-wrap break-words rounded-xl bg-ink p-4 text-xs">{report.data ? reportText(report.data.text) : (report.isError ? errorText(errorCode(report.error)) : "…")}</pre>
      <div className="mt-5 flex justify-end">
        <Button tone="accent" disabled={!report.data} className="flex items-center gap-2" onClick={save}>
          <Download className="size-4" /> {t("settings.reportSave")}
        </Button>
      </div>
    </Dialog>
  );
}

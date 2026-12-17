import { useQuery } from "@tanstack/react-query";
import { Columns3, History, LoaderCircle, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Settings as Gear } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { api, post, type Session, type StoragePart, type SystemInfo, type Volume } from "./api";
import { client } from "./client";
import { formatSize, pair, t, type Key } from "./i18n";
import { HistoryDialog } from "./HistoryDialog";
import { Logo, Wordmark } from "./Logo";
import { toggleSide, useSide } from "./settings";
import { SettingsDialog } from "./SettingsDialog";
import { Transfers } from "./Transfers";
import { openFromMenu } from "./panes";
import { Button, IconButton, openDialog } from "./ui";

const order: StoragePart["id"][] = ["games", "gamedata", "files", "roms", "trash", "other"];
const partName = (id: StoragePart["id"]) => t(`storage.${id}` as Key);
const volumeName = (v: Volume) => v.name ?? t("storage.internal");
const partsOf = (v: Volume) => order.flatMap((id) => v.parts.filter((p) => p.id === id && p.size > 0));

export function TopBar({ session, onMenu, onAddPane }: { session: Session; onMenu: () => void; onAddPane?: (e: MouseEvent) => void }) {
  const info = useQuery({
    queryKey: ["system"],
    queryFn: () => api<SystemInfo>("system"),
    refetchInterval: (q) => (q.state.data?.computing ? 1500 : 30_000),
  }).data;
  const side = useSide();
  const logout = async () => {
    await post("logout").catch(() => {});
    await client.invalidateQueries({ queryKey: ["session"] });
  };
  return (
    <header className="relative bg-panel z-30 flex items-center gap-2 px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] md:h-16 md:rounded-card md:px-4 md:py-0">
      <IconButton label={t("nav.menu")} icon={Menu} onClick={onMenu} className="md:hidden" />
      <IconButton label={t(side ? "nav.hide" : "nav.show")} icon={side ? PanelLeftClose : PanelLeftOpen} aria-expanded={side} onClick={toggleSide} className="-ml-1 max-md:hidden" />
      <Logo className="h-8 shrink-0" />
      <div className="mr-2 hidden leading-tight sm:block">
        <Wordmark className="my-1 h-3" />
        <p title={[t("nav.hostHelp"), info?.os, info?.model].filter(Boolean).join(" · ")} className="max-w-48 truncate text-xs text-soft">{t("nav.host", { name: session.hostname })}</p>
      </div>
      {info ? <Storage info={info} /> : <div className="flex-1" />}
      <Transfers />
      <button
        onClick={() => openDialog((close) => <HistoryDialog close={close} />)}
        aria-label={t("history.title")}
        title={t("history.title")}
        className="flex h-9 shrink-0 items-center justify-center gap-2 rounded-full text-sm font-medium text-soft transition hover:bg-fg/10 hover:text-fg max-xl:w-9 xl:px-3"
      >
        <History className="size-[18px]" />
        <span className="max-xl:hidden">{t("history.title")}</span>
      </button>
      {onAddPane && <IconButton label={t("pane.add")} icon={Columns3} aria-haspopup="menu" onClick={onAddPane} className="max-md:hidden" />}
      <IconButton label={t("nav.settings")} icon={Gear} onClick={() => openDialog((close) => <SettingsDialog session={session} info={info} close={close} />)} />
      {session.auth && <IconButton label={t("login.logout")} icon={LogOut} onClick={logout} />}
    </header>
  );
}

function Bar({ volume, className = "" }: { volume: Volume; className?: string }) {
  return (
    <span className={`flex w-full gap-[2px] overflow-hidden rounded-full bg-raised ${className}`}>
      {partsOf(volume).map((p) => (
        <span
          key={p.id}
          title={pair(partName(p.id), formatSize(p.size))}
          className="h-full min-w-[2px] transition-[width] duration-500"
          style={{ width: `${(p.size / volume.total) * 100}%`, background: `var(--part-${p.id})` }}
        />
      ))}
    </span>
  );
}

const Dot = ({ id }: { id: string }) => <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: `var(--part-${id})` }} />;

/** Répartition du stockage, comme dans les réglages de Steam. Un appui montre le détail. */
function Storage({ info }: { info: SystemInfo }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", escape);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", escape);
    };
  }, [open]);
  const main = info.volumes[0];
  if (!main) return <div className="flex-1" />;
  return (
    <div ref={box} className="min-w-0 flex-1 md:relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={t("storage.title")}
        className="flex w-full gap-6 rounded-2xl px-3 py-1.5 text-left transition hover:bg-fg/10 md:w-auto"
      >
        {info.volumes.slice(0, 2).map((v, i) => (
          <span key={v.path} className={`min-w-0 flex-1 md:w-44 md:flex-none 2xl:w-60 ${i ? "max-xl:hidden" : ""}`}>
            <span className="mb-1 flex justify-between gap-3 text-xs">
              <span className="truncate font-medium max-sm:hidden">{volumeName(v)}</span>
              <span className="shrink-0 tabular-nums text-soft">{t("storage.free", { free: formatSize(v.free) })}</span>
            </span>
            <Bar volume={v} className="h-2" />
          </span>
        ))}
      </button>
      {open && (
        <div role="dialog" aria-label={t("storage.title")} className="absolute inset-x-2 top-full mt-2 max-h-[75dvh] overflow-y-auto rounded-card border border-line bg-panel p-5 shadow-2xl md:left-0 md:right-auto md:w-96">
          <p className="mb-4 text-sm font-medium">{[info.os, info.model].filter(Boolean).join(" · ")}</p>
          {info.volumes.map((v) => (
            <section key={v.path} className="mb-6 last:mb-0">
              <h3 className="font-semibold">{volumeName(v)}</h3>
              <p className="mb-2.5 text-sm tabular-nums text-soft">{t("storage.of", { free: formatSize(v.free), total: formatSize(v.total) })}</p>
              <Bar volume={v} className="h-3" />
              <ul className="mt-3 space-y-1.5 text-sm">
                {partsOf(v).map((p) => (
                  <li key={p.id} className="flex items-center gap-2.5">
                    <Dot id={p.id} />
                    <span className="flex-1">{partName(p.id)}</span>
                    <span className="tabular-nums text-soft">{formatSize(p.size)}</span>
                  </li>
                ))}
              </ul>
              <Button
                aria-label={pair(t("usage.analyze"), volumeName(v))}
                className="mt-3 w-full py-1.5!"
                onClick={() => {
                  setOpen(false);
                  openFromMenu({ kind: "usage", path: v.path });
                }}
              >
                {t("usage.analyze")}
              </Button>
            </section>
          ))}
          {info.computing && (
            <p className="mt-4 flex items-center gap-2 text-xs text-soft">
              <LoaderCircle className="size-3.5 animate-spin" /> {t("storage.computing")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

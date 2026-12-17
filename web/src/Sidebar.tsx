import {
  Camera, Cloud, Columns2, Download, Gamepad2, HardDrive, House, Joystick, Laptop, Monitor, PencilLine, Plus, Server, Star, Trash2, Unplug, type LucideIcon,
} from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import type { Place, Remote } from "./api";
import { dropRemote, usePlaces, useRemotes } from "./client";
import { pair, t, type Key } from "./i18n";
import { DECK, openBeside, openFromMenu, useLayout, type Loc } from "./panes";
import { RemoteDialog } from "./RemoteDialog";
import { useSide } from "./settings";
import { Confirm, IconButton, notifyError, openDialog, openMenu } from "./ui";

const icons: Record<Place["id"], LucideIcon> = {
  home: House, downloads: Download, desktop: Monitor, steam: Gamepad2, emulation: Joystick, volume: HardDrive, root: Server,
};
export const deckPlaceName = (p: Place) => p.name ?? t(`place.${p.id}` as Key);

export const addRemote = () => openDialog((close) => <RemoteDialog close={close} />);
const editRemote = (remote: Remote) => openDialog((close) => <RemoteDialog remote={remote} close={close} />);
const removeRemote = (remote: Remote) =>
  openDialog((close) => (
    <Confirm
      title={t("dialog.removeServer", { name: remote.name })}
      text={t("dialog.removeServerText")}
      action={t("menu.remove")}
      close={close}
      run={() => void dropRemote(remote.id).catch(notifyError)}
    />
  ));

export function Sidebar({ open, close }: { open: boolean; close: () => void }) {
  const places = usePlaces().data ?? [];
  const remotes = useRemotes().data ?? [];
  const { panes, active } = useLayout();
  const wide = useSide(); // sinon, seules les icônes restent sur un écran large
  const current = panes.find((p) => p.id === active)?.loc;

  const item = (key: string, icon: LucideIcon, name: string, loc: Loc, selected: boolean, remote?: Remote) => {
    const show = (e: MouseEvent) => {
      e.preventDefault();
      openMenu({ x: e.clientX, y: e.clientY }, [
        { label: t("menu.open"), icon, run: () => openFromMenu(loc) },
        { label: t("menu.beside"), icon: Columns2, run: () => openBeside(loc) },
        null,
        !!remote && { label: t("menu.edit"), icon: PencilLine, run: () => editRemote(remote) },
        !!remote && { label: t("menu.remove"), icon: Unplug, danger: true, run: () => removeRemote(remote) },
      ], name);
    };
    const Icon = icon;
    return (
      <div key={key} className="group relative" onContextMenu={show}>
        <button
          onClick={() => {
            openFromMenu(loc);
            close();
          }}
          aria-current={selected ? "page" : undefined}
          aria-label={wide ? undefined : name}
          title={wide ? undefined : name}
          className={`flex w-full items-center gap-2.5 rounded-full py-1 pl-1.5 pr-9 ${wide ? "" : "md:pr-1.5"} text-left text-sm transition max-md:py-2 small:py-0.5 max-md:small:py-1 ${selected ? "bg-fill font-semibold text-white" : "hover:bg-raised"}`}
        >
          <span className={`flex size-7 shrink-0 items-center justify-center rounded-full ${selected ? "bg-white/20" : "bg-fg/10 text-accent"}`}>
            <Icon className="size-[15px]" />
          </span>
          <span className={`truncate ${wide ? "" : "md:hidden"}`}>{name}</span>
        </button>
        {remote ? (
          <SideAction hidden={!wide} label={`${t("menu.edit")} ${name}`} icon={PencilLine} onClick={() => editRemote(remote)} />
        ) : (
          <SideAction hidden={!wide} label={pair(t("menu.beside"), name)} icon={Columns2} onClick={() => { openBeside(loc); close(); }} />
        )}
      </div>
    );
  };

  // Le plus long emplacement contenant le dossier ouvert.
  const path = current?.kind === "files" && current.src === DECK ? current.path || places[0]?.path : undefined;
  const here = places
    .filter((p) => path !== undefined && (path === p.path || path.startsWith(p.path === "/" ? "/" : `${p.path}/`)))
    .sort((a, b) => b.path.length - a.path.length)[0];

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={close} />}
      <nav
        aria-label={t("nav.menu")}
        onKeyDown={(e) => e.key === "Escape" && close()}
        className={`flex w-60 shrink-0 flex-col gap-3 overflow-y-auto rounded-card max-md:rounded-none max-md:bg-ink max-md:p-3 max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-72 max-md:pt-[calc(1rem+env(safe-area-inset-top))] max-md:shadow-2xl ${open ? "" : "max-md:hidden"} ${wide ? "" : "md:w-14 md:[scrollbar-width:none]"}`}
      >
        <div className="card p-2">
          {item("local", Laptop, t("place.local"), { kind: "local", path: "/" }, current?.kind === "local")}
          {item("games", Gamepad2, t("place.games"), { kind: "games" }, current?.kind === "games")}
          {item("screenshots", Camera, t("shots.title"), { kind: "screenshots" }, current?.kind === "screenshots")}
          {item("favorites", Star, t("place.favorites"), { kind: "favorites" }, current?.kind === "favorites")}
        </div>
        <Section wide={wide} title="Steam Deck">
          {places.filter((p) => p.id !== "root").map((p) => item(p.path, icons[p.id], deckPlaceName(p), { kind: "files", src: DECK, path: p.path }, p === here))}
        </Section>
        <Section wide={wide} title={t("nav.servers")} action={<IconButton label={t("nav.addServer")} icon={Plus} className="-my-1 max-md:size-10" onClick={() => { close(); addRemote(); }} />}>
          {remotes.map((r) => item(r.id, r.type === "webdav" || r.type === "s3" ? Cloud : Server, r.name, { kind: "files", src: r.id, path: "" }, current?.kind === "files" && current.src === r.id, r))}
        </Section>
        <div className="card mt-auto p-2">
          {item("trash", Trash2, t("place.trash"), { kind: "trash" }, current?.kind === "trash")}
        </div>
      </nav>
    </>
  );
}

const SideAction = ({ label, icon: Icon, hidden, onClick }: { label: string; icon: LucideIcon; hidden: boolean; onClick: () => void }) => (
  <button
    aria-label={label}
    title={label}
    onClick={onClick}
    className={`absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-soft opacity-0 [[aria-current]+&]:text-white transition hover:bg-line hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 max-md:size-10 max-md:opacity-100 ${hidden ? "md:hidden" : ""}`}
  >
    <Icon className="size-3.5 max-md:size-4" />
  </button>
);

const Section = ({ title, wide, action, children }: { title: string; wide: boolean; action?: ReactNode; children: ReactNode }) => (
  <section className="card p-2">
    <header className={`flex items-center justify-between pb-1.5 pl-3 pt-2 ${wide ? "" : action ? "md:justify-center md:pl-0" : "md:hidden"}`}>
      <h2 className={`text-sm font-semibold ${wide ? "" : "md:hidden"}`}>{title}</h2>
      {action}
    </header>
    {children}
  </section>
);

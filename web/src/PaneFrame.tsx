import { Camera, ChartPie, ChevronDown, Cloud, Gamepad2, Laptop, Plus, Search, Server, Star, Trash2, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { sourceName } from "./actions";
import { remotes } from "./client";
import { t } from "./i18n";
import { activate, closePane, DECK, LOCAL, navigate, sameLoc, shares, useLayout, type Loc, type Pane } from "./panes";
import { addRemote } from "./Sidebar";
import { below, IconButton, openMenu, type MenuItem } from "./ui";

export function locLook(loc: Loc): { name: string; icon: LucideIcon } {
  if (loc.kind === "games") return { name: t("place.games"), icon: Gamepad2 };
  if (loc.kind === "screenshots") return { name: t("shots.title"), icon: Camera };
  if (loc.kind === "favorites") return { name: t("place.favorites"), icon: Star };
  if (loc.kind === "trash") return { name: t("place.trash"), icon: Trash2 };
  if (loc.kind === "usage") return { name: t("place.usage"), icon: ChartPie };
  if (loc.kind === "local") return { name: t("place.local"), icon: Laptop };
  const type = remotes().find((r) => r.id === loc.src)?.type;
  return { name: sourceName(loc.src), icon: loc.src === DECK ? Gamepad2 : type === "webdav" || type === "s3" ? Cloud : Server };
}

/** Tout ce qu'un panneau peut montrer, pour les menus de choix. */
export function sourceMenu(pick: (loc: Loc) => void, current?: Loc): (MenuItem | false)[] {
  const locs: Loc[] = [
    { kind: "local", path: "/" },
    { kind: "files", src: DECK, path: "" },
    { kind: "games" },
    { kind: "screenshots" },
    { kind: "favorites" },
    ...remotes().map((r): Loc => ({ kind: "files", src: r.id, path: "" })),
    { kind: "usage", path: "" },
    { kind: "trash" },
  ];
  return [
    ...locs.map((loc): MenuItem => ({ label: locLook(loc).name, icon: locLook(loc).icon, disabled: !!current && sameLoc(loc, current), run: () => pick(loc) })),
    null,
    { label: t("nav.addServer"), icon: Plus, run: addRemote },
  ];
}

type Props = {
  pane: Pane;
  tools?: ReactNode;
  subheader?: ReactNode;
  filter?: string;
  setFilter: (v: string | undefined) => void;
  /** Sous le champ de filtre, tant qu'il est ouvert. */
  filterTools?: ReactNode;
  children: ReactNode;
};

export function PaneFrame({ pane, tools, subheader, filter, setFilter, filterTools, children }: Props) {
  const { panes, active } = useLayout();
  const current = pane.id === active;
  const { name, icon: Icon } = locLook(pane.loc);
  const field = useRef<HTMLInputElement>(null);
  const searching = filter !== undefined;
  useEffect(() => {
    if (searching) field.current?.focus();
  }, [searching]);
  return (
    <section
      aria-label={name}
      data-pane={pane.loc.kind === "files" ? pane.loc.src : pane.loc.kind}
      onPointerDownCapture={() => activate(pane.id)}
      onFocusCapture={() => activate(pane.id)}
      style={{ "--share": shares(panes)[panes.indexOf(pane)] } as CSSProperties}
      className={`@container relative flex min-w-0 flex-1 flex-col overflow-hidden bg-panel md:min-w-72 md:grow-(--share) md:border-line md:not-first:border-l ${current ? "md:shadow-[inset_0_2px_0_var(--accent)]" : "max-md:hidden"}`}
    >
      <header className="flex items-center gap-0.5 px-2 pt-2">
        <button
          onClick={(e) => openMenu(below(e), sourceMenu((loc) => navigate(pane.id, loc), pane.loc))}
          aria-haspopup="menu"
          className="flex min-w-0 items-center gap-2 rounded-full py-1.5 pl-3 pr-2 text-sm font-semibold transition hover:bg-raised"
        >
          <Icon className={`size-4 shrink-0 ${pane.loc.kind === "files" && pane.loc.src !== LOCAL ? "text-accent" : "text-soft"}`} />
          <span className="truncate">{name}</span>
          <ChevronDown className="size-3.5 shrink-0 text-soft" />
        </button>
        <div className="flex-1" />
        <IconButton label={t("pane.filter")} icon={Search} aria-pressed={searching} onClick={() => setFilter(searching ? undefined : "")} />
        {tools}
        {panes.length > 1 && <IconButton label={t("pane.close")} icon={X} onClick={() => closePane(pane.id)} />}
      </header>
      {searching && (
        <input
          ref={field}
          type="search"
          aria-label={t("pane.filter")}
          placeholder={t("pane.filter")}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setFilter(undefined)}
          className="mx-3 mt-1 rounded-full border border-line bg-ink px-4 py-1.5 text-base sm:text-sm"
        />
      )}
      {searching && filterTools}
      {subheader}
      {children}
    </section>
  );
}

export const DropHint = ({ icon: Icon, text }: { icon: LucideIcon; text: string }) => (
  <div className="pointer-events-none absolute inset-x-0 bottom-6 z-10 flex justify-center px-4">
    <p className="flex items-center gap-2 rounded-full bg-fill px-5 py-2.5 text-sm font-semibold text-white shadow-xl">
      <Icon className="size-4 shrink-0" /> {text}
    </p>
  </div>
);

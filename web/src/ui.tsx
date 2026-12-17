import { Check, X, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { errorCode } from "./api";
import { errorText, t } from "./i18n";
import { createStore } from "./store";

/* Boutons */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "accent" | "plain" | "danger" };
const tones = {
  accent: "bg-main text-on-main hover:brightness-95",
  plain: "bg-raised hover:brightness-95",
  danger: "bg-red-600 text-white hover:bg-red-500",
};
export const Button = ({ tone = "plain", className = "", ...rest }: ButtonProps) => (
  <button type="button" {...rest} className={`rounded-full px-4 py-2 text-sm font-semibold transition disabled:opacity-40 ${tones[tone]} ${className}`} />
);

export const IconButton = ({ label, icon: Icon, className = "", iconClass = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon; iconClass?: string }) => (
  <button
    type="button"
    {...rest}
    aria-label={label}
    title={label}
    className={`flex size-9 shrink-0 items-center justify-center rounded-full text-soft transition hover:bg-raised hover:text-fg disabled:opacity-30 ${className}`}
  >
    <Icon className={`size-[18px] ${iconClass}`} />
  </button>
);

export const Message = ({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) => (
  <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
    <Icon className="mb-3 size-10 text-soft" strokeWidth={1.5} />
    <p className="font-medium">{title}</p>
    {children}
  </div>
);

/* Messages courts */

type Action = { label: string; run: () => void };
const toasts = createStore<{ id: number; text: string; bad: boolean; action?: Action }[]>([]);
let toastId = 0;
const hide = (id: number) => toasts.set(toasts.get().filter((x) => x.id !== id));
export function notify(text: string, bad = false, action?: Action) {
  const id = ++toastId;
  toasts.set([...toasts.get().slice(-2), { id, text, bad, action }]);
  setTimeout(() => hide(id), bad || action ? 7000 : 3500);
}
export const notifyError = (e: unknown) => notify(errorText(errorCode(e)), true);

/* Menu contextuel : flottant à la souris, en bas de l'écran au doigt. */

export type MenuItem = { label: string; icon?: LucideIcon; hint?: string; danger?: boolean; disabled?: boolean; /** Choix parmi d'autres : coché ou non. */ checked?: boolean; run: () => void } | null;
type MenuState = { x: number; y: number; title?: string; items: MenuItem[]; opener: Element | null };
const menu = createStore<MenuState | null>(null);

/** Les séparateurs (null) en trop sont retirés. */
export function openMenu(at: { x: number; y: number }, items: (MenuItem | false | undefined)[], title?: string) {
  const kept = items.filter((i): i is MenuItem => i === null || !!i).filter((i, n, all) => i !== null || (n > 0 && all[n - 1] !== null && n < all.length - 1));
  menu.set({ ...at, title, items: kept, opener: document.activeElement });
}

export const below = (e: { currentTarget: Element }) => {
  const box = e.currentTarget.getBoundingClientRect();
  return { x: box.left, y: box.bottom + 4 };
};

function MenuLayer() {
  const state = menu.use();
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    if (!state || !box.current) return setPlace(undefined);
    const { offsetWidth: w, offsetHeight: h } = box.current;
    setPlace({ left: Math.max(8, Math.min(state.x, innerWidth - w - 8)), top: Math.max(8, Math.min(state.y, innerHeight - h - 8)) });
  }, [state]);
  useLayoutEffect(() => {
    // Une fois placé seulement : un élément encore invisible ne peut pas recevoir le clavier.
    if (place) box.current?.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
  }, [place]);
  useEffect(() => {
    if (!state) return;
    const close = () => menu.set(null);
    addEventListener("resize", close);
    addEventListener("popstate", close);
    return () => {
      removeEventListener("resize", close);
      removeEventListener("popstate", close);
    };
  }, [state]);
  if (!state) return null;

  const close = () => {
    menu.set(null);
    if (state.opener instanceof HTMLElement) state.opener.focus({ preventScroll: true });
  };
  return (
    <div
      className="fixed inset-0 z-50 max-sm:bg-black/50"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      onContextMenu={(e) => {
        e.preventDefault();
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={box}
        role="menu"
        aria-label={state.title}
        onKeyDown={(e) => {
          const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)")];
          const at = items.indexOf(document.activeElement as HTMLElement);
          const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
          if (to !== undefined) {
            e.preventDefault();
            items.at(to % items.length)?.focus();
          } else if (e.key === "Escape" || e.key === "Tab") {
            e.preventDefault();
            close();
          }
          e.stopPropagation();
        }}
        style={{ left: place?.left, top: place?.top, visibility: place ? "visible" : "hidden" }}
        className="absolute max-h-[calc(100dvh-16px)] min-w-60 max-w-80 overflow-y-auto rounded-2xl border border-line bg-panel p-1.5 shadow-2xl max-sm:inset-x-0! max-sm:bottom-0 max-sm:top-auto! max-sm:max-h-[75dvh] max-sm:max-w-none max-sm:rounded-b-none max-sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      >
        {state.title && <p className="truncate px-3 pb-1.5 pt-1 text-xs font-medium text-soft">{state.title}</p>}
        {state.items.map((item, i) =>
          item === null ? (
            <hr key={i} className="mx-2 my-1 border-line" />
          ) : (
            <button
              key={i}
              role={item.checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={item.checked}
              disabled={item.disabled}
              onClick={() => {
                close();
                item.run();
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm outline-none focus:bg-raised hover:bg-raised disabled:opacity-35 max-sm:py-3 max-sm:text-base ${item.danger ? "text-danger" : ""}`}
            >
              {item.icon && <item.icon className={`size-4 shrink-0 ${item.danger ? "" : "text-soft"}`} />}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.checked && <Check className="size-4 shrink-0 text-accent" />}
              {item.hint && <kbd className="shrink-0 font-sans text-xs text-soft max-sm:hidden">{item.hint}</kbd>}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

/* Fenêtres */

const dialogs = createStore<{ id: number; node: ReactNode }[]>([]);
let dialogId = 0;
export function openDialog(render: (close: () => void) => ReactNode) {
  const id = ++dialogId;
  const close = () => dialogs.set(dialogs.get().filter((d) => d.id !== id));
  dialogs.set([...dialogs.get(), { id, node: render(close) }]);
}

type DialogProps = {
  title: string; subtitle?: string; icon?: LucideIcon; tools?: ReactNode; size?: "md" | "lg" | "xl";
  /** Hauteur fixe : le contenu défile lui-même, la fenêtre ne saute pas quand il change. */
  tall?: boolean;
  close: () => void; onKeyDown?: (e: KeyboardEvent<HTMLDialogElement>) => void; children: ReactNode;
};
const widths = { md: "max-w-md", lg: "max-w-lg", xl: "max-w-4xl" };

export function Dialog({ title, subtitle, icon, tools, size = "md", tall, close, onKeyDown, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClose={() => ref.current && !ref.current.open && close()}
      onKeyDown={(e) => {
        e.stopPropagation();
        onKeyDown?.(e);
      }}
      onPointerDown={(e) => e.target === e.currentTarget && close()}
      className={`w-[calc(100vw-24px)] max-h-none overflow-hidden rounded-card border border-line bg-panel p-0 shadow-2xl ${widths[size]}`}
    >
      <div className={`flex flex-col ${tall ? "h-[min(calc(100dvh-24px),46rem)]" : "max-h-[calc(100dvh-24px)]"}`}>
        <header className="flex items-center gap-3 py-4 pl-4 pr-3 sm:pl-6 sm:pr-4">
          {icon && <Badge icon={icon} />}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold leading-tight">{title}</h2>
            {subtitle && <p className="truncate text-xs tabular-nums text-soft">{subtitle}</p>}
          </div>
          {tools}
          <IconButton label={t("nav.close")} icon={X} onClick={close} />
        </header>
        <div className={tall ? "flex min-h-0 flex-1 flex-col px-4 pb-4 sm:px-6" : "overflow-y-auto px-4 pb-5 pt-1 sm:px-6 sm:pb-6"}>{children}</div>
      </div>
    </dialog>
  );
}

/** Pastille ronde du panneau du plugin. */
export const Badge = ({ icon: Icon, small = false }: { icon: LucideIcon; small?: boolean }) => (
  <span className={`flex shrink-0 items-center justify-center rounded-full bg-fg/10 text-accent ${small ? "size-7" : "size-10"}`}>
    <Icon className={small ? "size-[15px]" : "size-[18px]"} />
  </span>
);

export function Confirm({ title, text, action, run, close, other }: { title: string; text: string; action: string; run: () => void; close: () => void; other?: { label: string; run: () => void } }) {
  return (
    <Dialog title={title} close={close}>
      <p className="break-words text-sm text-soft">{text}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button onClick={close}>{t("dialog.cancel")}</Button>
        {other && (
          <Button
            onClick={() => {
              close();
              other.run();
            }}
          >
            {other.label}
          </Button>
        )}
        <Button
          tone="danger"
          onClick={() => {
            close();
            run();
          }}
        >
          {action}
        </Button>
      </div>
    </Dialog>
  );
}

export const input = "w-full rounded-xl border border-line bg-ink px-3.5 py-2.5 text-base placeholder:text-soft/60 sm:text-sm";

/** Demande un nom. Une erreur garde la fenêtre ouverte. « hint » autorise un nom vide et l'explique. */
export function NameDialog({ title, action, initial = "", file, hint, save, close }: { title: string; action: string; initial?: string; file?: boolean; hint?: string; save: (name: string) => Promise<unknown>; close: () => void }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Sélectionne le nom sans son extension.
    const dot = file ? initial.lastIndexOf(".") : -1;
    field.current?.focus();
    field.current?.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [file, initial]);
  return (
    <Dialog title={title} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if ((!name && !hint) || name === initial) return close();
          setBusy(true);
          try {
            await save(name);
            close();
          } catch (e) {
            setError(errorText(errorCode(e)));
            setBusy(false);
          }
        }}
      >
        <input ref={field} aria-label={t("dialog.name")} value={name} onChange={(e) => setName(e.target.value)} className={input} autoComplete="off" spellCheck={false} />
        {hint && <p className="mt-3 text-sm text-soft">{hint}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={close}>{t("dialog.cancel")}</Button>
          <Button type="submit" tone="accent" disabled={(!name && !hint) || busy}>{action}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function Overlays() {
  const shown = toasts.use();
  const status = useRef<HTMLDivElement>(null);
  const newest = shown.at(-1)?.id;
  useLayoutEffect(() => {
    // Au-dessus des fenêtres ouvertes, qui cachent tout le reste de la page.
    const box = status.current;
    if (!box?.showPopover) return; // navigateur ancien : le message reste sous une fenêtre ouverte
    if (box.matches(":popover-open")) box.hidePopover();
    if (newest) box.showPopover();
  }, [newest]);
  return (
    <>
      {dialogs.use().map((d) => (
        <div key={d.id}>{d.node}</div>
      ))}
      <MenuLayer />
      <div ref={status} role="status" popover="manual" className="pointer-events-none fixed inset-x-4 bottom-auto top-16 z-[60] m-0 w-auto flex-col items-center gap-2 overflow-visible border-0 bg-transparent p-2 text-fg [&:popover-open]:flex">
        {shown.map((x) => (
          <p key={x.id} className={`flex max-w-md items-center gap-3 rounded-full border bg-panel px-5 py-2.5 text-center text-sm shadow-xl ${x.bad ? "border-danger/50 text-danger" : "border-line"}`}>
            <span className="min-w-0 break-words">{x.text}</span>
            {x.action && (
              <button onClick={() => (hide(x.id), x.action!.run())} className="pointer-events-auto shrink-0 font-semibold text-accent underline underline-offset-4">{x.action.label}</button>
            )}
          </p>
        ))}
      </div>
    </>
  );
}

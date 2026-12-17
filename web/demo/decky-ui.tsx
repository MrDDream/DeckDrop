// Imitation des composants de @decky/ui utilisés par le panneau.
import { cloneElement, useEffect, useState, type ReactElement, type ReactNode } from "react";

let setModal: (m: ReactElement<any>) => void = () => {};
let addToast: (t: { title: ReactNode; body: ReactNode }) => void = () => {};
export const toast = (t: { title: ReactNode; body: ReactNode }) => addToast(t);
export const showModal = (m: ReactElement<any>) => setModal(m);
export const staticClasses = { Title: "title steam-title" };

export function Overlays() {
  const [modals, set] = useState<{ id: number; view: ReactElement<any> }[]>([]);
  const [toasts, setToasts] = useState<{ id: number; title: ReactNode; body: ReactNode }[]>([]);
  useEffect(() => {
    setModal = (view) => set((all) => [...all, { id: Date.now() + Math.random(), view }]);
    addToast = (t) => {
      const id = Date.now() + Math.random();
      setToasts((all) => [...all, { ...t, id }]);
      setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 5000);
    };
  }, []);
  return (
    <>
      {modals.map(({ id, view }) => cloneElement(view, { key: id, closeModal: () => set((all) => all.filter((m) => m.id !== id)) }))}
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div key={t.id}>
            <b>{t.title}</b>
            <br />
            {t.body}
          </div>
        ))}
      </div>
    </>
  );
}

export const PanelSection = ({ title, spinner, children }: any) => (
  <section>
    {title && <h2>{title}</h2>}
    {spinner ? <p>Chargement…</p> : children}
  </section>
);
export const NavEntryPositionPreferences = { MAINTAIN_Y: 1 };
export const Focusable = ({ children, className, style }: any) => <div className={className} style={style}>{children}</div>;
export const DialogButton = ({ children, className = "", ...props }: any) => (
  <button type="button" className={`DialogButton Focusable Steam ${className}`} {...props}>
    {children}
  </button>
);
export const Toggle = ({ value, disabled, onChange }: any) => (
  <input type="checkbox" role="switch" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
);

export const TextField = ({ label, description, value, bIsPassword, focusOnMount, onChange, ...props }: any) => (
  <label className="text">
    <input aria-label={label ?? props["aria-label"]} type={bIsPassword ? "password" : "text"} value={value} autoFocus={focusOnMount} onChange={onChange} />
    <small>{description}</small>
  </label>
);

export const ModalRoot = ({ closeModal, children }: any) => (
  <div className="backdrop" onClick={(e) => e.target === e.currentTarget && closeModal()}>
    <div className="modal DialogContent" role="dialog" aria-modal="true">
      {children}
      <button className="close" onClick={closeModal} aria-label="Fermer">
        ✕
      </button>
    </div>
  </div>
);

export const ConfirmModal = ({ strTitle, strDescription, strOKButtonText, strCancelButtonText, bDestructiveWarning, onOK, closeModal, children }: any) => (
  <ModalRoot closeModal={closeModal}>
    <div className="title">{strTitle}</div>
    {strDescription && <p>{strDescription}</p>}
    {children}
    <div className="actions">
      <button
        className={`DialogButton ${bDestructiveWarning ? "danger" : "primary"}`}
        onClick={() => {
          onOK();
          closeModal();
        }}
      >
        {strOKButtonText}
      </button>
      <button className="DialogButton" onClick={closeModal}>{strCancelButtonText}</button>
    </div>
  </ModalRoot>
);

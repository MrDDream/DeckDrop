import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useState, type ReactNode } from "react";
import { ApiError, errorCode, type Remote } from "./api";
import { client, inBrowser, saveRemote } from "./client";
import { errorText, t } from "./i18n";
import { openFromMenu } from "./panes";
import { Choice, Switch } from "./SettingsDialog";
import { Button, Dialog, input } from "./ui";

type Form = Partial<Remote> & { type: Remote["type"]; password?: string; private_key?: string };
const ports: Record<Remote["type"], string> = { sftp: "22", ftp: "21", smb: "445", webdav: "", s3: "" };

export function RemoteDialog({ remote, close }: { remote?: Remote; close: () => void }) {
  const [form, setForm] = useState<Form>(remote ?? { type: "sftp" });
  const [useKey, setUseKey] = useState(remote?.has_key ?? false);
  const [error, setError] = useState<{ text: string; detail?: string }>();
  const [identity, setIdentity] = useState<{ host_key: string; fingerprint: string; changed: boolean }>();
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<Form>) => {
    setForm({ ...form, ...change });
    setIdentity(undefined);
  };
  const { type } = form;

  const save = async (trusted?: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const { has_key: _k, has_password: _p, ...config } = form;
      if (trusted) config.host_key = trusted;
      if (!useKey || type !== "sftp") delete config.private_key;
      const saved = await saveRemote(config);
      void client.invalidateQueries({ queryKey: ["files", saved.id] });
      close();
      openFromMenu({ kind: "files", src: saved.id, path: "" });
    } catch (e) {
      if (trusted) setForm((f) => ({ ...f, host_key: trusted }));
      if (e instanceof ApiError && e.code === "host_key") setIdentity(e.body as NonNullable<typeof identity>);
      else {
        setIdentity(undefined);
        setError({ text: errorText(errorCode(e)), detail: e instanceof ApiError && e.code === "remote" ? String(e.body.message ?? "") : undefined });
      }
      setBusy(false);
    }
  };

  // Fonctions et non composants : un composant recréé à chaque frappe perdrait le focus.
  const field = (label: string, name: "name" | "host" | "user" | "start" | "domain" | "url" | "region", placeholder = "") => (
    <Field label={label}>
      <input className={input} value={form[name] ?? ""} placeholder={placeholder} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => set({ [name]: e.target.value })} />
    </Field>
  );
  const password = (label: string) => (
    <Field label={label}>
      <input className={input} type="password" autoComplete="new-password" value={form.password ?? ""} placeholder={remote?.has_password ? t("remote.unchanged") : ""} onChange={(e) => set({ password: e.target.value })} />
    </Field>
  );

  if (identity) {
    const Icon = identity.changed ? ShieldAlert : ShieldCheck;
    return (
      <Dialog title={t("remote.trustTitle")} close={close}>
        <p className={`flex gap-3 text-sm ${identity.changed ? "text-danger" : "text-soft"}`}>
          <Icon className="size-5 shrink-0" /> {t(identity.changed ? "remote.changedText" : "remote.trustText")}
        </p>
        <p className="my-5 break-all rounded-xl bg-ink p-3 font-mono text-sm">{identity.fingerprint}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => { setIdentity(undefined); setBusy(false); }}>{t("dialog.cancel")}</Button>
          <Button tone={identity.changed ? "danger" : "accent"} disabled={busy} onClick={() => void save(identity.host_key)}>{t("remote.trust")}</Button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={t(remote ? "remote.edit" : "remote.add")} close={close} size="lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {!remote && (
          <Choice
            label={t("remote.type")}
            value={type}
            options={[["sftp", "SFTP"], ["ftp", "FTP"], ["smb", "SMB"], ["webdav", "WebDAV"], ["s3", "S3"]]}
            onChange={(type) => set({ type })}
          />
        )}
        {type === "webdav" ? (
          field(t("remote.url"), "url", "https://nuage.exemple.fr/dav")
        ) : type === "s3" ? (
          <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
            {field(t("remote.endpoint"), "url", "https://s3.exemple.fr")}
            {field(t("remote.region"), "region", "eu-west-3")}
          </div>
        ) : (
          <div className="grid grid-cols-[1fr_6rem] gap-4">
            {field(t("remote.host"), "host", "192.168.1.20")}
            <Field label={t("remote.port")}>
              <input className={input} inputMode="numeric" value={form.port || ""} placeholder={ports[type]} onChange={(e) => set({ port: Number(e.target.value.replace(/\D/g, "")) })} />
            </Field>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {field(t(type === "s3" ? "remote.accessKey" : "remote.user"), "user")}
          {password(t(type === "s3" ? "remote.secretKey" : useKey && type === "sftp" ? "remote.passphrase" : "remote.password"))}
        </div>
        {type === "sftp" && (
          <>
            <Switch label={t("remote.useKey")} checked={useKey} onChange={setUseKey} />
            {useKey && (
              <Field label={t("remote.key")}>
                <textarea
                  rows={4}
                  spellCheck={false}
                  className={`${input} font-mono text-xs!`}
                  placeholder={remote?.has_key ? t("remote.unchanged") : "-----BEGIN OPENSSH PRIVATE KEY-----"}
                  value={form.private_key ?? ""}
                  onChange={(e) => set({ private_key: e.target.value })}
                />
              </Field>
            )}
          </>
        )}
        {type === "ftp" && (
          <>
            <Choice
              label={t("remote.tls")}
              value={form.tls ?? ""}
              options={[["", t("remote.tlsNone")], ["explicit", t("remote.tlsExplicit")], ["implicit", t("remote.tlsImplicit")]]}
              onChange={(tls) => set({ tls })}
            />
            {form.tls ? (
              <Switch label={t("remote.insecure")} checked={!!form.insecure} onChange={(insecure) => set({ insecure })} />
            ) : (
              <p className="text-xs text-warn">{t("remote.ftpWarning")}</p>
            )}
          </>
        )}
        {type === "smb" && field(t("remote.domain"), "domain")}
        <div className="grid gap-4 sm:grid-cols-2">
          {field(t("remote.start"), "start", "/")}
          {field(t("remote.name"), "name")}
        </div>
        {error && (
          <div role="alert" className="rounded-xl border border-danger/40 p-3 text-sm text-danger">
            {error.text}
            {error.detail && <p className="mt-1 break-words text-xs opacity-80">{error.detail}</p>}
          </div>
        )}
        <p className="text-xs text-soft">{t(inBrowser() ? "remote.storedBrowser" : "remote.stored")}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={close}>{t("dialog.cancel")}</Button>
          <Button type="submit" tone="accent" disabled={busy}>{t(busy ? "remote.connecting" : "remote.connect")}</Button>
        </div>
      </form>
    </Dialog>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block text-sm">
    <span className="mb-1.5 block font-medium">{label}</span>
    {children}
  </label>
);

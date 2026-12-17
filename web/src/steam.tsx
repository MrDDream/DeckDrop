import { useQuery } from "@tanstack/react-query";
import { Gamepad2, LoaderCircle, Terminal } from "lucide-react";
import { useState } from "react";
import { api, errorCode, post, type Entry, type Game } from "./api";
import { refreshAll } from "./client";
import { errorText, t } from "./i18n";
import { Button, Dialog, input, notify, openDialog } from "./ui";

/** Ajout d'un jeu non Steam à la bibliothèque, par le client Steam du Deck. */
type Look = { windows: boolean; tools: { id: string; name: string }[]; known: string };

const EXPERIMENTAL = "proton_experimental"; // nom donné par Steam, le même sur tous les Deck

export const addToSteam = (entry: Entry) => openDialog((close) => <SteamDialog entry={entry} close={close} />);

function SteamDialog({ entry, close }: { entry: Entry; close: () => void }) {
  const look = useQuery({ queryKey: ["steam", entry.path], queryFn: () => api<Look>(`steam?${new URLSearchParams({ path: entry.path })}`), gcTime: 0, retry: false });
  const [name, setName] = useState(entry.name.replace(/(.)\.[^.]+$/, "$1"));
  const [options, setOptions] = useState("");
  const [tool, setTool] = useState(EXPERIMENTAL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const windows = /\.exe$/i.test(entry.name);
  const tools = look.data?.tools ?? [];
  const choices = tools.some((x) => x.id === EXPERIMENTAL) ? tools : [{ id: EXPERIMENTAL, name: "Proton Experimental" }, ...tools];
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await post("steam", { path: entry.path, name, options, tool: windows ? tool : "" });
      notify(t("steam.added", { name: name.trim() }));
      refreshAll();
      close();
    } catch (e) {
      setError(errorText(errorCode(e)));
      setBusy(false);
    }
  };
  return (
    <Dialog title={t("steam.title")} subtitle={entry.name} icon={Gamepad2} close={close}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !busy) void save();
        }}
      >
        {look.data?.known && <p role="alert" className="rounded-2xl bg-raised/60 p-3.5 text-sm">{t("steam.known", { name: look.data.known })}</p>}
        <label className="block text-sm font-medium">
          {t("steam.name")}
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} className={`mt-2 font-normal ${input}`} />
        </label>
        {windows && (
          <label className="block text-sm font-medium">
            <span className="flex items-center gap-2">
              {t("steam.tool")} {look.isFetching && <LoaderCircle className="size-3.5 animate-spin text-soft" />}
            </span>
            <select value={tool} onChange={(e) => setTool(e.target.value)} className={`mt-2 font-normal ${input}`}>
              {choices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value="">{t("steam.noTool")}</option>
            </select>
          </label>
        )}
        <label className="block text-sm font-medium">
          {t("steam.options")}
          <input value={options} onChange={(e) => setOptions(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={t("steam.optional")} className={`mt-2 font-normal ${input}`} />
        </label>
        {!windows && <p className="text-sm text-soft">{t("steam.runnable")}</p>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={close}>{t("dialog.cancel")}</Button>
          <Button type="submit" tone="accent" disabled={!name.trim() || busy}>{t(look.data?.known ? "steam.again" : "steam.add")}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export const editLaunchOptions = (game: Game) => openDialog((close) => <OptionsDialog game={game} close={close} />);

/** Options de lancement d'un jeu. Rien ne s'enregistre tant que les actuelles ne sont pas lues. */
function OptionsDialog({ game, close }: { game: Game; close: () => void }) {
  const path = `games/${encodeURIComponent(game.id)}/options`;
  const current = useQuery({ queryKey: ["options", game.id], queryFn: () => api<{ options: string }>(path), gcTime: 0, staleTime: Infinity, retry: false, refetchOnWindowFocus: false });
  const [typed, setTyped] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = typed ?? current.data?.options ?? "";
  const changed = !!current.data && value.trim() !== current.data.options.trim();
  const problem = error || (current.isError ? errorText(errorCode(current.error)) : "");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api(path, { method: "PUT", json: { options: value.trim() } });
      notify(t("steam.optionsSaved"));
      close();
    } catch (e) {
      setError(errorText(errorCode(e)));
      setBusy(false);
    }
  };
  return (
    <Dialog title={t("steam.options")} subtitle={game.name} icon={Terminal} close={close}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed && !busy) void save();
        }}
      >
        {current.isPending ? (
          <p role="status" className="flex items-center gap-2 text-sm text-soft"><LoaderCircle className="size-4 animate-spin" /> {t("steam.reading")}</p>
        ) : current.data && (
          <>
            <textarea
              autoFocus rows={3} value={value} aria-label={t("steam.options")} placeholder={t("steam.optional")}
              onChange={(e) => setTyped(e.target.value.replace(/[\r\n]+/g, " "))}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
              maxLength={4000} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
              className={`resize-none font-mono ${input}`}
            />
            <p className="text-sm text-soft">{t("steam.optionsHelp")}</p>
          </>
        )}
        {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={close}>{t("dialog.cancel")}</Button>
          {current.isError ? (
            <Button tone="accent" disabled={current.isFetching} onClick={() => void current.refetch()}>{t("pane.retry")}</Button>
          ) : (
            <Button type="submit" tone="accent" disabled={!changed || busy}>{t("edit.save")}</Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

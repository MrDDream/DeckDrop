import { ImageUp, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, errorCode, type Game } from "./api";
import { client } from "./client";
import { Picture } from "./GamesPane";
import { errorText, t } from "./i18n";
import { link } from "./link";
import { Choice } from "./SettingsDialog";
import { Button, Dialog, notify, openDialog } from "./ui";

/** Jaquette d'un jeu. Steam l'enregistre lui-même : elle apparaît aussi dans sa bibliothèque. */
export const editCover = (game: Game) => openDialog((close) => <CoverDialog game={game} close={close} />);

const [WIDTH, HEIGHT] = [600, 900]; // format des jaquettes de Steam
const MAX = 600_000; // une ligne d'échange avec Steam est limitée

function draw(canvas: HTMLCanvasElement, picture: HTMLImageElement, whole: boolean) {
  const c = canvas.getContext("2d")!;
  const { naturalWidth: w, naturalHeight: h } = picture;
  const place = (scale: number) => c.drawImage(picture, (WIDTH - w * scale) / 2, (HEIGHT - h * scale) / 2, w * scale, h * scale);
  const fill = Math.max(WIDTH / w, HEIGHT / h);
  c.filter = "none";
  c.fillStyle = "#141517";
  c.fillRect(0, 0, WIDTH, HEIGHT);
  if (!whole) return place(fill);
  // Les bandes vides prennent les couleurs de l'image.
  c.filter = "blur(30px) brightness(0.6)";
  place(fill * 1.15);
  c.filter = "none";
  place(Math.min(WIDTH / w, HEIGHT / h));
}

async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  for (const quality of [0.92, 0.85, 0.75, 0.6, 0.4]) {
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (made && made.size <= MAX) return made;
  }
  throw new ApiError("too_large", 0);
}

function CoverDialog({ game, close }: { game: Game; close: () => void }) {
  const [picture, setPicture] = useState<HTMLImageElement>();
  const [framing, setFraming] = useState<"fill" | "whole">("fill");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => void (picture && draw(canvas.current!, picture, framing === "whole")), [picture, framing]);

  const choose = (file?: File) => {
    if (!file) return;
    setError("");
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      // Un SVG sans dimensions n'a pas de taille.
      if (image.naturalWidth && image.naturalHeight) setPicture(image);
      else setError(t("cover.unreadable"));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setError(t("cover.unreadable"));
    };
    image.src = url;
  };
  const route = `games/${encodeURIComponent(game.id)}/cover`;
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await client.invalidateQueries({ queryKey: ["games"] });
      notify(done);
      close();
    } catch (e) {
      setError(errorText(errorCode(e)));
      setBusy(false);
    }
  };
  const send = async () => {
    const body = await encode(canvas.current!);
    const answer = await fetch(link(route), { method: "PUT", body, headers: { "X-DeckDrop": "1" } }).catch(() => {
      throw new ApiError("unreachable", 0);
    });
    if (!answer.ok) throw new ApiError(String((await answer.json().catch(() => ({}))).error ?? "unknown"), answer.status);
  };
  return (
    <Dialog title={t("cover.title")} subtitle={game.name} icon={ImageUp} close={close}>
      <div
        className="mx-auto w-44"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          choose(e.dataTransfer.files[0]);
        }}
      >
        {picture ? <canvas ref={canvas} width={WIDTH} height={HEIGHT} aria-label={game.name} role="img" className="w-full rounded-2xl" /> : <Picture game={game} />}
      </div>
      <input ref={field} type="file" accept="image/*" hidden data-testid="cover-file" onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ""))} />
      <div className="mt-4 flex justify-center">
        <Button tone={picture ? "plain" : "accent"} disabled={busy} onClick={() => field.current!.click()}>{t(picture ? "cover.other" : "cover.choose")}</Button>
      </div>
      {picture ? (
        <div className="mt-4">
          <Choice label={t("cover.fit")} value={framing} options={[["fill", t("cover.fill")], ["whole", t("cover.whole")]]} onChange={setFraming} />
        </div>
      ) : (
        <p className="mt-4 text-center text-sm text-soft">{t("cover.help")}</p>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
        {busy && <LoaderCircle className="size-4 animate-spin text-soft" />}
        {picture ? (
          <>
            <Button onClick={close}>{t("dialog.cancel")}</Button>
            <Button tone="accent" disabled={busy} onClick={() => void run(send, t("cover.saved"))}>{t("cover.save")}</Button>
          </>
        ) : (
          <Button disabled={busy} onClick={() => void run(() => api(route, { method: "DELETE" }), t("cover.cleared"))}>{t("cover.reset")}</Button>
        )}
      </div>
    </Dialog>
  );
}

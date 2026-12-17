import { Minus, Plus } from "lucide-react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState } from "react";
import { formatPercent, t } from "./i18n";
import { IconButton } from "./ui";

GlobalWorkerOptions.workerSrc = worker;

const GAP = 12;
const MAX_PIXELS = 12_000_000; // au-delà, un téléphone refuse le dessin

/** Pages d'un PDF, dessinées à l'approche. Un téléphone n'a souvent pas de lecteur intégré. */
export default function Pdf({ data, fail }: { data: Uint8Array; fail: (why: string) => void }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [ratio, setRatio] = useState(Math.SQRT2);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false;
    // Les décodeurs sont en JavaScript : la page n'autorise pas WebAssembly.
    const task = getDocument({ data: data.slice(), useWasm: false, wasmUrl: new URL("pdf/", document.baseURI).href });
    task.promise
      .then(async (doc) => {
        const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 });
        if (gone) return;
        setRatio(height / width);
        setPdf(doc);
      })
      .catch((e: Error) => !gone && fail(t(e.name === "PasswordException" ? "preview.locked" : "preview.unsupported")));
    return () => {
      gone = true;
      void task.destroy();
    };
  }, [data]);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const wide = Math.min(900, width - 2 * GAP) * zoom;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div ref={box} tabIndex={0} autoFocus className="min-h-0 flex-1 overflow-auto outline-none">
        {pdf && width > 0 && Array.from({ length: pdf.numPages }, (_, i) => <Page key={i} pdf={pdf} number={i + 1} width={wide} ratio={ratio} />)}
      </div>
      <div className="flex items-center gap-1 border-t border-line px-3 py-1 text-xs tabular-nums text-soft">
        <span className="flex-1">{pdf && t("preview.pages", { n: pdf.numPages })}</span>
        <IconButton label={t("preview.zoomOut")} icon={Minus} disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)} />
        <span className="w-11 text-center">{formatPercent(zoom)}</span>
        <IconButton label={t("preview.zoomIn")} icon={Plus} disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)} />
      </div>
    </div>
  );
}

function Page({ pdf, number, width, ratio: expected }: { pdf: PDFDocumentProxy; number: number; width: number; ratio: number }) {
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(expected);
  const [drawn, setDrawn] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => setNear(e!.isIntersecting), { root: box.current!.parentElement, rootMargin: "100% 0px" });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!near || width <= 0) return;
    let stop = () => {};
    let gone = false;
    void pdf.getPage(number).then((page) => {
      if (gone) return;
      const size = page.getViewport({ scale: 1 });
      setRatio(size.height / size.width);
      const wanted = (width / size.width) * Math.min(devicePixelRatio, 2);
      const scale = Math.min(wanted, Math.sqrt(MAX_PIXELS / (size.width * size.height)));
      const viewport = page.getViewport({ scale });
      const target = canvas.current!;
      target.width = Math.floor(viewport.width);
      target.height = Math.floor(viewport.height);
      const task = page.render({ canvas: target, viewport });
      stop = () => task.cancel();
      task.promise.then(() => setDrawn(true), () => {}); // annulé : la page est sortie de l'écran
    }, () => {});
    return () => {
      gone = true;
      stop();
      setDrawn(false);
    };
  }, [near, pdf, number, width]);
  return (
    <div ref={box} className="mx-auto my-3 bg-white shadow-md" style={{ width, height: width * ratio }}>
      {near && <canvas ref={canvas} role="img" aria-label={t("preview.page", { n: number })} data-drawn={drawn || undefined} className="size-full" />}
    </div>
  );
}

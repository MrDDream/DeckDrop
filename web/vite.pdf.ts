import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

const parts = join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "wasm");

/** Décodeurs des PDF numérisés, demandés par pdf.js seulement quand il en a besoin. */
export const pdfParts = (): Plugin => ({
  name: "pdf-parts",
  generateBundle() {
    for (const name of ["jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js"]) {
      this.emitFile({ type: "asset", fileName: `pdf/${name}`, source: readFileSync(join(parts, name)) });
    }
  },
});

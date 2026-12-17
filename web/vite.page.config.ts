import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { pdfParts } from "./vite.pdf.ts";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Démo publique : la vraie interface, avec un faux Deck dans le navigateur du visiteur.
export default defineConfig({
  root: at("page"),
  base: "./",
  publicDir: false,
  plugins: [react(), tailwindcss(), pdfParts()],
  define: { __VERSION__: JSON.stringify(JSON.parse(readFileSync(at("../package.json"), "utf8")).version) },
  resolve: { alias: [{ find: /^\.\/link$/, replacement: at("page/link.ts") }] },
  build: { outDir: at("../docs/demo"), emptyOutDir: true, target: "es2022", assetsInlineLimit: 0 },
});

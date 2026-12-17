import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { pdfParts } from "./vite.pdf.ts";

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfParts()],
  build: {
    // Embarqué dans le binaire Go.
    outDir: "../backend/src/internal/webui/dist",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
  },
});

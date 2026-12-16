import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: at("demo"),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      plugin: at("../src/index.tsx"),
      "@decky/ui": at("demo/decky-ui.tsx"),
      "@decky/api": at("demo/decky-api.ts"),
    },
    // Sur le Deck, React vient de Steam ; ici, de l'interface web.
    dedupe: ["react", "react-dom"],
  },
  build: { outDir: at("../out/demo"), emptyOutDir: true },
});

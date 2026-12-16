// Affiche le vrai panneau du plugin (src/index.tsx) dans une imitation du menu Steam.
import { createRoot } from "react-dom/client";
// @ts-ignore résolu par vite.demo.config.ts
import plugin from "plugin";
import { DialogButton, Overlays } from "./decky-ui";
import { toaster } from "@decky/api";
import "./demo.css";

// Sur le Deck, cette demande ouvre la fenêtre d'installation de Decky.
(window as any).DeckyBackend = { call: async () => toaster.toast({ title: "Simulation", body: "Decky demanderait ici de confirmer la mise à jour." }) };

const { titleView, content } = plugin();

createRoot(document.getElementById("root")!).render(
  <div className="deck">
    <div className="home">
      <p className="badge">Simulation</p>
      <h1>DeckDrop sans Steam Deck</h1>
      <p>À droite, le panneau du plugin tel qu'il s'ouvrira dans le menu « … » du Deck. L'apparence exacte dépendra de Steam.</p>
      <p>Les boutons pilotent un vrai serveur DeckDrop, rempli de faux fichiers.</p>
    </div>
    <aside className="qam">
      <header className="title">
        {/* Même ligne que Decky : son bouton de retour, puis notre titre. */}
        <DialogButton aria-label="Retour" style={{ height: 28, width: 40, minWidth: 0, padding: "4px 12px" }}>←</DialogButton>
        {titleView}
      </header>
      {content}
    </aside>
    <Overlays />
  </div>,
);

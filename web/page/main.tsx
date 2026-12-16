import { createRoot } from "react-dom/client";
import "../src/index.css";
import { language, settings } from "../src/settings";
import { writeStorage } from "../src/store";
import { Bar } from "./Bar";
import { HOME, NAS, NAS_START } from "./disk";
import "./page.css";
import { installServer } from "./server";

// La page du projet transmet sa langue. Un choix fait ensuite dans la démo reste libre.
const wanted = new URLSearchParams(location.search).get("lang");
if (wanted) {
  if (wanted !== language()) writeStorage("reglages", { ...settings(), lang: wanted === "fr" ? "fr" : "en" });
  // Les réglages sont déjà lus : on repart avec le bon choix.
  location.replace(location.pathname);
} else {
  // Les fichiers repartent de zéro à chaque visite, donc les panneaux aussi.
  writeStorage("panneaux", {
    panes: [
      { id: 1, loc: { kind: "files", src: NAS, path: NAS_START } },
      { id: 2, loc: { kind: "files", src: "deck", path: `${HOME}/Downloads` } },
    ],
    active: 2,
  });
  history.replaceState(null, "");
  installServer();
  createRoot(document.getElementById("bar")!).render(<Bar />);
  await import("../src/main");
}

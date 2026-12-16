import { RotateCcw } from "lucide-react";
import { language, useSettings } from "../src/settings";

/** Rappelle que tout est fictif, et ramène au site. */
export function Bar() {
  useSettings();
  const fr = language() === "fr";
  const link = "shrink-0 rounded-full px-3 py-1 font-medium transition hover:bg-white/15";
  return (
    <aside aria-label={fr ? "Démo" : "Demo"} className="flex h-10 items-center gap-1 bg-[#222427] px-3 text-sm text-[#f1f2f4]">
      <p className="min-w-0 flex-1 truncate">
        <b>{fr ? "Démo" : "Demo"}</b>
        <span className="max-sm:hidden">{fr ? " : un faux Steam Deck dans ton navigateur. Rien n'est envoyé." : ": a made-up Steam Deck in your browser. Nothing is sent."}</span>
      </p>
      <button onClick={() => location.reload()} className={`flex items-center gap-1.5 ${link}`}>
        <RotateCcw className="size-3.5" /> {fr ? "Recommencer" : "Start over"}
      </button>
      <a href={fr ? "../fr/" : "../"} className={link}>{fr ? "Site" : "Website"}</a>
      <a href={fr ? "../fr/#install" : "../#install"} className="shrink-0 rounded-full bg-[#f1f2f4] px-3 py-1 font-semibold text-[#111214] transition hover:bg-white">{fr ? "Installer" : "Install"}</a>
    </aside>
  );
}

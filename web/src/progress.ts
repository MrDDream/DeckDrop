import { useEffect, useRef, useState } from "react";

/** Un transfert en cours ou qui vient de finir, vu comme un simple volume d'octets. */
export type Flow = { id: string; total: number; done: number; active: boolean; millis?: number };
export type Progress = { total: number; done: number; rate: number; seconds: number };

/**
 * Mesure tous les transferts d'une même série. Le calcul se fait ici : l'horloge du Deck
 * peut différer de celle de l'appareil.
 */
export function useProgress(flows: Flow[]): { moving: boolean; progress?: Progress } {
  const latest = useRef(flows);
  latest.current = flows;
  const moving = flows.some((f) => f.active);
  const [progress, setProgress] = useState<Progress>();
  const known = useRef(new Set<string>());

  // Fini avant d'avoir été vu en cours : on reprend la durée notée par le Deck.
  const quick = flows.filter((f) => !f.active && f.millis !== undefined && !known.current.has(f.id));
  const key = moving ? "" : quick.map((f) => f.id).join();
  useEffect(() => {
    if (!key) return;
    for (const f of quick) known.current.add(f.id);
    const done = quick.reduce((n, f) => n + f.done, 0);
    const seconds = quick.reduce((n, f) => n + f.millis!, 0) / 1000;
    setProgress({ total: done, done, rate: done / Math.max(seconds, 0.05), seconds });
  }, [key]);
  useEffect(() => {
    if (!moving) return;
    const seen = new Map<string, Flow & { from: number }>();
    const started = performance.now();
    let [time, moved, rate] = [started, 0, 0];
    const tick = (final: boolean) => {
      for (const f of latest.current) {
        const before = seen.get(f.id);
        if (f.active) known.current.add(f.id);
        // Un transfert déjà avancé à l'ouverture de la page ne compte pas dans la vitesse.
        if (before || f.active) seen.set(f.id, { ...f, from: before?.from ?? f.done });
      }
      const all = [...seen.values()];
      const sum = (pick: (f: (typeof all)[number]) => number) => all.reduce((n, f) => n + pick(f), 0);
      const now = performance.now();
      const fresh = sum((f) => Math.max(0, f.done - f.from));
      if (now > time) {
        const current = Math.max(0, fresh - moved) / ((now - time) / 1000);
        rate = rate ? rate * 0.8 + current * 0.2 : current;
      }
      [time, moved] = [now, fresh];
      const seconds = (now - started) / 1000;
      setProgress({ total: sum((f) => f.total), done: sum((f) => f.done), rate: final ? fresh / Math.max(seconds, 0.05) : rate, seconds });
    };
    tick(false);
    const timer = setInterval(tick, 500, false);
    return () => {
      clearInterval(timer);
      tick(true);
    };
  }, [moving]);
  return { moving, progress };
}

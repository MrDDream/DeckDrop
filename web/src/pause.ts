import { createStore } from "./store";

/** Pause commune à tous les envois de cette page. */
const store = createStore(false);
export const usePaused = store.use;
export const isPaused = store.get;

let turn = new AbortController();
let wake: (() => void)[] = [];

export function setPaused(on: boolean) {
  if (on === store.get()) return;
  store.set(on);
  if (on) return turn.abort(); // coupe la demande en cours, qui reprendra au même endroit
  turn = new AbortController();
  for (const go of wake.splice(0)) go();
}

/** Attend la fin de la pause, ou l'annulation. */
export async function resumed(signal: AbortSignal) {
  while (store.get() && !signal.aborted) {
    await new Promise<void>((resolve) => {
      wake.push(resolve);
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }
}

/** Signal d'un essai : il s'arrête à l'annulation comme à la pause. */
export function thisTurn(signal: AbortSignal): AbortSignal {
  const both = new AbortController();
  for (const s of [signal, turn.signal]) {
    if (s.aborted) both.abort();
    else s.addEventListener("abort", () => both.abort(), { once: true, signal: both.signal });
  }
  return both.signal;
}

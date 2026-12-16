import { useEffect, useState } from "react";

/** Petit état partagé : Steam affiche le titre, le panneau et les fenêtres séparément. */
export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<(v: T) => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      listeners.forEach((l) => l(next));
    },
    use() {
      const [current, setCurrent] = useState(() => value);
      useEffect(() => {
        const listen = (v: T) => setCurrent(() => v);
        listeners.add(listen);
        listen(value);
        return () => void listeners.delete(listen);
      }, []);
      return current;
    },
  };
}

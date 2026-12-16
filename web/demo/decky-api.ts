// Imitation de @decky/api : les appels passent par le pont de scripts/demo.mjs.
import { toast } from "./decky-ui";

export const definePlugin = <T>(f: T) => f;
export const toaster = { toast };

export const callable =
  () =>
  async (method: string, params = {}) => {
    const response = await fetch("call", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-DeckDrop-Demo": "1" },
      body: JSON.stringify({ method, params }),
    });
    const message = await response.json();
    if (message.error) throw new Error(message.error);
    return message.result;
  };

const events = new EventSource("events");

export function addEventListener(name: string, listener: (data: any) => void) {
  const wrapped = (e: MessageEvent) => listener(JSON.parse(e.data));
  events.addEventListener(name, wrapped);
  return wrapped;
}

export const removeEventListener = (name: string, listener: any) => events.removeEventListener(name, listener);

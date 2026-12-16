import { post, type HistoryEntry } from "./api";
import { client } from "./client";

/** Note un transfert fait par cette page. Le Deck note lui-même les siens. */
export function record(entry: Omit<HistoryEntry, "ended">) {
  void post("history", entry).then(
    () => client.invalidateQueries({ queryKey: ["history"] }),
    () => {}, // l'historique est un confort : un échec n'a pas à déranger
  );
}

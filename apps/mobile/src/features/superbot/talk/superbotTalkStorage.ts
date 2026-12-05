import type { RealtimeConversationStorage } from "@t3tools/client-runtime/voice-conversation";
import { Directory, File, Paths } from "expo-file-system";

/**
 * A small synchronous key/value store on disk for Talk state that must survive reconnects and app
 * restarts: the turn ledger and the live transcript, both keyed to the Superbot thread. Reads are
 * cached; a failing disk degrades to memory instead of breaking Talk.
 */
export function createFileTalkStorage(folder = "superbot-talk"): RealtimeConversationStorage {
  const cache = new Map<string, string | null>();
  const fileFor = (key: string) =>
    new File(new Directory(Paths.document, folder), `${key.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`);
  return {
    getItem(key) {
      if (cache.has(key)) return cache.get(key) ?? null;
      let value: string | null = null;
      try {
        const file = fileFor(key);
        value = file.exists ? file.textSync() : null;
      } catch {
        value = null;
      }
      cache.set(key, value);
      return value;
    },
    setItem(key, value) {
      cache.set(key, value);
      try {
        const directory = new Directory(Paths.document, folder);
        if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
        const file = fileFor(key);
        if (!file.exists) file.create({ intermediates: true, overwrite: true });
        file.writeSync(value);
      } catch {
        // Memory still holds the value for this app session.
      }
    },
  };
}

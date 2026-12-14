// Where Tavora listens for the plugin: stream-deck-link.json in Tavora's data folder, which Tavora writes while Stream
// Deck is on in its settings (apps/desktop/src/main/stream-deck-pipe.ts) and removes when it is turned off. When Tavora
// quits it leaves the file, so a key can start Tavora from the program path in it.
import { readFile } from "node:fs/promises";
import path from "node:path";

export interface Link {
  /** The named pipe, `\\.\pipe\tavora-stream-deck-…`. */
  pipe: string;
  /** The key the plugin says first, 64 hex digits. */
  key: string;
  protocol: number;
  /** Tavora's program, to start it. */
  app: string;
}

/** Tavora's data folder: the installed Tavora's, or a development Tavora's for a development build of the plugin. */
export function linkFile(env: NodeJS.ProcessEnv, development: boolean): string {
  // Only a development build takes another place (tests, a Tavora with its own data folder).
  if (development && env.TAVORA_STREAM_DECK_LINK) return env.TAVORA_STREAM_DECK_LINK;
  return path.join(env.APPDATA ?? "", "@tavora", development ? "desktop-dev" : "desktop", "stream-deck-link.json");
}

const PIPE = /^\\\\\.\\pipe\\tavora-stream-deck-[0-9a-f]{1,64}$/;

/** The link Tavora wrote, or null when there is none (Stream Deck is off in Tavora) or it isn't one. */
export async function readLink(file: string): Promise<Link | null> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const link = value as Record<string, unknown>;
  if (typeof link.pipe !== "string" || !PIPE.test(link.pipe)) return null;
  if (typeof link.key !== "string" || !/^[0-9a-f]{64}$/.test(link.key)) return null;
  if (!Number.isInteger(link.protocol) || typeof link.app !== "string" || link.app.length > 1024) return null;
  return { pipe: link.pipe, key: link.key, protocol: link.protocol as number, app: link.app };
}

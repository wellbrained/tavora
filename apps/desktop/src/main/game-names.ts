// The names the catalog gives games, kept on this PC in game-names.json. A module's manifest has only its games' ids, and
// the built-in list names just some of them: with these, an installed module still shows its games by name, and the
// search finds it by them, after a restart, offline or with Online features off. Every list from the catalog is the
// whole catalog, so the file says nothing about which modules or games this user has.
import { writeFileAtomic } from "./fsutil";
import { readJsonOrSetAside } from "./json";
import { isLearnableGameId, type ListedGame } from "./workspace-game";

/** Names kept; the last listing's come first, so the ones no longer listed go first. */
export const MAX_GAME_NAMES = 5000;
/** As long as the catalog's own names may be (catalog-client.ts). */
const MAX_NAME_LENGTH = 100;

function isName(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && value.length <= MAX_NAME_LENGTH;
}

export class GameNames {
  private names = new Map<string, string>();
  /** The last write; the next one waits for it, so an older list never lands over a newer one. */
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  /** Reads the kept names; one a listing gave meanwhile stays. Never rejects: without the file, games go by the other names. */
  async load(): Promise<void> {
    const saved = await readJsonOrSetAside<unknown>(this.file).catch(() => null);
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return;
    const kept = Object.entries(saved).filter((entry): entry is [string, string] => isLearnableGameId(entry[0]) && isName(entry[1]));
    this.names = new Map([...this.names, ...kept.filter(([id]) => !this.names.has(id))].slice(0, MAX_GAME_NAMES));
  }

  /** A game's name as the catalog last gave it, or undefined. */
  name(id: string): string | undefined {
    return this.names.get(id);
  }

  /** Keeps the names of a listing's games; one it can't name keeps the name it had. Whether anything changed. */
  keep(games: readonly ListedGame[]): boolean {
    const listed = new Map<string, string>();
    for (const { id, name } of games) if (isLearnableGameId(id) && isName(name)) listed.set(id, name);
    const next = new Map([...listed, ...[...this.names].filter(([id]) => !listed.has(id))].slice(0, MAX_GAME_NAMES));
    const changed = next.size !== this.names.size || [...next].some(([id, name]) => this.names.get(id) !== name);
    this.names = next;
    if (changed) {
      const text = JSON.stringify(Object.fromEntries(next));
      this.saving = this.saving.then(() => writeFileAtomic(this.file, text)).catch(() => undefined);
    }
    return changed;
  }

  /** Resolves once everything kept so far is written. */
  saved(): Promise<void> {
    return this.saving;
  }
}

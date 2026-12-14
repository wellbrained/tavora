// The Tavora keys showing now, and what the plugin tells Tavora about them. Each key has an id of the plugin's own in its
// settings (Stream Deck's `context` can change between runs); a key without one gets one when it first shows, and Tavora
// may hand a copied key a new one (`new-id`). A key inside a multi action has no place on a device: Tavora can't set it
// up, so it isn't told about it.
import { randomUUID } from "node:crypto";
import { MAX_KEYS, type DeckKey } from "../../../apps/desktop/src/shared/stream-deck-protocol";

/** A key id as the protocol takes it: 16 letters and digits. */
export const newKeyId = (): string => randomUUID().replace(/-/g, "").slice(0, 16);
const isKeyId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);

/** A key's settings as Elgato's app keeps them (copied with the key); `id` is the key's id. */
export type KeySettings = { readonly [field: string]: unknown };

export class KeyBook {
  private readonly shown = new Map<string, DeckKey>();

  /**
   * A key showed. Answers what Tavora is told, and whether the key's settings need the id written (a new key, or one
   * whose settings had none); null for a key Tavora can't place (in a multi action, or too many).
   */
  appear(context: string, settings: KeySettings, device: string, coordinates: { column: number; row: number } | undefined): { key: DeckKey; write: boolean } | null {
    if (!coordinates || (!this.shown.has(context) && this.shown.size >= MAX_KEYS)) return null;
    const write = !isKeyId(settings.id);
    const id = isKeyId(settings.id) ? settings.id : newKeyId();
    const key: DeckKey = { context, id, device, column: coordinates.column, row: coordinates.row };
    this.shown.set(context, key);
    return { key, write };
  }

  disappear(context: string): boolean {
    return this.shown.delete(context);
  }

  /** Tavora gave a copied key an id of its own. */
  renamed(context: string, id: string): DeckKey | null {
    const key = this.shown.get(context);
    if (!key) return null;
    key.id = id;
    return key;
  }

  get(context: string): DeckKey | undefined {
    return this.shown.get(context);
  }

  all(): DeckKey[] {
    return [...this.shown.values()];
  }
}

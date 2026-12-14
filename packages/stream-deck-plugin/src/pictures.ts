// The pictures a key shows while Tavora can't draw it (controller.ts OfflineFace). Until they are drawn in the key
// pack's look (apps/docs/scripts/stream-deck-keys.mjs), a key keeps the manifest's picture.
import type { OfflineFace } from "./controller";

export function offlinePicture(_face: OfflineFace, _language: "en" | "de"): string | undefined {
  return undefined;
}

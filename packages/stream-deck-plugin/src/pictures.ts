// The pictures a key shows while Tavora can't draw it (controller.ts OfflineFace), made from Tavora's own key painter
// by scripts/make-art.mjs, so they look like the keys Tavora draws.
import type { OfflineFace } from "./controller";
import { OFFLINE } from "./pictures.generated";

export function offlinePicture(face: OfflineFace, language: "en" | "de"): string {
  return OFFLINE[language][face];
}

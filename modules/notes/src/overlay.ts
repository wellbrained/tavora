// The page Tavora shows over the game while the in-game layer is closed and the note is kept on screen. It has no
// bridge: it draws what the panel passed to panel.setLive (watchOverlay), read-only, from the top of the note. What
// doesn't fit the frame is cut off; it never scrolls, so nothing moves over the game.
import { watchOverlay } from "@tavora/sdk";
import { drawNote, styleNote } from "./liveNote";
import { readLiveNote } from "./overGame";
import "./fonts.css";
import "./note-content.css";
import "./overlay.css";

const plate = document.getElementById("note")!;
const content = plate.querySelector<HTMLElement>(".note-content")!;

watchOverlay((next) => {
  const note = readLiveNote(next);
  if (!note || note.blocks.length === 0) {
    plate.hidden = true;
    content.replaceChildren();
    return;
  }
  styleNote(plate, note);
  drawNote(content, note.blocks);
  plate.hidden = false;
});

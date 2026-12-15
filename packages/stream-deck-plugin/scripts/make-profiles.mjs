// Makes the plugin's ready-made profiles (approved by Nik from the previews, 2026-12-15): one per Stream Deck size, each
// with a main page (Open Tavora, Overlays, In game, the Clock & Counter folder, then keys to set up in Tavora) and the
// folder's page (Stream Deck's Back key, then keys to set up).
//
// The files follow Elgato's own bundled profiles (the Stream Deck app's DefaultProfiles and its plugins' profiles):
// a zip of `<UUID>.sdProfile/manifest.json` and one folder per page under `Profiles/`, format "2.0", which the app
// moves to its newer format when it installs them. Everything in them is fixed (ids come from the names), so the same
// input always gives the same bytes and a test can check the committed files.
//
//   node packages/stream-deck-plugin/scripts/make-profiles.mjs
//
// The folder key's picture (art/folder-clock.png) comes from make-art.mjs --png.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));

export const PLUGIN = "app.mytavora.tavora";
/** The ready-made keys' ids (READY_KEYS in apps/desktop/src/shared/stream-deck-protocol.ts; a test checks they match). */
export const READY = { overlays: "tavora-overlays", inGame: "tavora-in-game" };

/** One profile per size. `type` is Elgato's device type, `model` the device model Elgato's own default profiles name. */
export const DEVICES = [
  { type: 0, name: "profiles/Tavora 15", model: "20GAA9902", columns: 5, rows: 3 },
  { type: 1, name: "profiles/Tavora 6", model: "20GAI9901", columns: 3, rows: 2 },
  { type: 2, name: "profiles/Tavora 32", model: "20GAT9902", columns: 8, rows: 4 },
  { type: 9, name: "profiles/Tavora 8", model: "20GBJ9901", columns: 4, rows: 2 },
];

/** A fixed UUID from a name (shaped like a version 5 one). */
export function uuidOf(name) {
  const hex = createHash("sha1").update(`tavora-stream-deck/${name}`).digest("hex").slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const text = hex.join("");
  return `${text.slice(0, 8)}-${text.slice(8, 12)}-${text.slice(12, 16)}-${text.slice(16, 20)}-${text.slice(20)}`;
}

/** How Elgato names a page's folder (and a picture): the UUID's bytes in base32 with its own letters (no U), then Z. */
const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTVW";
export function folderOf(uuid) {
  const bits = [...Buffer.from(uuid.replace(/-/g, ""), "hex")].map((byte) => byte.toString(2).padStart(8, "0")).join("").padEnd(130, "0");
  let name = "";
  for (let at = 0; at < 130; at += 5) name += LETTERS[parseInt(bits.slice(at, at + 5), 2)];
  return `${name}Z`;
}

const tavoraKey = (actionId, settings) => ({ ActionID: actionId, LinkedTitle: true, Name: "Tavora key", Settings: settings, State: 0, States: [{}], UUID: `${PLUGIN}.key` });

/** A profile's files, by path inside the zip. */
export function profileFiles(device, folderPicture) {
  const id = (what) => uuidOf(`${device.name}/${what}`);
  const main = id("main");
  const folder = id("folder");
  const picture = folderOf(id("folder-picture"));
  // Every spot, row by row, as Elgato names them ("column,row").
  const spots = Array.from({ length: device.columns * device.rows }, (_, spot) => `${spot % device.columns},${Math.floor(spot / device.columns)}`);

  const mainActions = {};
  const [open, overlays, inGame, folderKey, ...rest] = spots;
  mainActions[open] = { ActionID: id("open"), LinkedTitle: true, Name: "Open Tavora", Settings: {}, State: 0, States: [{}], UUID: `${PLUGIN}.open` };
  mainActions[overlays] = tavoraKey(id("overlays"), { id: READY.overlays });
  mainActions[inGame] = tavoraKey(id("in-game"), { id: READY.inGame });
  mainActions[folderKey] = {
    ActionID: id("folder-key"),
    LinkedTitle: true,
    Name: "Create Folder",
    Settings: { ProfileUUID: folder },
    State: 0,
    States: [{ Image: `Images/${picture}.png`, ShowTitle: false, Title: "" }],
    UUID: "com.elgato.streamdeck.profile.openchild",
  };
  for (const spot of rest) mainActions[spot] = tavoraKey(id(`main ${spot}`), {});

  const [back, ...inside] = spots;
  const folderActions = { [back]: { ActionID: id("back"), LinkedTitle: true, Name: "Parent Folder", Settings: {}, State: 0, States: [{}], UUID: "com.elgato.streamdeck.profile.backtoparent" } };
  for (const spot of inside) folderActions[spot] = tavoraKey(id(`folder ${spot}`), {});

  const page = (actions) => JSON.stringify({ Controllers: [{ Actions: actions, Type: "Keypad" }], Icon: "", Name: "" });
  const root = `${id("profile").toUpperCase()}.sdProfile`;
  return {
    [`${root}/`]: null,
    [`${root}/Images/`]: null,
    [`${root}/manifest.json`]: JSON.stringify({
      Device: { Model: device.model, UUID: "" },
      InstalledByPluginUUID: PLUGIN,
      Name: "Tavora",
      Pages: { Current: main, Pages: [main] },
      PreconfiguredName: device.name,
      Version: "2.0",
    }),
    [`${root}/Profiles/`]: null,
    [`${root}/Profiles/${folderOf(main)}/`]: null,
    [`${root}/Profiles/${folderOf(main)}/Images/`]: null,
    [`${root}/Profiles/${folderOf(main)}/Images/${picture}.png`]: folderPicture,
    [`${root}/Profiles/${folderOf(main)}/manifest.json`]: page(mainActions),
    [`${root}/Profiles/${folderOf(folder)}/`]: null,
    [`${root}/Profiles/${folderOf(folder)}/Images/`]: null,
    [`${root}/Profiles/${folderOf(folder)}/manifest.json`]: page(folderActions),
  };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A zip of the files as they are (stored, not packed), dated 1980-01-01, so the same files give the same bytes. */
export function zip(files) {
  const DOS_DATE = (0 << 9) | (1 << 5) | 1;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = content === null ? Buffer.alloc(0) : Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(name.endsWith("/") ? 0x10 : 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8);
  end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** The profile files, by their path in the plugin. */
export function makeProfiles(folderPicture = readFileSync(here("art/folder-clock.png"))) {
  return Object.fromEntries(DEVICES.map((device) => [`static/${device.name}.streamDeckProfile`, zip(profileFiles(device, folderPicture))]));
}

/** Writes the profile files; answers how many. */
export function writeProfiles() {
  const profiles = Object.entries(makeProfiles());
  for (const [file, bytes] of profiles) {
    mkdirSync(path.dirname(here(file)), { recursive: true });
    writeFileSync(here(file), bytes);
  }
  return profiles.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(`Wrote ${writeProfiles()} profiles.`);

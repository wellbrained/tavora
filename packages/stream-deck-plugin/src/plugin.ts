// The plugin's entry: Elgato's SDK on one side, the Controller (controller.ts) on the other. Two actions:
// - the Tavora key, which Tavora sets up and draws (its property inspector only says to set it up in Tavora);
// - Open Tavora, the flame of the ready-made profiles.
import streamDeck, { SingletonAction, type KeyDownEvent, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";
import { MAX_DEVICES, type DeckDevice } from "../../../apps/desktop/src/shared/stream-deck-protocol";
import { Bridge } from "./bridge";
import { Controller, type KeyHandle } from "./controller";
import { startTavora } from "./launch";
import { linkFile } from "./link";
import { offlinePicture } from "./pictures";
import { ProfileSwitch } from "./profiles";

/** Set by build.mjs: the plugin's version, and whether this is a development build (it looks for a development Tavora). */
declare const PLUGIN_VERSION: string;
declare const DEVELOPMENT: boolean;

export const PLUGIN_UUID = "app.mytavora.tavora";

/** The keys Elgato's app shows now, by context, so the controller can draw on them. */
const shown = new Map<string, KeyDownEvent["action"]>();
const language = () => (streamDeck.info.application.language === "de" ? "de" : "en");

function handle(context: string): KeyHandle | undefined {
  const key = shown.get(context);
  if (!key) return undefined;
  return {
    setImage: (svg) => void key.setImage(svg === undefined ? undefined : `data:image/svg+xml,${encodeURIComponent(svg)}`).catch(() => {}),
    showAlert: () => void key.showAlert().catch(() => {}),
    // Only the id changes: whatever else a key's settings hold stays.
    setId: (id) => void key.getSettings().then((settings) => key.setSettings({ ...settings, id })).catch(() => {}),
  };
}

/** The devices Tavora can show: connected ones first, at most as many and as big as the protocol takes. */
function devices(): DeckDevice[] {
  return [...streamDeck.devices]
    .filter((device) => device.id.length > 0 && device.id.length <= 128 && device.size.columns <= 16 && device.size.rows <= 16)
    .sort((a, b) => Number(b.isConnected) - Number(a.isConnected))
    .slice(0, MAX_DEVICES)
    .map((device) => ({ id: device.id, name: device.name.slice(0, 200), type: device.type, columns: device.size.columns, rows: device.size.rows, connected: device.isConnected }));
}

const profiles = new ProfileSwitch({
  devices: () => [...streamDeck.devices].filter((device) => device.isConnected).map((device) => ({ id: device.id, type: device.type })),
  switchTo: (device, profile) => streamDeck.profiles.switchToProfile(device, profile),
});

let controller: Controller;
const bridge = new Bridge({
  linkFile: linkFile(process.env, DEVELOPMENT),
  version: PLUGIN_VERSION,
  language,
  status: (status) => controller.statusChanged(status),
  message: (message) => controller.heard(message),
});
controller = new Controller(
  {
    key: handle,
    devices,
    startTavora: (app) => startTavora(app),
    openUrl: (url) => void streamDeck.system.openUrl(url).catch(() => {}),
    offlinePicture: (face) => offlinePicture(face, language()),
    showProfile: (on) => void profiles.show(on),
    useProfile: (device) => void profiles.use(device),
  },
  bridge,
);

class TavoraKey extends SingletonAction {
  override readonly manifestId = `${PLUGIN_UUID}.key`;

  override onWillAppear(ev: WillAppearEvent): void {
    if (!ev.action.isKey()) return;
    shown.set(ev.action.id, ev.action);
    controller.keyAppeared(ev.action.id, ev.payload.settings, ev.action.device.id, ev.action.isInMultiAction() ? undefined : ev.action.coordinates);
  }

  override onWillDisappear(ev: WillDisappearEvent): void {
    shown.delete(ev.action.id);
    controller.keyDisappeared(ev.action.id);
  }

  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    if (!shown.has(ev.action.id)) shown.set(ev.action.id, ev.action);
    await controller.keyPressed(ev.action.id);
  }
}

class OpenTavora extends SingletonAction {
  override readonly manifestId = `${PLUGIN_UUID}.open`;

  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    if (bridge.send({ t: "show" })) return;
    if (!(await startTavora(bridge.app))) await ev.action.showAlert().catch(() => {});
  }
}

streamDeck.actions.registerAction(new TavoraKey());
streamDeck.actions.registerAction(new OpenTavora());
for (const event of [streamDeck.devices.onDeviceDidConnect, streamDeck.devices.onDeviceDidDisconnect, streamDeck.devices.onDeviceDidChange]) {
  event.call(streamDeck.devices, () => {
    controller.devicesChanged();
    void profiles.devicesChanged();
  });
}
streamDeck.system.onSystemDidWakeUp(() => bridge.wake());
void streamDeck.connect().then(() => bridge.start());

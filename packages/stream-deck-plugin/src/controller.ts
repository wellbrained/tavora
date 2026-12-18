// What the plugin does, apart from Elgato's SDK (plugin.ts wires it to the SDK): tells Tavora which keys show and are
// pressed, shows the pictures Tavora draws, and, while there is no Tavora to talk to, shows on every key why and acts on
// a press itself (starts Tavora, or opens the guide for updating the plugin).
import type { DeckDevice, TavoraMessage } from "../../../apps/desktop/src/shared/stream-deck-protocol";
import type { Bridge, BridgeStatus } from "./bridge";
import { KeyBook, type KeySettings } from "./keys";

/** What a key shows while Tavora can't draw it. */
export type OfflineFace = "closed" | "turn-on" | "update-tavora" | "update-plugin";

/** A key as Elgato's app lets the plugin change it. */
export interface KeyHandle {
  /** An SVG document, or undefined for the manifest's picture. */
  setImage(svg: string | undefined): void;
  showAlert(): void;
  /** Writes the key's id into its settings, so it stays with the key. */
  setId(id: string): void;
}

export interface ControllerHost {
  key(context: string): KeyHandle | undefined;
  devices(): DeckDevice[];
  /** Starts Tavora; false when there is no program to start. */
  startTavora(app: string | null): Promise<boolean>;
  openUrl(url: string): void;
  /** The picture for a key while Tavora can't draw it, in the language of Elgato's app. */
  offlinePicture(face: OfflineFace): string | undefined;
  /** Shows the Tavora profile (a game runs), or the profile before. */
  showProfile?(on: boolean): void;
  /** Switches one device to its ready-made Tavora profile for good (the user asked in Tavora's Settings). */
  useProfile?(device: string): void;
}

/** Where updating the plugin is explained. */
export const UPDATE_PLUGIN_URL = "https://docs.mytavora.app/guide/stream-deck";

/** How long the line to Tavora can be gone before the user's own profile comes back. */
export const PROFILE_GRACE_MS = 10_000;

const FACES: Record<Exclude<BridgeStatus, "connected" | "starting">, OfflineFace> = {
  off: "turn-on",
  closed: "closed",
  "update-tavora": "update-tavora",
  "update-plugin": "update-plugin",
};

export class Controller {
  readonly keys = new KeyBook();
  /** Waits for Tavora to come back before the user's own profile does. */
  private grace: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly host: ControllerHost,
    private readonly bridge: Pick<Bridge, "send" | "status" | "app" | "wake">,
  ) {}

  /** The line to Tavora changed: connected, it hears what shows now; otherwise every key says why it can't act. */
  statusChanged(status: BridgeStatus): void {
    if (status === "connected") {
      // Back in time: the profile stays as it is.
      this.stopGrace();
      this.bridge.send({ t: "devices", devices: this.host.devices() });
      for (const key of this.keys.all()) this.bridge.send({ t: "appear", key });
      return;
    }
    if (status === "starting") return;
    // No Tavora to say the game ended: the user's own profile comes back, unless Tavora is back first (it restarts, the
    // line drops for a moment).
    this.startGrace();
    for (const key of this.keys.all()) this.host.key(key.context)?.setImage(this.host.offlinePicture(FACES[status]));
  }

  private startGrace(): void {
    if (this.grace) return;
    this.grace = setTimeout(() => {
      this.grace = null;
      this.host.showProfile?.(false);
    }, PROFILE_GRACE_MS);
    this.grace.unref?.();
  }

  private stopGrace(): void {
    if (this.grace) clearTimeout(this.grace);
    this.grace = null;
  }

  devicesChanged(): void {
    this.bridge.send({ t: "devices", devices: this.host.devices() });
  }

  keyAppeared(context: string, settings: KeySettings, device: string, coordinates: { column: number; row: number } | undefined): void {
    const seen = this.keys.appear(context, settings, device, coordinates);
    if (!seen) return;
    if (seen.write) this.host.key(context)?.setId(seen.key.id);
    const status = this.bridge.status;
    if (status === "connected") this.bridge.send({ t: "appear", key: seen.key });
    else if (status !== "starting") this.host.key(context)?.setImage(this.host.offlinePicture(FACES[status]));
  }

  keyDisappeared(context: string): void {
    if (this.keys.disappear(context)) this.bridge.send({ t: "disappear", context });
  }

  async keyPressed(context: string): Promise<void> {
    if (this.bridge.status === "connected" && this.keys.get(context)) {
      this.bridge.send({ t: "press", context });
      return;
    }
    // A key in a multi action, or Tavora isn't there to ask: the plugin answers itself.
    if (!this.keys.get(context)) return this.host.key(context)?.showAlert();
    await this.offlinePress(context);
  }

  private async offlinePress(context: string): Promise<void> {
    this.bridge.wake();
    if (this.bridge.status === "update-plugin") return this.host.openUrl(UPDATE_PLUGIN_URL);
    // Closed, off or too old: Tavora comes up (a running one comes to the front), where it can be turned on or updated.
    if (!(await this.host.startTavora(this.bridge.app))) this.host.key(context)?.showAlert();
  }

  /** What Tavora said. */
  heard(message: Exclude<TavoraMessage, { t: "welcome" | "refused" }>): void {
    switch (message.t) {
      case "picture":
        if (this.keys.get(message.context)) this.host.key(message.context)?.setImage(message.svg);
        return;
      case "alert":
        this.host.key(message.context)?.showAlert();
        return;
      case "new-id":
        if (this.keys.renamed(message.context, message.id)) this.host.key(message.context)?.setId(message.id);
        return;
      case "profile":
        this.host.showProfile?.(message.show);
        return;
      case "use-profile":
        this.host.useProfile?.(message.device);
        return;
    }
  }
}

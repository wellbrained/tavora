// The ready-made Tavora profiles (decided with Nik 2026-12-14/15): one per device size, shipped in the plugin and listed
// in its manifest. The Tavora profile shows while a game runs, when the user wants it (Tavora's "Tavora profile in
// games"; Tavora sends `profile`), and the profile before comes back after.

/** The profile for each of Elgato's device types (the manifest's Profiles[].Name, as switchToProfile takes it). */
export const PROFILES: Record<number, string> = {
  0: "profiles/Tavora 15",
  1: "profiles/Tavora 6",
  2: "profiles/Tavora 32",
  9: "profiles/Tavora 8",
};

export interface ProfileHost {
  /** The connected devices. */
  devices(): { id: string; type: number }[];
  /** Elgato's switchToProfile: a bundled profile by name, or (no name) back to the one before. */
  switchTo(device: string, profile?: string): Promise<void>;
}

/**
 * Switches devices to the Tavora profile and back, remembering which it switched. Every change runs after the one
 * before (one queue), and each run does what is wanted by then, so a quick on and off can't leave a device behind.
 */
export class ProfileSwitch {
  private readonly switched = new Set<string>();
  private wanted = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly host: ProfileHost) {}

  /** Shows the Tavora profile on every device that has one, or puts back the profile before on those it switched. */
  show(on: boolean): Promise<void> {
    this.wanted = on;
    return this.run();
  }

  /** A device came or went: one that comes while the Tavora profile shows gets it too; one that left is forgotten. */
  devicesChanged(): Promise<void> {
    const connected = new Set(this.host.devices().map((device) => device.id));
    for (const device of this.switched) if (!connected.has(device)) this.switched.delete(device);
    return this.run();
  }

  private run(): Promise<void> {
    this.queue = this.queue.then(() => this.settle());
    return this.queue;
  }

  private async settle(): Promise<void> {
    if (this.wanted) {
      for (const device of this.host.devices()) {
        const profile = PROFILES[device.type];
        if (!profile || this.switched.has(device.id)) continue;
        this.switched.add(device.id);
        // The profile isn't installed (the user said no when Stream Deck asked): this device stays as it is.
        await this.host.switchTo(device.id, profile).catch(() => this.switched.delete(device.id));
      }
      return;
    }
    for (const device of [...this.switched]) {
      this.switched.delete(device);
      await this.host.switchTo(device).catch(() => {});
    }
  }
}

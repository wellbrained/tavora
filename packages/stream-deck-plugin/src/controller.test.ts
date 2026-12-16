import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginMessage } from "../../../apps/desktop/src/shared/stream-deck-protocol";
import type { BridgeStatus } from "./bridge";
import { Controller, PROFILE_GRACE_MS, UPDATE_PLUGIN_URL, type OfflineFace } from "./controller";

function setup(status: BridgeStatus = "connected", canStart = true) {
  const sent: PluginMessage[] = [];
  const log: string[] = [];
  const bridge = {
    status,
    app: "C:/T/Tavora.exe" as string | null,
    send: (message: PluginMessage) => {
      if (bridge.status !== "connected") return false;
      sent.push(message);
      return true;
    },
    wake: () => void log.push("wake"),
  };
  const controller = new Controller(
    {
      key: (context) => ({
        setImage: (svg) => void log.push(`${context} image ${svg ?? "default"}`),
        showAlert: () => void log.push(`${context} alert`),
        setId: (id) => void log.push(`${context} id ${id}`),
      }),
      devices: () => [{ id: "dev", name: "Stream Deck", type: 0, columns: 5, rows: 3, connected: true }],
      startTavora: async (app) => {
        log.push(`start ${app}`);
        return canStart;
      },
      openUrl: (url) => void log.push(`open ${url}`),
      offlinePicture: (face: OfflineFace) => `<${face}/>`,
      showProfile: (on: boolean) => void log.push(`profile ${on}`),
    },
    bridge,
  );
  return { controller, bridge, sent, log };
}

describe("the plugin's keys", () => {
  it("gives a new key an id, keeps it in its settings and tells Tavora", () => {
    const { controller, sent, log } = setup();
    controller.keyAppeared("c1", {}, "dev", { column: 2, row: 1 });
    const id = (sent[0] as Extract<PluginMessage, { t: "appear" }>).key.id;
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(log).toEqual([`c1 id ${id}`]);
    controller.keyAppeared("c2", { id: "kept" }, "dev", { column: 0, row: 0 });
    expect(sent[1]).toEqual({ t: "appear", key: { context: "c2", id: "kept", device: "dev", column: 0, row: 0 } });
    expect(log).toHaveLength(1);
  });

  it("leaves out a key in a multi action, which alerts when pressed", async () => {
    const { controller, sent, log } = setup();
    controller.keyAppeared("c1", {}, "dev", undefined);
    await controller.keyPressed("c1");
    expect(sent).toEqual([]);
    expect(log).toEqual(["c1 alert"]);
  });

  it("leaves keys alone until the bridge has looked", () => {
    const { controller, log } = setup("starting");
    controller.keyAppeared("c1", { id: "a" }, "dev", { column: 0, row: 0 });
    controller.statusChanged("starting");
    expect(log).toEqual([]);
  });

  it("tells Tavora what shows once connected", () => {
    const { controller, bridge, sent, log } = setup("closed");
    controller.keyAppeared("c1", { id: "a" }, "dev", { column: 0, row: 0 });
    expect(log).toEqual(["c1 image <closed/>"]);
    bridge.status = "connected";
    controller.statusChanged("connected");
    expect(sent).toEqual([
      { t: "devices", devices: [{ id: "dev", name: "Stream Deck", type: 0, columns: 5, rows: 3, connected: true }] },
      { t: "appear", key: { context: "c1", id: "a", device: "dev", column: 0, row: 0 } },
    ]);
  });

  describe("the Tavora profile", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it("passes on whether to show it, and goes back once Tavora has been gone for a while", () => {
      const { controller, bridge, log } = setup();
      controller.heard({ t: "profile", show: true });
      bridge.status = "closed";
      controller.statusChanged("closed");
      vi.advanceTimersByTime(PROFILE_GRACE_MS - 1);
      expect(log).toEqual(["profile true"]);
      vi.advanceTimersByTime(1);
      expect(log).toEqual(["profile true", "profile false"]);
    });

    it("stays when Tavora comes back in time, however often the line drops", () => {
      const { controller, bridge, log } = setup();
      controller.heard({ t: "profile", show: true });
      for (let drop = 0; drop < 3; drop++) {
        bridge.status = "closed";
        controller.statusChanged("closed");
        vi.advanceTimersByTime(PROFILE_GRACE_MS - 1);
        bridge.status = "starting";
        controller.statusChanged("starting");
        bridge.status = "connected";
        controller.statusChanged("connected");
      }
      vi.advanceTimersByTime(PROFILE_GRACE_MS * 3);
      expect(log).toEqual(["profile true"]);
    });

    it("counts the wait from the first drop, not from every status in a row", () => {
      const { controller, bridge, log } = setup();
      bridge.status = "closed";
      controller.statusChanged("closed");
      vi.advanceTimersByTime(PROFILE_GRACE_MS - 1);
      controller.statusChanged("closed");
      vi.advanceTimersByTime(1);
      expect(log).toEqual(["profile false"]);
    });
  });

  it("shows on every key why Tavora can't draw it", () => {
    const { controller, bridge, log } = setup();
    controller.keyAppeared("c1", { id: "a" }, "dev", { column: 0, row: 0 });
    controller.keyAppeared("c2", { id: "b" }, "dev", { column: 1, row: 0 });
    for (const [status, face] of [["off", "turn-on"], ["closed", "closed"], ["update-tavora", "update-tavora"], ["update-plugin", "update-plugin"]] as const) {
      bridge.status = status;
      controller.statusChanged(status);
      expect(log.filter((line) => !line.startsWith("profile")).slice(-2)).toEqual([`c1 image <${face}/>`, `c2 image <${face}/>`]);
    }
  });

  it("sends presses to Tavora, and starts Tavora when it isn't there", async () => {
    const { controller, bridge, sent, log } = setup();
    controller.keyAppeared("c1", { id: "a" }, "dev", { column: 0, row: 0 });
    await controller.keyPressed("c1");
    expect(sent.at(-1)).toEqual({ t: "press", context: "c1" });
    bridge.status = "closed";
    await controller.keyPressed("c1");
    expect(log).toEqual(["wake", "start C:/T/Tavora.exe"]);
  });

  it("alerts when Tavora can't be started, and opens the guide when the plugin is too old", async () => {
    const { controller, bridge, log } = setup("off", false);
    controller.keyAppeared("c1", { id: "a" }, "dev", { column: 0, row: 0 });
    log.length = 0;
    await controller.keyPressed("c1");
    expect(log).toEqual(["wake", "start C:/T/Tavora.exe", "c1 alert"]);
    bridge.status = "update-plugin";
    log.length = 0;
    await controller.keyPressed("c1");
    expect(log).toEqual(["wake", `open ${UPDATE_PLUGIN_URL}`]);
  });

  it("shows Tavora's pictures and alerts, and keeps a new id Tavora gives", () => {
    const { controller, sent, log } = setup();
    controller.keyAppeared("c1", { id: "a" }, "dev", { column: 0, row: 0 });
    controller.heard({ t: "picture", context: "c1", svg: "<svg/>" });
    controller.heard({ t: "picture", context: "gone", svg: "<svg/>" });
    controller.heard({ t: "alert", context: "c1" });
    controller.heard({ t: "new-id", context: "c1", id: "b" });
    expect(log).toEqual(["c1 image <svg/>", "c1 alert", "c1 id b"]);
    controller.keyDisappeared("c1");
    expect(sent.at(-1)).toEqual({ t: "disappear", context: "c1" });
    expect(controller.keys.all()).toEqual([]);
  });

});

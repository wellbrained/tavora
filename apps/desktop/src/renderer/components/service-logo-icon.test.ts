// @vitest-environment jsdom
// A personal workspace's service logo in its tile: the look the user chose, and the letters when the logo can't be shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, type App } from "vue";
import type { HostViewState, WorkspaceView } from "../../shared/host-api";

// Only the look setting of the host's state is read here, so the host is a small stand-in.
vi.mock("../host", async () => {
  const { shallowRef } = await import("vue");
  return { state: shallowRef(null) };
});

import { state } from "../host";
import WorkspaceIcon from "./WorkspaceIcon.vue";

const workspace = (more: Partial<WorkspaceView>) =>
  ({ id: "local-twitch", kind: "personal", name: "Twitch", icon: { kind: "monogram", text: "TW" }, steamIcon: null, serviceIcon: "twitch", ...more }) as WorkspaceView;
const withLook = (logoLook: "plain" | "brand" | "theme") => (state.value = { library: { logoLook } } as unknown as HostViewState);

let app: App | null = null;
let root: HTMLElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  app?.unmount();
  app = null;
  root.remove();
  state.value = null;
});
async function show(view: WorkspaceView) {
  app = createApp({ render: () => h(WorkspaceIcon, { workspace: view, size: 40 }) });
  app.mount(root);
  await nextTick();
  return root.querySelector<HTMLElement>("[data-service]");
}

describe("service logo icon", () => {
  it("draws plain in the theme's text colour on a neutral tile", async () => {
    withLook("plain");
    const tile = await show(workspace({}));
    expect(tile?.dataset.service).toBe("twitch");
    expect(tile?.style.color).toBe("var(--foreground)");
    expect(tile?.style.backgroundColor).toBe("var(--secondary)");
  });

  it("follows the look: brand colours, or the theme colour", async () => {
    withLook("brand");
    expect((await show(workspace({})))?.style.backgroundColor).toBe("rgb(145, 70, 255)");
    app?.unmount();
    withLook("theme");
    expect((await show(workspace({})))?.style.color).toBe("var(--primary)");
  });

  it("shows the letters for a logo this Tavora does not know, or when an image is picked", async () => {
    withLook("plain");
    expect(await show(workspace({ serviceIcon: "future-service" }))).toBeNull();
    expect(root.textContent).toContain("TW");
    app?.unmount();
    expect(await show(workspace({ icon: { kind: "image", url: "tavora-host://app/x.png" } }))).toBeNull();
  });
});

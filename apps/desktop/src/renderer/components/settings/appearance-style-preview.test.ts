// @vitest-environment jsdom
// Settings > Appearance: each style in the style list is drawn in the theme it starts with, the first of its own themes
// that is installed (in the order the style lists them, as the main process picks it), not the first in the theme list.
// The host is a fake; the kit's list shows every row at once.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";

vi.mock("../../host", async () => {
  const { shallowRef } = await import("vue");
  return { act: vi.fn(), tryToasts: vi.fn(), state: shallowRef(null) };
});
vi.mock("../../i18n", () => ({ t: (key: string) => key }));
const pass = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => h("div", [slots.value?.(), slots.thumb?.(), slots.default?.()]) });
});
vi.mock("@tavora/official-ui/components/ui/select", async () => {
  const part = await pass();
  return { Select: part, SelectContent: part, SelectGroup: part, SelectItem: part, SelectLabel: part, SelectTrigger: part };
});
vi.mock("./SettingRow.vue", async () => ({ default: await pass() }));
vi.mock("./SettingGroup.vue", async () => ({ default: await pass() }));
vi.mock("./ThemePreview.vue", () => ({ default: { render: () => null } }));
vi.mock("./StylePreview.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      props: { look: { type: Object, required: true }, variation: { type: Object, default: undefined }, size: { type: String, default: "sm" } },
      setup: (props) => () => h("i", { "data-style": (props.look as { id: string }).id, "data-size": props.size, "data-theme": (props.variation as { name?: string } | undefined)?.name ?? "" }),
    }),
  };
});

import { state } from "../../host";
import AppearanceSection from "./AppearanceSection.vue";

const theme = (id: string, name: string, provenance: "official" | "local") => ({
  id,
  name,
  description: null,
  author: null,
  provenance,
  variations: [{ id: "dark", name: `${name} dark`, mode: "dark", radius: 8, colors: {} }],
});
const style = (id: string, name: string, provenance: "official" | "local", themes: string[]) => ({
  id,
  name,
  description: null,
  author: null,
  provenance,
  radius: 8,
  font: "inter",
  themes,
  looks: {},
  values: {},
});

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
});

describe("AppearanceSection style list", () => {
  it("draws a style in the first of its own themes, as the style lists them", async () => {
    (state as unknown as { value: unknown }).value = {
      appearance: {
        themeId: "tavora.default",
        variationId: "dark",
        isDefault: true,
        followSystem: false,
        radius: null,
        resolvedRadius: 8,
        font: { id: "inter", family: "Inter" },
        fontOverride: null,
        styleId: "tavora.classic",
        // As the main process sends them: the default first, then the others by name.
        themes: [theme("tavora.default", "Tavora", "official"), theme("local.alpha", "Alpha", "local"), theme("local.zeta", "Zeta", "local")],
        styles: [style("tavora.classic", "Classic", "official", ["tavora.default"]), style("local.mine", "Mine", "local", ["local.missing", "local.zeta", "local.alpha", "tavora.default"])],
        styleMarks: {},
        styleProblems: [],
        styleHints: [],
        problems: [],
        hints: [],
      },
      library: { grayscaleText: false, moduleIcons: true, panelStyle: "classic", tabOverflow: "list", toasts: "bottom-center" },
    };
    const root = document.createElement("div");
    document.body.append(root);
    app = createApp(defineComponent({ render: () => h(AppearanceSection, { highlight: null }) }));
    app.mount(root);
    await nextTick();
    const drawn = (id: string) => root.querySelector<HTMLElement>(`[data-style="${id}"][data-size="md"]`)?.dataset.theme;
    expect(drawn("tavora.classic")).toBe("Tavora dark");
    // Its first theme isn't installed, so it starts with Zeta, the next one it lists.
    expect(drawn("local.mine")).toBe("Zeta dark");
  });
});

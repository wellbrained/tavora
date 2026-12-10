// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref, type App } from "vue";
import { SettingsRow, SettingsSection } from ".";
import { Picker } from "../picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../select";

// Every Picker and Select beside a row's name in one section takes the width of the widest one, so they line up; another
// section measures its own (lib/choice-in-row.ts). jsdom has no layout: each choice says its own width in `data-width`,
// read while the section's shared width is off, as a browser would lay it out.

const realStyle = window.getComputedStyle;
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const own = (element as HTMLElement).dataset?.width;
    return own === undefined ? realStyle(element, pseudo) : ({ width: `${own}px` } as CSSStyleDeclaration);
  });
});

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
});

const tick = async () => { for (let i = 0; i < 4; i++) await nextTick(); };

async function mount(render: () => ReturnType<typeof h>) {
  const root = document.createElement("div");
  document.body.append(root);
  app = createApp(defineComponent({ render }));
  app.mount(root);
  await tick();
  return root;
}

const OPTIONS = [{ value: "a", label: "Short" }, { value: "b", label: "A longer one" }];
const picker = (width: number | string, extra: Record<string, unknown> = {}) =>
  h(Picker, { modelValue: "a", label: "Pick", options: OPTIONS, "data-width": String(width), ...extra });
const row = (label: string, control: ReturnType<typeof h>, props: Record<string, unknown> = {}) => h(SettingsRow, { label, ...props }, () => control);
const sections = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-slot=settings-section]")];
const widthOf = (section: HTMLElement) => (section.hasAttribute("data-choices-shared") ? section.style.getPropertyValue("--settings-choice-width") : "own");

describe("SettingsSection's choices", () => {
  it("all take the widest one's width, rounded up", async () => {
    const root = await mount(() => h(SettingsSection, { title: "Rewards" }, () => [
      row("One", picker(180)),
      row("Two", picker(250.4)),
      row("Three", picker(200)),
    ]));
    expect(widthOf(sections(root)[0]!)).toBe("251px");
  });

  it("puts a Select in with the Pickers", async () => {
    const root = await mount(() => h(SettingsSection, null, () => [
      row("One", picker(180)),
      row("Two", h(Select, { modelValue: "a" }, () => [
        h(SelectTrigger, { "data-width": "300", "aria-label": "Two" }, () => h(SelectValue)),
        h(SelectContent, null, () => [h(SelectItem, { value: "a" }, () => "Alpha")]),
      ])),
    ]));
    expect(widthOf(sections(root)[0]!)).toBe("300px");
  });

  it("leaves one alone at its own width, and another section to its own", async () => {
    const root = await mount(() => h("div", [
      h(SettingsSection, { title: "Rewards" }, () => [row("One", picker(180)), row("Two", picker(250))]),
      h(SettingsSection, { title: "Map" }, () => [row("Show", picker(140)), row("Labels", h("button", "switch"))]),
    ]));
    const [rewards, map] = sections(root);
    expect(widthOf(rewards!)).toBe("250px");
    expect(widthOf(map!)).toBe("own");
  });

  it("counts no control under a name, nor one deeper in the row", async () => {
    const root = await mount(() => h(SettingsSection, null, () => [
      row("One", picker(180)),
      row("Two", picker(300), { stacked: true }),
      row("Three", h("div", [picker(320)])),
      row("Four", picker(200)),
    ]));
    expect(widthOf(sections(root)[0]!)).toBe("200px");
  });

  it("measures again when the choices change", async () => {
    const wide = ref(220);
    const root = await mount(() => h(SettingsSection, null, () => [
      row("One", picker(180)),
      row("Two", picker(wide.value, { options: wide.value > 250 ? [...OPTIONS, { value: "c", label: "A much longer choice" }] : OPTIONS })),
    ]));
    expect(widthOf(sections(root)[0]!)).toBe("220px");
    wide.value = 290;
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(widthOf(sections(root)[0]!)).toBe("290px");
  });

  it("marks only the choices beside a name for the shared width", async () => {
    const root = await mount(() => h(SettingsSection, null, () => [row("One", picker(180)), row("Two", picker(200))]));
    const button = root.querySelector<HTMLElement>("[data-choice]")!;
    expect(button.className).toContain("[[data-choices-shared]_[data-slot=settings-control]:not([data-stacked])>&]:w-(--settings-choice-width)");
  });
});

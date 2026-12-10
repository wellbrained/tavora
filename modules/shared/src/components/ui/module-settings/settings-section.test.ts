// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
    // Hidden (`display: none`): laid out at no width.
    if (own !== undefined && (element as HTMLElement).style.display === "none") return { width: "auto" } as CSSStyleDeclaration;
    return own === undefined ? realStyle(element, pseudo) : ({ width: `${own}px` } as CSSStyleDeclaration);
  });
});
afterAll(() => vi.restoreAllMocks());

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
/** The shared width the section gives its marked choices, or "own" when it marks none. */
const widthOf = (section: HTMLElement) => {
  const marked = [...section.querySelectorAll("[data-shared-width]")].filter((choice) => choice.closest("[data-slot=settings-section]") === section);
  return marked.length ? section.style.getPropertyValue("--settings-choice-width") : "own";
};
const marked = (root: HTMLElement) => [...root.querySelectorAll("[data-choice]")].map((choice) => choice.hasAttribute("data-shared-width"));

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

  it("takes the shared width only where it is marked", async () => {
    const root = await mount(() => h(SettingsSection, null, () => [row("One", picker(180)), row("Two", picker(200))]));
    const button = root.querySelector<HTMLElement>("[data-choice]")!;
    expect(button.className).toContain("data-[shared-width]:w-(--settings-choice-width)");
  });

  it("leaves a section inside another to its own width", async () => {
    const root = await mount(() => h(SettingsSection, { title: "Outer" }, () => [
      row("One", picker(180)),
      row("Two", picker(260)),
      h(SettingsSection, { title: "Inner" }, () => [row("Three", picker(140))]),
    ]));
    const [outer, inner] = sections(root);
    expect(widthOf(outer!)).toBe("260px");
    expect(widthOf(inner!)).toBe("own");
    expect(marked(root)).toEqual([true, true, false]);
  });

  it("leaves out a Picker that draws its own label", async () => {
    const root = await mount(() => h(SettingsSection, null, () => [
      row("One", picker(180)),
      row("Two", picker(200)),
      row("Three", h(Picker, { modelValue: "a", label: "Pick", options: OPTIONS, "data-width": "300" }, { current: () => "Mine" })),
    ]));
    expect(widthOf(sections(root)[0]!)).toBe("200px");
    expect(marked(root)).toEqual([true, true, false]);
  });

  it("counts a hidden one once it shows", async () => {
    const shown = ref(false);
    const root = await mount(() => h(SettingsSection, null, () => [
      row("One", picker(180)),
      row("Two", picker(200)),
      row("Three", picker(280, { style: shown.value ? undefined : { display: "none" } })),
    ]));
    expect(widthOf(sections(root)[0]!)).toBe("200px");
    shown.value = true;
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(widthOf(sections(root)[0]!)).toBe("280px");
  });
});

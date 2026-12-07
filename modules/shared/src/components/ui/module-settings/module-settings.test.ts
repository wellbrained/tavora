// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, ref, type App } from "vue";
import { ModuleSettings, SettingsPage, SettingsRow, SettingsSection } from ".";

// With only one page there is no menu to pick from: the rows sit on the dialog, and the footer stays (Reset, the
// saved note), without a Done button. With more pages the menu is there as before.

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
});

function mount(pages: string[]) {
  const page = ref<string>(pages[0]!);
  const root = document.createElement("div");
  document.body.append(root);
  const groups = [{ items: pages.map((id) => ({ id, label: id })) }];
  app = createApp(
    defineComponent({
      render: () =>
        h(ModuleSettings, { page: page.value, "onUpdate:page": (value: string) => (page.value = value), groups, label: "Settings", reset: () => () => {} }, () =>
          h(SettingsPage, { title: page.value }, () => h(SettingsSection, null, () => h(SettingsRow, { label: "Row" }, () => "control"))),
        ),
    }),
  );
  app.mount(root);
  return root;
}

describe("ModuleSettings", () => {
  it("leaves the menu out for a single page, and keeps the page and the footer", () => {
    const root = mount(["only"]);
    const settings = root.querySelector("[data-slot=module-settings]")!;
    expect(settings.hasAttribute("data-single")).toBe(true);
    expect(root.querySelector("nav, [role=tablist], [data-slot=nav-list]")).toBeNull();
    expect(root.querySelector("[data-slot=settings-page]")).not.toBeNull();
    expect(root.querySelector("[data-slot=settings-row]")).not.toBeNull();
    expect(root.querySelector("[data-testid=settings-reset]")).not.toBeNull();
    expect(root.querySelector("[data-testid=settings-saved]")).not.toBeNull();
  });

  it("shows the menu for several pages", () => {
    const root = mount(["one", "two"]);
    expect(root.querySelector("[data-slot=module-settings]")!.hasAttribute("data-single")).toBe(false);
    expect(root.textContent).toContain("one");
    expect(root.textContent).toContain("two");
    expect(root.querySelectorAll("button").length).toBeGreaterThan(2);
  });

  it("lets the menu grow and wrap, so no page name is cut off", () => {
    const root = mount(["one", "a page with a very long name"]);
    const menu = root.querySelector("[data-slot=nav-list]")!;
    expect(menu.className).toContain("w-max max-w-[260px] min-w-[200px]");
    // The overrides reach NavList's rows and their names by these marks.
    expect(menu.className).toContain("[&_[data-nav-label]]:whitespace-normal");
    expect(menu.querySelectorAll("[data-nav-item] > [data-nav-label]")).toHaveLength(2);
  });

  it("has no Done button", () => {
    for (const pages of [["only"], ["one", "two"]]) {
      const root = mount(pages);
      expect([...root.querySelectorAll("button")].some((button) => /done/i.test(button.textContent ?? ""))).toBe(false);
      app?.unmount();
      root.remove();
    }
  });
});

describe("Tab order", () => {
  it("puts the Reset button after everything on the page", () => {
    const root = mount(["one", "two"]);
    const page = root.querySelector("[data-slot=settings-page]")!;
    const reset = root.querySelector("[data-testid=settings-reset]")!;
    expect(page.compareDocumentPosition(reset) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(page.contains(reset)).toBe(false);
  });
});

describe("SettingsRow label-end", () => {
  function row(withSlot: boolean) {
    const root = document.createElement("div");
    document.body.append(root);
    app = createApp(
      defineComponent({
        render: () => h(SettingsRow, { label: "7TV", hint: "Emotes" }, { default: () => "control", ...(withSlot ? { "label-end": () => h("button", { type: "button", "aria-label": "Open site" }, "x") } : {}) }),
      }),
    );
    app.mount(root);
    return root;
  }

  it("without the slot keeps the label as a plain line", () => {
    const root = row(false);
    const label = root.querySelector("p")!;
    expect(label.textContent).toBe("7TV");
    expect(label.parentElement!.className).not.toContain("items-center");
    expect(root.querySelector("button")).toBeNull();
  });

  it("with the slot puts it right after the name, and the row is named by the label text only", () => {
    const root = row(true);
    const label = root.querySelector("p")!;
    const button = root.querySelector("button")!;
    expect(label.nextElementSibling).toBe(button);
    expect(label.parentElement!.className).toContain("items-center gap-1.5");
    const group = root.querySelector("[data-slot=settings-row]")!;
    expect(root.querySelector(`#${CSS.escape(group.getAttribute("aria-labelledby")!)}`)).toBe(label);
    expect(label.textContent).toBe("7TV");
  });
});

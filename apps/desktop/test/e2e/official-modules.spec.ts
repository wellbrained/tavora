import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { expectModuleText, inModule, launch, type Running, NOTES, openWorkspace, openModule, layOutColumns, panels, PDF_VIEWER, PLAYGROUND, RAIL_WIDTH, setContentSize, TODOS, typeInModule, VUE, waitForShown, q, clickSelector } from "./harness";

// The official Notes, To-Dos and UI Playground modules, driven through their own pages.

/** Opens a menu from its trigger (a JavaScript expression) and picks an item, the way the keyboard does. */
async function pickFromMenu(app: ElectronApplication, moduleId: string, trigger: string, item: string, index = 0) {
  await inModule(app, moduleId, `${trigger}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`, index);
  const menu = `document.querySelector('[data-slot="dropdown-menu-content"][data-state="open"]')`;
  // Wait for the menu to finish opening; items ignore clicks until then.
  await expect
    .poll(() => inModule(app, moduleId, `!!${menu}?.querySelector('[data-testid="${item}"]') && ${menu}.getAnimations().length === 0`, index))
    .toBe(true);
  await inModule(app, moduleId, `${menu}.querySelector('[data-testid="${item}"]').click()`, index);
  await expect.poll(() => inModule(app, moduleId, `!${menu}`, index)).toBe(true);
}

/** Fills one of the add rows (a form, given as a JavaScript expression) and submits it. */
async function addInto(app: ElectronApplication, moduleId: string, formExpr: string, text: string, index = 0) {
  await inModule(
    app,
    moduleId,
    `(async () => {
      const form = ${formExpr};
      const input = form.querySelector("input");
      input.value = ${JSON.stringify(text)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
      // The kit's Input passes the text on a tick later.
      await new Promise((resolve) => setTimeout(resolve));
      form.requestSubmit();
    })()`,
    index,
  );
}

/** Waits until the nth panel of a module has loaded and shows this element. */
async function ready(app: ElectronApplication, moduleId: string, testId: string, index = 0) {
  await expect.poll(() => inModule(app, moduleId, `!!${q(testId)}`, index).catch(() => false), { timeout: 15_000 }).toBe(true);
}

/** Starts a new note and waits until it is ready for typing. */
async function newNote(app: ElectronApplication, index = 0) {
  const count = await inModule<number>(app, NOTES, `document.querySelectorAll('[data-testid="note-title"]').length`, index);
  await clickSelector(app, NOTES, `[data-testid="new-note"]`, index);
  // Ready once the new note is listed, opened and has the cursor.
  await expect
    .poll(() =>
      inModule(
        app,
        NOTES,
        `document.querySelectorAll('[data-testid="note-title"]').length === ${count + 1} &&
         document.querySelector('[data-selected="true"]')?.dataset.testid === "note-" + ${q("note-editor")}.dataset.loaded &&
         document.activeElement === ${q("editor")}`,
        index,
      ),
    )
    .toBe(true);
}

const $ = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;

/** The To-Dos group with this name. */
const groupNamed = (name: string) =>
  `[...document.querySelectorAll('section[data-testid^="group-"]')].find((el) => el.querySelector('[data-testid="group-name"]')?.textContent.trim() === ${JSON.stringify(name)})`;

/** The To-Dos task with this title, open or closed. */
const taskTitled = (title: string) =>
  `[...document.querySelectorAll('[data-done]')].find((el) => (el.querySelector('[data-testid="task-title"]')?.textContent.trim() ?? el.querySelector('[data-testid="task-title-input"]')?.value) === ${JSON.stringify(title)})`;

/** The Notes list row with this title. */
const noteRow = (title: string) =>
  `[...document.querySelectorAll('[data-testid="note-title"]')].find((el) => el.textContent === ${JSON.stringify(title)}).closest('[data-selected]')`;

const noteTitles = (app: ElectronApplication, index = 0) =>
  inModule<string[]>(app, NOTES, `[...document.querySelectorAll('[data-testid="note-title"]')].map((el) => el.textContent)`, index);

const editorText = (app: ElectronApplication, index = 0) => inModule<string>(app, NOTES, `${q("editor")}.innerText`, index);

const taskTitles = (app: ElectronApplication, scope = "", index = 0) =>
  inModule<string[]>(
    app,
    TODOS,
    `[...document.querySelectorAll('${scope} [data-testid="task-title"]')].map((el) => el.textContent.trim())`,
    index,
  );

// Two looks at the Add module list: nothing is changed, so one app serves both (the dialog is closed between them).
test.describe("the module list", () => {
  test.describe.configure({ mode: "serial" });
  let running: Running;
  test.beforeAll(async () => {
    running = await launch();
  });
  test.afterEach(async () => {
    await running.page.keyboard.press("Escape");
    await expect(running.page.getByTestId("add-module-dialog")).toHaveCount(0);
  });
  test.afterAll(async () => {
    await running?.app.close();
  });

  test("official modules sit under Official without a tag of their own, the examples are marked Example", async () => {
    const { page } = running;
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-category-all").click();
    const official = page.getByRole("region", { name: "Official", exact: true });
    for (const id of [NOTES, TODOS, PLAYGROUND, PDF_VIEWER]) {
      await expect(official.getByTestId(`module-${id}`)).toBeVisible();
      await expect(page.getByTestId(`provenance-${id}`)).toHaveCount(0);
    }
    await expect(page.getByTestId(`provenance-${VUE}`)).toHaveText("Example");
  });

  test("the example modules are listed under Development, the playground with the official modules", async () => {
    const { page } = running;
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-category-all").click();
    const development = page.getByRole("region", { name: "Development" });
    await expect(development.getByTestId(`module-${VUE}`)).toBeVisible();
    await expect(development.getByTestId(`module-${PLAYGROUND}`)).toHaveCount(0);
    await expect(development.getByTestId(`module-${NOTES}`)).toHaveCount(0);
    const official = page.getByRole("region", { name: "Official" });
    await expect(official.getByTestId(`module-${NOTES}`)).toBeVisible();
    await expect(official.getByTestId(`module-${PLAYGROUND}`)).toBeVisible();
    // Its own entry, under For developers, is only for people who make modules.
    await expect(page.getByTestId("module-category-development")).toHaveCount(0);
  });
});

test("notes: write, pin and search notes, and find them again after a restart", async () => {
  const { app, page, userData } = await launch();
  await openModule(page, NOTES);
  await expect(panels(page, NOTES)).toHaveCount(1);
  await ready(app, NOTES, "editor");
  await expect.poll(() => noteTitles(app)).toEqual(["Scratchpad"]);

  // The scratchpad is open from the start and saves as you type.
  await inModule(app, NOTES, `${q("editor")}.focus()`);
  await typeInModule(app, NOTES, "Buy a Greater Jeweller's Orb");
  await expect.poll(() => inModule(app, NOTES, `${q("save-state")}.dataset.state`)).toBe("saved");

  // A new note takes its title from the first line.
  await newNote(app);
  await expect.poll(() => noteTitles(app)).toEqual(["Scratchpad", "Untitled note"]);
  await typeInModule(app, NOTES, "Count Geonor\nUse fire resistance flasks");
  await expect.poll(() => noteTitles(app)).toEqual(["Scratchpad", "Count Geonor"]);
  await expect.poll(() => inModule(app, NOTES, `${q("save-state")}.dataset.state`)).toBe("saved");

  await newNote(app);
  await typeInModule(app, NOTES, "Atlas plan");
  // Notes stay in the order they were made: a new one comes last.
  await expect.poll(() => noteTitles(app)).toEqual(["Scratchpad", "Count Geonor", "Atlas plan"]);

  // Pinned notes come before the others.
  await inModule(app, NOTES, `${noteRow("Count Geonor")}.querySelector("button").click()`);
  await expect.poll(() => editorText(app)).toContain("Use fire resistance flasks");
  await clickSelector(app, NOTES, `[data-testid="toggle-pin"]`);
  await expect.poll(() => inModule(app, NOTES, `${q("pinned")}?.innerText ?? ""`)).toContain("Count Geonor");
  await expect.poll(() => noteTitles(app)).toEqual(["Scratchpad", "Count Geonor", "Atlas plan"]);

  // Search looks through titles and text.
  await inModule(
    app,
    NOTES,
    `(() => { const input = ${q("search")}; input.value = "FIRE flasks"; input.dispatchEvent(new Event("input")); })()`,
  );
  await expect.poll(() => noteTitles(app)).toEqual(["Count Geonor"]);
  await inModule(app, NOTES, `(() => { const input = ${q("search")}; input.value = "nothing like this"; input.dispatchEvent(new Event("input")); })()`);
  await expectModuleText(app, NOTES, "no-results", `No notes match “nothing like this”.`);

  // Notes belong to their game.
  await openWorkspace(page, "satisfactory");
  await openModule(page, NOTES);
  await ready(app, NOTES, "editor");
  await expect.poll(() => noteTitles(app)).toEqual(["Scratchpad"]);

  await app.close();
  const again = await launch(userData);
  await openWorkspace(again.page, "poe2");
  await expect(panels(again.page, NOTES)).toHaveCount(1);
  await ready(again.app, NOTES, "editor");
  await expect.poll(() => noteTitles(again.app)).toEqual(["Scratchpad", "Count Geonor", "Atlas plan"]);
  // The panel reopens on the note it showed.
  await expect.poll(() => editorText(again.app)).toContain("Count Geonor");
  await inModule(again.app, NOTES, `${noteRow("Scratchpad")}.querySelector("button").click()`);
  await expect.poll(() => editorText(again.app)).toBe("Buy a Greater Jeweller's Orb");
  await again.app.close();
});

/** How many Notes pages run, a closed panel's page that is still saving included. */
const notesPages = (app: ElectronApplication) =>
  app.evaluate(({ webContents }, id) => webContents.getAllWebContents().filter((contents) => contents.getURL().startsWith(`tavora-module://${id}/`)).length, NOTES);

test("notes: what you typed just before the panel closed is still there", async () => {
  const { app, page, userData } = await launch();
  // Leaving the workspace has to close the page here; else it would stay, paused, as the workspace just left.
  await app.evaluate(() => void ((globalThis as { tavoraTestKeepLeft?: boolean }).tavoraTestKeepLeft = false));
  await openModule(page, NOTES);
  await ready(app, NOTES, "editor");
  await inModule(app, NOTES, `${q("editor")}.focus()`);
  // Away at once, well within the note's save delay: the page saves as it closes.
  await typeInModule(app, NOTES, "Left at once");
  // typeInModule can return before the page has the text: what counts as typed is what the editor shows.
  await expect.poll(() => editorText(app)).toBe("Left at once");
  await openWorkspace(page, "satisfactory");
  // The old page is gone before the new one is read, so it can't stand in for it.
  await expect.poll(() => notesPages(app)).toBe(0);
  await openWorkspace(page, "poe2");
  await ready(app, NOTES, "editor");
  await expect.poll(() => editorText(app)).toBe("Left at once");

  // Quitting right after typing keeps it too.
  await inModule(app, NOTES, `(() => { const editor = ${q("editor")}; editor.focus(); getSelection().selectAllChildren(editor); getSelection().collapseToEnd(); })()`);
  await typeInModule(app, NOTES, " and quit");
  // Without this the quit can overtake the keys, which a person typing can't.
  await expect.poll(() => editorText(app)).toBe("Left at once and quit");
  await app.close();
  const again = await launch(userData);
  await openWorkspace(again.page, "poe2");
  await ready(again.app, NOTES, "editor");
  await expect.poll(() => editorText(again.app)).toBe("Left at once and quit");
  await again.app.close();
});

test("notes: two panels show the same notes and follow each other's changes", async () => {
  const { app, page } = await launch();
  await openModule(page, NOTES);
  await openModule(page, NOTES);
  await expect(panels(page, NOTES)).toHaveCount(2);
  await ready(app, NOTES, "editor", 0);
  await ready(app, NOTES, "editor", 1);
  await expect.poll(() => noteTitles(app, 1)).toEqual(["Scratchpad"]);

  await inModule(app, NOTES, `${q("editor")}.focus()`, 0);
  await typeInModule(app, NOTES, "Shared between panels", 0);
  await expect.poll(() => editorText(app, 1)).toBe("Shared between panels");

  await newNote(app, 1);
  await typeInModule(app, NOTES, "Made in the second panel", 1);
  await expect.poll(() => noteTitles(app, 0)).toEqual(["Scratchpad", "Made in the second panel"]);

  // Deleting asks first, then removes the note everywhere. The first panel is the tab behind: pick it, as the user does,
  // so its page runs (a page behind another tab is paused, and its menu would never finish opening).
  await panels(page, NOTES).first().click();
  await pickFromMenu(app, NOTES, `${noteRow("Made in the second panel")}.querySelector('[data-testid="note-menu"]')`, "menu-delete", 0);
  // Deleting needs no confirmation; an Undo notice shows instead.
  await expect.poll(() => inModule(app, NOTES, `!!${q("undo-toast")}`, 0)).toBe(true);
  await expect.poll(() => noteTitles(app, 1)).toEqual(["Scratchpad"]);
  // The second panel still shows the note it had open, says it was deleted elsewhere and can bring it back.
  await expect.poll(() => inModule(app, NOTES, `!!${q("deleted-banner")}`, 1)).toBe(true);
  await expect.poll(() => editorText(app, 1)).toBe("Made in the second panel");
  await clickSelector(app, NOTES, `[data-testid="restore-note"]`, 1);
  await expect.poll(() => inModule(app, NOTES, `!!${q("deleted-banner")}`, 1)).toBe(false);
  await expect.poll(() => noteTitles(app, 0)).toEqual(["Scratchpad", "Made in the second panel"]);
  await app.close();
});

test("notes: a pasted picture is stored by the host, shown, resized and removed", async () => {
  const { app, page, userData } = await launch();
  await openModule(page, NOTES);
  await ready(app, NOTES, "editor");
  await inModule(app, NOTES, `${q("editor")}.focus()`);

  // A 2000 x 1000 picture is pasted like a screenshot; Optimized shrinks it to 1600 wide.
  await inModule(
    app,
    NOTES,
    `(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 2000;
      canvas.height = 1000;
      const context = canvas.getContext("2d");
      context.fillStyle = "#c00";
      context.fillRect(0, 0, 2000, 1000);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      const data = new DataTransfer();
      data.items.add(new File([blob], "shot.png", { type: "image/png" }));
      ${q("editor")}.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    })()`,
  );
  const picture = `${q("editor")}.querySelector("img[data-blob-id]")`;
  await expect
    .poll(() => inModule(app, NOTES, `(() => { const img = ${picture}; return !!img && img.complete && img.naturalWidth; })()`), { timeout: 15_000 })
    .toBe(1600);
  expect(await inModule<string>(app, NOTES, `${picture}.src`)).toMatch(/^tavora-module:\/\/tavora\.notes\/_blobs\/[a-f0-9]{32}$/);

  // The host keeps the file in its own folder, named by id, as a WebP.
  const stored = await readdir(path.join(userData, "module-blobs", "official", NOTES), { recursive: true });
  expect(stored.filter((name) => /^[a-f0-9]{32}\.webp$/.test(path.basename(name)))).toHaveLength(1);

  // Selecting it shows the bar; Small puts it on its own line at a quarter of the width.
  await inModule(
    app,
    NOTES,
    `(() => { const img = ${picture}; const box = img.getBoundingClientRect(); const at = { bubbles: true, cancelable: true, button: 0, detail: 1, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }; for (const type of ["mousedown", "mouseup", "click"]) img.dispatchEvent(new MouseEvent(type, at)); })()`,
  );
  await expect.poll(() => inModule(app, NOTES, `!!${q("image-bar")}`)).toBe(true);
  await clickSelector(app, NOTES, `[data-testid="image-small"]`);
  await expect.poll(() => inModule(app, NOTES, `${q("editor")}.querySelector(".note-image").style.width`)).toBe("25%");

  // Left lets the text flow around it and keeps its size; Small puts it back on its own line.
  await clickSelector(app, NOTES, `[data-testid="image-left"]`);
  await expect.poll(() => inModule(app, NOTES, `(() => { const el = ${q("editor")}.querySelector(".note-image"); return el.dataset.mode + " " + getComputedStyle(el).float + " " + el.style.width; })()`)).toBe("left left 25%");
  await clickSelector(app, NOTES, `[data-testid="image-small"]`);
  await expect.poll(() => inModule(app, NOTES, `${q("editor")}.querySelector(".note-image").dataset.mode`)).toBe("block");

  // Open larger shows it big; Escape closes that and leaves the picture selected.
  await clickSelector(app, NOTES, `[data-testid="image-open"]`);
  await expect.poll(() => inModule(app, NOTES, `!!${q("image-lightbox")}`)).toBe(true);
  await inModule(app, NOTES, `window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await expect.poll(() => inModule(app, NOTES, `!${q("image-lightbox")}`)).toBe(true);

  expect(await inModule(app, NOTES, `!!${q("image-bar")}`)).toBe(true);
  // Removing it takes it out of the note.
  await clickSelector(app, NOTES, `[data-testid="image-remove"]`);
  await expect.poll(() => inModule(app, NOTES, `!${picture}`)).toBe(true);

  // Something that is not a picture is refused with a message and nothing is stored.
  await inModule(
    app,
    NOTES,
    `(() => {
      const data = new DataTransfer();
      data.items.add(new File(["BM not really"], "old.bmp", { type: "image/bmp" }));
      ${q("editor")}.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    })()`,
  );
  await expect.poll(() => inModule(app, NOTES, `${q("undo-toast")}?.innerText ?? ""`)).toContain("not a PNG, JPEG, GIF or WebP");
  await app.close();
});

test("to-dos: groups, sub-to-dos, editing in place, objectives and finished tasks, kept after a restart", async () => {
  const { app, page, userData } = await launch();
  await openModule(page, TODOS);
  await ready(app, TODOS, "empty");

  // The first to-do creates a group for itself.
  await addInto(app, TODOS, $(`[data-testid="first-task"]`), "Find the Ancient Crypt");
  await expect.poll(() => taskTitles(app)).toEqual(["Find the Ancient Crypt"]);
  await expect.poll(() => inModule(app, TODOS, `${q("group-name")}.textContent.trim()`)).toBe("To-Dos");

  await addInto(app, TODOS, $(`[data-testid="group-name-new"]`), "Bosses");
  await expect.poll(() => inModule(app, TODOS, `!!${groupNamed("Bosses")}`)).toBe(true);
  for (const title of ["Defeat Count Geonor", "Defeat the Executioner"]) {
    await addInto(app, TODOS, `${groupNamed("Bosses")}.querySelector("form")`, title);
  }
  await expect.poll(() => taskTitles(app)).toEqual(["Find the Ancient Crypt", "Defeat Count Geonor", "Defeat the Executioner"]);

  // Clicking a group's header row collapses and expands it; double-clicking its name renames it.
  const bossesHeader = `${groupNamed("Bosses")}.querySelector('[data-testid="group-header"]')`;
  await inModule(app, TODOS, `${bossesHeader}.click()`);
  await expect.poll(() => taskTitles(app)).toEqual(["Find the Ancient Crypt"]);
  await inModule(app, TODOS, `${bossesHeader}.click()`);
  await expect.poll(() => taskTitles(app)).toEqual(["Find the Ancient Crypt", "Defeat Count Geonor", "Defeat the Executioner"]);
  await inModule(
    app,
    TODOS,
    `(() => {
      const name = ${groupNamed("Bosses")}.querySelector('[data-testid="group-name"]');
      name.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      name.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
      name.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 }));
    })()`,
  );
  await expect.poll(() => inModule(app, TODOS, `!!${q("group-name-input")}`)).toBe(true);
  await inModule(app, TODOS, `${q("group-name-input")}.blur()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  await expect.poll(() => taskTitles(app)).toEqual(["Find the Ancient Crypt", "Defeat Count Geonor", "Defeat the Executioner"]);

  // Tab in a group's add row makes the next to-dos sub-to-dos of the last one.
  await inModule(
    app,
    TODOS,
    `${groupNamed("Bosses")}.querySelector("form input").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }))`,
  );
  for (const title of ["Reach level 30", "Get cold resistance"]) {
    await addInto(app, TODOS, `${groupNamed("Bosses")}.querySelector("form")`, title);
  }
  await expect.poll(() => inModule(app, TODOS, `${taskTitled("Get cold resistance")}?.dataset.depth`)).toBe("1");
  await inModule(app, TODOS, `${taskTitled("Reach level 30")}.querySelector('[data-testid="task-done"]').click()`);
  await expectModuleText(app, TODOS, "task-children", "1/2");

  // A to-do's title is edited in place, at the row's own height; Enter saves.
  const crypt = taskTitled("Find the Ancient Crypt");
  const height = await inModule<number>(app, TODOS, `${crypt}.offsetHeight`);
  await inModule(app, TODOS, `${crypt}.querySelector('[data-testid="task-open"]').click()`);
  await expect.poll(() => inModule(app, TODOS, `document.activeElement === ${q("task-title-input")}`)).toBe(true);
  expect(await inModule<number>(app, TODOS, `${q("task-title-input")}.closest("[data-task-row]").offsetHeight`)).toBe(height);
  await inModule(
    app,
    TODOS,
    `(() => {
      const input = ${q("task-title-input")};
      input.value = "Find the Ancient Crypt again";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`,
  );
  await inModule(app, TODOS, `${q("task-title-input")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`);
  await expect.poll(() => taskTitles(app)).toContain("Find the Ancient Crypt again");
  await inModule(app, TODOS, `${taskTitled("Find the Ancient Crypt again")}.querySelector('[data-testid="task-open"]').click()`);
  await expect.poll(() => inModule(app, TODOS, `!!${q("task-title-input")}`)).toBe(true);
  await inModule(
    app,
    TODOS,
    `(() => {
      const input = ${q("task-title-input")};
      input.value = "Find the Ancient Crypt";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`,
  );
  await inModule(app, TODOS, `${q("task-title-input")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`);
  await expect.poll(() => taskTitles(app)).toContain("Find the Ancient Crypt");

  // The description is written in a popover from the to-do's menu; Ctrl+Enter saves.
  await pickFromMenu(app, TODOS, `${crypt}.querySelector('[data-testid="task-menu"]')`, "menu-description");
  await expect.poll(() => inModule(app, TODOS, `document.activeElement === ${q("description-input")}`)).toBe(true);
  await inModule(
    app,
    TODOS,
    `(() => {
      const input = ${q("description-input")};
      input.value = "Behind the waterfall";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`,
  );
  // Its own turn, as a key press is: the kit field passes the text on a tick after the input event.
  await inModule(app, TODOS, `${q("description-input")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }))`);
  await expectModuleText(app, TODOS, "task-details-preview", "Behind the waterfall");

  // Pinned tasks show up as current objectives.
  for (const title of ["Find the Ancient Crypt", "Defeat Count Geonor"]) {
    await pickFromMenu(app, TODOS, `${taskTitled(title)}.querySelector('[data-testid="task-menu"]')`, "menu-pin");
  }
  await expect.poll(() => taskTitles(app, `[data-testid="objectives"]`)).toEqual(["Find the Ancient Crypt", "Defeat Count Geonor"]);

  // Finishing a task un-pins it and offers to undo that.
  await inModule(app, TODOS, `${taskTitled("Defeat Count Geonor")}.querySelector('[data-testid="task-done"]').click()`);
  await expect.poll(() => taskTitles(app, `[data-testid="objectives"]`)).toEqual(["Find the Ancient Crypt"]);
  // Each change has its own toast now (an earlier one may still show): Undo on the one for this to-do.
  await inModule(app, TODOS, `[...document.querySelectorAll('[data-testid="undo-toast"]')].findLast((el) => el.innerText.includes("Defeat Count Geonor")).querySelector('[data-testid="undo"]').click()`);
  await expect.poll(() => taskTitles(app, `[data-testid="objectives"]`)).toEqual(["Find the Ancient Crypt", "Defeat Count Geonor"]);
  await inModule(app, TODOS, `${taskTitled("Defeat Count Geonor")}.querySelector('[data-testid="task-done"]').click()`);
  await expect.poll(() => taskTitles(app, `[data-testid="objectives"]`)).toEqual(["Find the Ancient Crypt"]);

  // Whether finished tasks stay or vanish is this panel's setting in the toolbar.
  await clickSelector(app, TODOS, `[data-testid="finished-mode"][data-mode="stay"]`);
  await expect.poll(() => taskTitles(app)).not.toContain("Defeat Count Geonor");

  await app.close();
  const again = await launch(userData);
  await openWorkspace(again.page, "poe2");
  await ready(again.app, TODOS, "todos-app");
  await expect.poll(() => taskTitles(again.app, `[data-testid="objectives"]`)).toEqual(["Find the Ancient Crypt"]);
  await expect.poll(() => taskTitles(again.app)).not.toContain("Defeat Count Geonor");
  await expect.poll(() => taskTitles(again.app)).not.toContain("Reach level 30");
  await clickSelector(again.app, TODOS, `[data-testid="finished-mode"][data-mode="vanish"]`);
  await expect.poll(() => taskTitles(again.app)).toContain("Defeat Count Geonor");
  await expectModuleText(again.app, TODOS, "task-children", "1/2");
  await again.app.close();
});

test("to-dos: Enter in a to-do starts a new one right below it", async () => {
  const { app, page } = await launch();
  await openModule(page, TODOS);
  await ready(app, TODOS, "empty");
  await addInto(app, TODOS, $(`[data-testid="first-task"]`), "Craft a bow");
  for (const title of ["Tame a wolf", "Build a hut"]) await addInto(app, TODOS, $(`form[data-testid^="add-task-"]`), title);
  await expect.poll(() => taskTitles(app)).toEqual(["Craft a bow", "Tame a wolf", "Build a hut"]);

  // Enter while editing opens an empty row under the to-do, focused, and every Enter there adds one and moves on.
  // Editing right away also checks that the first to-do's group keeps its id once saved: a new id redraws the group and closes the editor.
  await inModule(app, TODOS, `${taskTitled("Craft a bow")}.querySelector('[data-testid="task-open"]').click()`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  await expect.poll(() => inModule(app, TODOS, `!!${q("task-title-input")}`)).toBe(true);
  await inModule(app, TODOS, `${q("task-title-input")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`);
  await expect.poll(() => inModule(app, TODOS, `document.activeElement === ${q("draft-task")}?.querySelector("input")`)).toBe(true);
  await addInto(app, TODOS, $(`[data-testid="draft-task"]`), "Gather wood");
  await expect.poll(() => taskTitles(app)).toEqual(["Craft a bow", "Gather wood", "Tame a wolf", "Build a hut"]);
  // Tab there makes the next one a sub-to-do of the one above.
  await inModule(app, TODOS, `${q("draft-task")}.querySelector("input").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }))`);
  await addInto(app, TODOS, $(`[data-testid="draft-task"]`), "Find flint");
  await expect.poll(() => taskTitles(app)).toEqual(["Craft a bow", "Gather wood", "Find flint", "Tame a wolf", "Build a hut"]);
  await expect.poll(() => inModule(app, TODOS, `${taskTitled("Find flint")}?.dataset.depth`)).toBe("1");
  // Enter on the empty row closes it.
  await inModule(app, TODOS, `${q("draft-task")}.requestSubmit()`);
  await expect.poll(() => inModule(app, TODOS, `!${q("draft-task")}`)).toBe(true);

  // The menu adds a sub-to-do as the last one under a to-do.
  await pickFromMenu(app, TODOS, `${taskTitled("Tame a wolf")}.querySelector('[data-testid="task-menu"]')`, "menu-add-sub");
  await expect.poll(() => inModule(app, TODOS, `document.activeElement === ${q("draft-task")}?.querySelector("input")`)).toBe(true);
  await addInto(app, TODOS, $(`[data-testid="draft-task"]`), "Bring meat");
  await expect.poll(() => inModule(app, TODOS, `${taskTitled("Bring meat")}?.dataset.depth`)).toBe("1");
  await expect.poll(() => taskTitles(app)).toEqual(["Craft a bow", "Gather wood", "Find flint", "Tame a wolf", "Bring meat", "Build a hut"]);

  // The trash button deletes in one press, with its sub-to-dos, and Undo puts them back. The focus moves on to the
  // next to-do left (its title, as the rows differ), never to the page, and comes back with Undo.
  await inModule(app, TODOS, `${taskTitled("Tame a wolf")}.querySelector('[data-testid="task-delete"]').focus()`);
  await typeInModule(app, TODOS, "\n");
  await expect.poll(() => taskTitles(app)).toEqual(["Craft a bow", "Gather wood", "Find flint", "Build a hut"]);
  await expect.poll(() => inModule(app, TODOS, `document.activeElement === ${taskTitled("Build a hut")}.querySelector('[data-testid="task-open"]')`)).toBe(true);
  await clickSelector(app, TODOS, `[data-testid="undo"]`);
  await expect.poll(() => taskTitles(app)).toEqual(["Craft a bow", "Gather wood", "Find flint", "Tame a wolf", "Bring meat", "Build a hut"]);
  await expect.poll(() => inModule(app, TODOS, `document.activeElement === ${taskTitled("Tame a wolf")}.querySelector('[data-testid="task-open"]')`)).toBe(true);
  await app.close();
});

test("to-dos: two panels share one list and both keep their changes", async () => {
  const { app, page } = await launch();
  await openModule(page, TODOS);
  await openModule(page, TODOS);
  await expect(panels(page, TODOS)).toHaveCount(2);
  await ready(app, TODOS, "empty", 0);
  await ready(app, TODOS, "empty", 1);

  await addInto(app, TODOS, $(`[data-testid="first-task"]`), "From the first panel", 0);
  await expect.poll(() => taskTitles(app, "", 1)).toEqual(["From the first panel"]);

  // Both panels add at once: neither change is lost.
  await Promise.all([
    addInto(app, TODOS, $(`form[data-testid^="add-task-"]`), "Second from panel one", 0),
    addInto(app, TODOS, $(`form[data-testid^="add-task-"]`), "Second from panel two", 1),
  ]);
  for (const index of [0, 1]) {
    await expect
      .poll(async () => (await taskTitles(app, "", index)).sort())
      .toEqual(["From the first panel", "Second from panel one", "Second from panel two"]);
  }
  await app.close();
});

/** Opens a UI Playground page from its side menu and waits for it. */
async function openPage(app: ElectronApplication, id: string) {
  await clickSelector(app, PLAYGROUND, `[data-testid="nav-${id}"]`);
  await ready(app, PLAYGROUND, `page-${id}`);
}

/** Waits until the UI Playground is connected and has read back its saved page; a page opened before that is undone. */
async function playgroundReady(app: ElectronApplication, page: Page) {
  await openModule(page, PLAYGROUND);
  await ready(app, PLAYGROUND, "page-colours");
  // The swatches show the host's theme, not only the built-in default (also: the panel is connected).
  await expect.poll(() => inModule(app, PLAYGROUND, `document.documentElement.style.getPropertyValue("--primary")`)).not.toBe("");
  // The page shows nothing once it has read its saved page back (after the theme), and a page picked before that is not saved.
  // There is no state to poll for, so this is a fixed wait.
  await page.waitForTimeout(500);
}

test("ui playground: lists its pages in a side menu, finds them, shows each example's code, disables the controls and remembers its page", async () => {
  const { app, page, userData } = await launch();
  await playgroundReady(app, page);
  const menu = () => inModule<string[]>(app, PLAYGROUND, `[...document.querySelectorAll('[data-testid^="nav-"]')].map((el) => el.dataset.testid.slice(4))`);
  const pageTitle = () => inModule<string>(app, PLAYGROUND, `${q("page-title")}.textContent.trim()`);

  // Every page is in the menu, Colours is open first, and the header names its group and title.
  await expect.poll(menu).toHaveLength(34);
  expect((await menu()).slice(0, 6)).toEqual(["colours", "text", "spacing", "motion", "writing", "buttons"]);
  expect(await pageTitle()).toBe("Colours");
  await openPage(app, "tabs");
  expect(await pageTitle()).toBe("Tabs");

  // The search narrows the menu by title, keyword or example; Enter opens the first page it found.
  const search = (value: string) =>
    inModule(app, PLAYGROUND, `(() => { const input = ${q("page-search")}; input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await search("slider");
  await expect.poll(menu).toEqual(["numbers"]);
  await search("nothing like this");
  await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("no-match")}`)).toBe(true);
  await search("combobox");
  await expect.poll(menu).toEqual(["pick"]);
  await inModule(app, PLAYGROUND, `${q("page-search")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))`);
  await ready(app, PLAYGROUND, "page-pick");
  await expect.poll(menu).toHaveLength(34);

  // Show code shows the example's own file, and hides it again.
  const box = `document.querySelector('[data-testid="example-Combobox"]')`;
  await inModule(app, PLAYGROUND, `${box}.querySelector('[data-testid="show-code"]').click()`);
  await expect.poll(() => inModule<string>(app, PLAYGROUND, `${box}.querySelector('[data-testid="example-code"]')?.textContent ?? ""`)).toContain("<ComboboxInput");
  // The code is coloured by what it is, and has its own column of line numbers: muted, not selectable, with a thin line before the code.
  const kinds = await inModule<string[]>(app, PLAYGROUND, `[...new Set([...${box}.querySelectorAll('[data-testid="example-code"] [data-kind]')].map((el) => el.dataset.kind))]`);
  expect(kinds).toEqual(expect.arrayContaining(["keyword", "string", "tag", "component", "attr", "punct"]));
  const numbers = `${box}.querySelector('[data-testid="line-numbers"]')`;
  expect(await inModule(app, PLAYGROUND, `${numbers}.children.length === ${box}.querySelector('[data-testid="example-code"]').textContent.split("\\n").length`)).toBe(true);
  expect(await inModule(app, PLAYGROUND, `getComputedStyle(${numbers}).userSelect`)).toBe("none");
  expect(await inModule(app, PLAYGROUND, `getComputedStyle(${numbers}).borderRightWidth`)).toBe("1px");
  expect(await inModule(app, PLAYGROUND, `getComputedStyle(${numbers}).textAlign`)).toBe("right");
  // Copy puts the plain source on the PC's clipboard (through Tavora's clipboard.writeText, so after a real press), without the numbers.
  // Windows keeps line breaks on the clipboard as CRLF; the page shows LF.
  const clipboardText = async () => (await app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, "\n");
  await app.evaluate(({ clipboard }) => clipboard.clear());
  await app.evaluate(({ webContents }, moduleId) => {
    const target = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(`tavora-module://${moduleId}/`));
    if (!target) throw new Error("no panel");
    target.sendInputEvent({ type: "keyDown", keyCode: "F24" });
    target.sendInputEvent({ type: "keyUp", keyCode: "F24" });
  }, PLAYGROUND);
  await inModule(app, PLAYGROUND, `${box}.querySelector('[data-testid="copy-code"]').click()`);
  await expect.poll(clipboardText).toBe(await inModule<string>(app, PLAYGROUND, `${box}.querySelector('[data-testid="example-code"]').textContent`));
  expect(await clipboardText()).toContain("<ComboboxInput");
  // The code shown is the example's whole file: no prop of the playground's in it.
  expect(await inModule<string>(app, PLAYGROUND, `${box}.querySelector('[data-testid="example-code"]').textContent`)).not.toContain("defineProps");
  expect(await inModule(app, PLAYGROUND, `${box}.querySelector('[data-testid="show-code"]').getAttribute("aria-expanded")`)).toBe("true");
  await inModule(app, PLAYGROUND, `${box}.querySelector('[data-testid="show-code"]').click()`);
  await expect.poll(() => inModule(app, PLAYGROUND, `!${box}.querySelector('[data-testid="example-code"]')`)).toBe(true);

  // There is no Developer tools switch any more; Show disabled is a switch in the page header, off at first.
  expect(await inModule(app, PLAYGROUND, `!document.querySelector('[data-testid^="dev-tools"]')`)).toBe(true);
  const header = `${q("disable-all")}.closest("header")`;
  const buttonsOff = (expected: boolean) => inModule(app, PLAYGROUND, `[...${q("page-pick")}.querySelectorAll('[data-slot="example-body"] button')].every((el) => el.matches(":disabled") === ${expected})`);
  expect(await inModule(app, PLAYGROUND, `!!${header}`)).toBe(true);
  expect(await inModule(app, PLAYGROUND, `${q("disable-all")}.querySelector('[role="switch"]').getAttribute("aria-checked")`)).toBe("false");
  expect(await inModule(app, PLAYGROUND, `(() => { const el = ${q("disable-all")}.closest("[title],[data-tavora-tooltip]"); return el.title || el.dataset.tavoraTooltip; })()`)).toContain("how it looks when it can't be used");
  // Turning it on turns every control in the examples off, and nothing in the header or on the page moves.
  const spots = () =>
    inModule<string>(app, PLAYGROUND, `JSON.stringify([${q("disable-all")}, ${q("page-title")}, ${q("example-Select")}].map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width]; }))`);
  const beforeSpots = await spots();
  await clickSelector(app, PLAYGROUND, `[data-testid="disable-all"] [role="switch"]`);
  await expect.poll(() => buttonsOff(true)).toBe(true);
  expect(await spots()).toBe(beforeSpots);
  // Every example is switched off from outside (a disabled, inert fieldset around it); none takes a prop for it.
  expect(await inModule(app, PLAYGROUND, `document.querySelectorAll('[data-slot="example-body"] > fieldset[disabled][inert]').length === document.querySelectorAll('[data-slot="example-body"]').length`)).toBe(true);
  expect(await inModule(app, PLAYGROUND, `[...${q("page-pick")}.querySelectorAll('[data-slot="example-body"] [role="combobox"], [data-slot="example-body"] input')].every((el) => el.matches(":disabled"))`)).toBe(true);
  // Everything looks off too: a number field fades as a whole by the shared --disabled-opacity (its parts don't fade again).
  await openPage(app, "numbers");
  const field = `${q("example-NumberField")}.querySelector('[data-slot="number-field"]')`;
  expect(await inModule(app, PLAYGROUND, `getComputedStyle(${field}).opacity`)).toBe("0.75");
  expect(await inModule(app, PLAYGROUND, `getComputedStyle(${field}.querySelector("button")).opacity`)).toBe("1");
  await openPage(app, "pick");
  // Show code still works while the examples are off.
  expect(await inModule(app, PLAYGROUND, `${box}.querySelector('[data-testid="show-code"]').disabled`)).toBe(false);
  // The panel remembers it with its page: after a restart the switch is still on, on the same page.
  await app.close();
  const again = await launch(userData);
  await openWorkspace(again.page, "poe2");
  await expect(panels(again.page, PLAYGROUND)).toHaveCount(1);
  await ready(again.app, PLAYGROUND, "page-pick");
  await expect.poll(() => inModule(again.app, PLAYGROUND, `${q("disable-all")}.querySelector('[role="switch"]').getAttribute("aria-checked")`)).toBe("true");
  await expect.poll(() => inModule(again.app, PLAYGROUND, `[...${q("page-pick")}.querySelectorAll('[data-slot="example-body"] button')].every((el) => el.matches(":disabled"))`)).toBe(true);
  // Turned off again, the controls come back on.
  await clickSelector(again.app, PLAYGROUND, `[data-testid="disable-all"] [role="switch"]`);
  await expect.poll(() => inModule(again.app, PLAYGROUND, `${q("example-Select")}.querySelector('[data-slot="example-body"] button').matches(":disabled")`)).toBe(false);
  await again.app.close();
});


test("ui playground: the name dialog selects its text, counts and locks while busy, and the confirm dialog has a plain variant", async () => {
  const { app, page } = await launch();
  await playgroundReady(app, page);
  await openPage(app, "dialogs");
  const press = (label: string) =>
    inModule(app, PLAYGROUND, `[...${q("page-dialogs")}.querySelectorAll("button")].find((el) => el.textContent.trim() === ${JSON.stringify(label)}).click()`);
  const type = (value: string) =>
    inModule(app, PLAYGROUND, `(() => { const input = ${q("name-input")}; input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event("input", { bubbles: true })); })()`);

  // The name is selected on open, the count shows the limit, and a name over it can't be confirmed.
  await press("Rename");
  await expect.poll(() => inModule(app, PLAYGROUND, `(() => { const i = ${q("name-input")}; return !!i && document.activeElement === i && i.selectionStart === 0 && i.selectionEnd === i.value.length; })()`)).toBe(true);
  expect(await inModule(app, PLAYGROUND, `${q("name-count")}.textContent.trim()`)).toBe("8 / 30");
  await type("x".repeat(31));
  await expect.poll(() => inModule(app, PLAYGROUND, `${q("name-submit")}.disabled && !!${q("name-error")}`)).toBe(true);
  // An empty name leaves Save on: pressing it says what's missing and keeps the dialog open.
  await type("");
  await expect.poll(() => inModule(app, PLAYGROUND, `${q("name-submit")}.disabled`)).toBe(false);
  await clickSelector(app, PLAYGROUND, `[data-testid="name-submit"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("name-error")} && document.activeElement === ${q("name-input")}`)).toBe(true);
  await type("Renamed");
  await expect.poll(() => inModule(app, PLAYGROUND, `${q("name-submit")}.disabled`)).toBe(false);
  await clickSelector(app, PLAYGROUND, `[data-testid="name-submit"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `!${q("name-dialog")}`)).toBe(true);

  // A slow save locks the dialog, then it closes by itself.
  await press("Rename with a slow save…");
  await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("name-dialog")}`)).toBe(true);
  await clickSelector(app, PLAYGROUND, `[data-testid="name-submit"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `${q("name-input")}.disabled && ${q("name-cancel")}.disabled && ${q("name-submit")}.getAttribute("aria-busy") === "true"`)).toBe(true);
  await expect.poll(() => inModule(app, PLAYGROUND, `!${q("name-dialog")}`)).toBe(true);

  // A name filled in from a picked save: Save waits for the pick, the name follows it, but a typed name stays.
  const nameValue = () => inModule(app, PLAYGROUND, `${q("name-input")}.value`);
  await press("New from a save…");
  await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("name-dialog")}`)).toBe(true);
  expect(await inModule(app, PLAYGROUND, `${q("name-submit")}.disabled`)).toBe(true);
  await clickSelector(app, PLAYGROUND, `[data-testid="pick-save"]`);
  await expect.poll(nameValue).toBe("Waystone Camp");
  await expect.poll(() => inModule(app, PLAYGROUND, `${q("name-submit")}.disabled`)).toBe(false);
  await clickSelector(app, PLAYGROUND, `[data-testid="name-cancel"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `!${q("name-dialog")}`)).toBe(true);
  await press("New from a save…");
  await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("name-dialog")}`)).toBe(true);
  await type("Mine");
  expect(await inModule(app, PLAYGROUND, `${q("name-submit")}.disabled`)).toBe(true);
  await clickSelector(app, PLAYGROUND, `[data-testid="pick-save"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `${q("name-submit")}.disabled`)).toBe(false);
  expect(await nameValue()).toBe("Mine");
  await clickSelector(app, PLAYGROUND, `[data-testid="name-cancel"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `!${q("name-dialog")}`)).toBe(true);

  // The plain confirm is not red; a busy one can't be cancelled.
  await press("Share (plain confirm)…");
  await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("confirm-submit")}`)).toBe(true);
  expect(await inModule(app, PLAYGROUND, `${q("confirm-submit")}.dataset.variant`)).toBe("default");
  await clickSelector(app, PLAYGROUND, `[data-testid="confirm-submit"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `!${q("confirm")}`)).toBe(true);
  await press("Slow confirm…");
  await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("confirm-submit")}`)).toBe(true);
  await clickSelector(app, PLAYGROUND, `[data-testid="confirm-submit"]`);
  await expect.poll(() => inModule(app, PLAYGROUND, `${q("confirm-submit")}.disabled && ${q("confirm-cancel")}.disabled`)).toBe(true);
  await expect.poll(() => inModule(app, PLAYGROUND, `!${q("confirm")}`)).toBe(true);
  await app.close();
});




// The pages of the UI Playground are looked at one after another in one panel, so one app serves all of them: each test
// opens its own pages from the side menu and leaves nothing open.
test.describe("ui playground pages", () => {
  test.describe.configure({ mode: "serial" });
  let running: Running;
  test.beforeAll(async () => {
    running = await launch();
    await playgroundReady(running.app, running.page);
  });
  test.afterAll(async () => {
    await running?.app.close();
  });

  test("ui playground: the foundations pages fill up, show the theme's own values and play their motion", async () => {
    const { app } = running;
    const examples = (id: string) => inModule<string[]>(app, PLAYGROUND, `[...${q(`page-${id}`)}.querySelectorAll('section[data-testid^="example-"]')].map((el) => el.dataset.testid.slice(8))`);

    // Every page of the group lists its examples, and none says it is coming.
    const expected: Record<string, string[]> = {
      colours: ["Tokens", "TextOnSurface", "DoDont"],
      text: ["TypeScale", "Weights", "Numbers", "Capitals", "Mono"],
      spacing: ["Scale", "Radius", "NestedCorners", "Depth", "Elevation", "Layers"],
      motion: ["Curves", "Durations", "GameMotion", "Rules", "ReducedMotion"],
      writing: ["FewWords", "Descriptions", "PlainWords", "YouDu", "Names"],
    };
    for (const [id, names] of Object.entries(expected)) {
      await openPage(app, id);
      await expect.poll(() => examples(id)).toEqual(names);
      // Each page shows at least one rule line from the module rules.
      expect(await inModule(app, PLAYGROUND, `${q(`page-${id}`)}.querySelectorAll('[data-testid="example-rule"]').length`)).toBeGreaterThan(0);
    }

    // Colours: all 28 tokens, each with the value the host set on the page.
    await openPage(app, "colours");
    expect(await inModule(app, PLAYGROUND, `document.querySelectorAll('[data-token]').length`)).toBe(28);
    const primary = await inModule<string>(app, PLAYGROUND, `document.documentElement.style.getPropertyValue("--primary").trim()`);
    expect(primary).not.toBe("");
    await expect.poll(() => inModule(app, PLAYGROUND, `document.querySelector('[data-token="primary"]').textContent`)).toContain(primary);

    // Spacing: the corner steps read their pixels from the theme.
    await openPage(app, "spacing");
    expect(await inModule(app, PLAYGROUND, `document.querySelectorAll('[data-step]').length`)).toBe(4);
    await expect.poll(() => inModule(app, PLAYGROUND, `[...document.querySelectorAll('[data-step]')].every((el) => /\\d+px/.test(el.parentElement.textContent))`)).toBe(true);
    // Elevation steps cast a shadow, and the layers read their numbers from the tokens.
    expect(await inModule(app, PLAYGROUND, `[...document.querySelectorAll('[data-testid="elevation-step"]')].map((el) => getComputedStyle(el).boxShadow !== "none")`)).toEqual([true, true, true]);
    await expect
      .poll(() => inModule(app, PLAYGROUND, `["lift", "sticky", "overlay", "floating"].map((name) => document.querySelector('dd[data-token="--layer-' + name + '"]').textContent.trim())`))
      .toEqual(["1", "10", "20", "50"]);

    // Motion: the times come from the tokens, and Play moves the dot (reduced motion jumps there at once).
    await openPage(app, "motion");
    await expect.poll(() => inModule(app, PLAYGROUND, `document.querySelector('[data-token="--duration-move"]').textContent`)).toContain("300 ms");
    const dot = `document.querySelector('[data-token="--duration-menu"] [data-testid="demo-dot"]')`;
    expect(await inModule(app, PLAYGROUND, `getComputedStyle(${dot}).translate`)).toMatch(/^(none|0px)/);
    await inModule(app, PLAYGROUND, `document.querySelector('[data-token="--duration-menu"] button').click()`);
    await expect.poll(() => inModule(app, PLAYGROUND, `getComputedStyle(${dot}).translate`)).toMatch(/^96px/);
  });

  test("ui playground: a select can pick an empty choice, a switch field toggles from its label and menu rows show a line under the name", async () => {
    const { app } = running;
    const text = (testId: string) => inModule<string>(app, PLAYGROUND, `${q(testId)}.textContent.trim()`);

    // Inputs: the empty choice clears the select to "", and its own text shows in the trigger.
    await openPage(app, "pick");
    expect(await text("select-empty")).toContain("Ranger");
    await inModule(app, PLAYGROUND, `${q("select-empty")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
    await expect.poll(() => inModule(app, PLAYGROUND, `document.querySelectorAll('[data-slot="select-item"]').length`)).toBe(3);
    await inModule(app, PLAYGROUND, `(() => { const item = [...document.querySelectorAll('[data-slot="select-item"]')].find((el) => el.textContent.trim() === "No class"); item.focus(); item.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
    await expect.poll(() => text("select-empty-value")).toBe("Value: (empty)");
    expect(await text("select-empty")).toContain("No class");

    // The label toggles the switch, and the line under it describes it.
    await openPage(app, "checks");
    const field = q("switch-field");
    expect(await inModule(app, PLAYGROUND, `${field}.querySelector('[role="switch"]').getAttribute("aria-checked")`)).toBe("true");
    await inModule(app, PLAYGROUND, `${field}.querySelector("label").click()`);
    await expect.poll(() => inModule(app, PLAYGROUND, `${field}.querySelector('[role="switch"]').getAttribute("aria-checked")`)).toBe("false");
    expect(await inModule(app, PLAYGROUND, `document.getElementById(${field}.querySelector('[role="switch"]').getAttribute("aria-describedby")).textContent.trim()`)).toBe("Done to-dos stay in the list, crossed out.");

    // Actions: a menu item with a description shows an icon tile, its name and the line.
    await openPage(app, "menus");
    await inModule(app, PLAYGROUND, `[...${q("page-menus")}.querySelectorAll("button")].find((el) => el.textContent.trim() === "Add").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
    await expect.poll(() => inModule(app, PLAYGROUND, `document.querySelectorAll('[data-slot="dropdown-menu-item"]').length`)).toBe(3);
    expect(await inModule(app, PLAYGROUND, `(() => { const item = document.querySelector('[data-slot="dropdown-menu-item"]'); return [!!item.querySelector('[data-slot="action-row-icon"]'), item.textContent.trim()]; })()`)).toEqual([true, "Import a build Start from a file on your PC."]);

    // Display: the empty state's action list reports the entry that was picked and disables the unavailable one.
    await inModule(app, PLAYGROUND, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await openPage(app, "notices");
    expect(await inModule(app, PLAYGROUND, `[...${q("page-notices")}.querySelectorAll('[data-slot="action-list"] button')].map((el) => el.disabled)`)).toEqual([false, false, true]);
    await clickSelector(app, PLAYGROUND, `[data-testid="start-import"]`);
    await expect.poll(() => text("action-list-picked")).toBe("Picked: import");
  });

  test("ui playground: tabs close with the X and a middle click, reorder by drag, rename in place and scroll with the wheel", async () => {
    const { app } = running;
    await openPage(app, "tabs");
    await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("tab-strip")}`)).toBe(true);

    const strip = `document.querySelector('[data-testid="tab-strip"]')`;
    const labels = () => inModule<string[]>(app, PLAYGROUND, `[...${strip}.querySelectorAll('[data-testid="strip-tab"]')].map((el) => el.textContent.trim())`);
    const tabNamed = (name: string) => `[...${strip}.querySelectorAll('[data-testid="strip-tab"]')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})`;
    const state = () => inModule<string>(app, PLAYGROUND, `${q("strip-state")}.textContent.trim()`);
    await expect.poll(labels).toEqual(["Iron", "Copper", "Steel", "Plastic"]);

    // The X closes a tab; closing the open one opens the tab after it.
    await inModule(app, PLAYGROUND, `${tabNamed("Iron")}.querySelector('[data-testid="strip-tab-close"]').click()`);
    await expect.poll(labels).toEqual(["Copper", "Steel", "Plastic"]);
    await expect.poll(state).toContain("open: Copper");

    // A middle click closes a tab too.
    await inModule(app, PLAYGROUND, `${tabNamed("Steel")}.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true }))`);
    await expect.poll(labels).toEqual(["Copper", "Plastic"]);

    // Dragging a tab past the last one moves it to the end. (Short of its edge the lifted tab is under the pointer
    // itself; Electron 44 only passed there because the row scrolled the lifted tab's overhang into view.)
    await inModule(app, PLAYGROUND, `(() => {
      const from = ${tabNamed("Copper")};
      const to = ${tabNamed("Plastic")}.getBoundingClientRect();
      const box = from.getBoundingClientRect();
      const at = (x) => ({ bubbles: true, cancelable: true, button: 0, clientX: x, clientY: box.top + box.height / 2, pointerId: 1 });
      from.dispatchEvent(new PointerEvent("pointerdown", at(box.left + 10)));
      document.dispatchEvent(new PointerEvent("pointermove", at(box.left + 30)));
      document.dispatchEvent(new PointerEvent("pointermove", at(to.right + 5)));
    })()`);
    await expect.poll(() => inModule(app, PLAYGROUND, `${tabNamed("Plastic")}.dataset.drop`)).toBe("after");
    await inModule(app, PLAYGROUND, `document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, pointerId: 1 }))`);
    await expect.poll(labels).toEqual(["Plastic", "Copper"]);

    // Alt + arrow is the keyboard way.
    await inModule(app, PLAYGROUND, `${tabNamed("Plastic")}.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true }))`);
    await expect.poll(labels).toEqual(["Copper", "Plastic"]);

    // Double-click renames in place; an empty name is not accepted, Escape gives it up.
    const rename = (action: string) => inModule(app, PLAYGROUND, `(() => { const input = ${strip}.querySelector('[data-testid="tab-rename-input"]'); ${action} })()`);
    const typeName = (name: string) => rename(`input.value = ${JSON.stringify(name)}; input.dispatchEvent(new Event("input", { bubbles: true }));`);
    const key = (name: string) => rename(`input.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true }));`);
    await inModule(app, PLAYGROUND, `${tabNamed("Plastic")}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    await expect.poll(() => inModule(app, PLAYGROUND, `!!${strip}.querySelector('[data-testid="tab-rename-input"]')`)).toBe(true);
    expect(await inModule(app, PLAYGROUND, `document.activeElement === ${strip}.querySelector('[data-testid="tab-rename-input"]')`)).toBe(true);
    await typeName("   ");
    await key("Enter");
    expect(await inModule(app, PLAYGROUND, `${strip}.querySelector('[data-testid="tab-rename-input"]').getAttribute("aria-invalid")`)).toBe("true");
    // The reason shows beside the field in the kit's tooltip, and the field points to its alert line.
    await expect.poll(() => inModule(app, PLAYGROUND, `document.getElementById(${strip}.querySelector('[data-testid="tab-rename-input"]').getAttribute("aria-describedby"))?.textContent ?? ""`)).toContain("Give it a name.");
    await typeName("Rubber");
    await key("Enter");
    await expect.poll(labels).toEqual(["Copper", "Rubber"]);
    await inModule(app, PLAYGROUND, `${tabNamed("Rubber")}.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }))`);
    await expect.poll(() => inModule(app, PLAYGROUND, `!!${strip}.querySelector('[data-testid="tab-rename-input"]')`)).toBe(true);
    await typeName("Glass");
    await key("Escape");
    await expect.poll(labels).toEqual(["Copper", "Rubber"]);

    // Delete on a focused tab closes it; the last tab stays.
    await inModule(app, PLAYGROUND, `${tabNamed("Rubber")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }))`);
    await expect.poll(labels).toEqual(["Copper"]);
    await inModule(app, PLAYGROUND, `${q("strip-add")}.click()`);
    await expect.poll(labels).toEqual(["Copper", "New plan 1"]);
    await expect.poll(state).toContain("open: New plan 1");

    // An icon before the name: only the tab that has one shows it, and it stays while the tab is renamed.
    const iconStrip = `document.querySelector('[data-testid="tab-strip-icon"]')`;
    const iconTab = (name: string) => `[...${iconStrip}.querySelectorAll('[data-testid="strip-tab"]')].find((el) => el.textContent.trim() === ${JSON.stringify(name)})`;
    expect(await inModule(app, PLAYGROUND, `!!${iconTab("Iron")}.querySelector('[data-testid="plan-tab-feeds"]')`)).toBe(true);
    expect(await inModule(app, PLAYGROUND, `!${iconTab("Copper")}.querySelector('[data-testid="plan-tab-feeds"]')`)).toBe(true);
    await inModule(app, PLAYGROUND, `${iconTab("Iron")}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    await expect.poll(() => inModule(app, PLAYGROUND, `!!${iconStrip}.querySelector('[data-testid="tab-rename-input"]')`)).toBe(true);
    expect(await inModule(app, PLAYGROUND, `${iconStrip}.querySelector('[data-testid="tab-rename-input"]').value`)).toBe("Iron");
    expect(await inModule(app, PLAYGROUND, `!!${iconStrip}.querySelector('[data-testid="plan-tab-feeds"]')`)).toBe(true);
    await inModule(app, PLAYGROUND, `${iconStrip}.querySelector('[data-testid="tab-rename-input"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`);

    // Too many tabs for the width: the wheel scrolls the row sideways.
    const crowd = `document.querySelector('[data-testid="tab-strip-crowd"] [data-testid="tab-strip-scroller"]')`;
    expect(await inModule(app, PLAYGROUND, `${crowd}.scrollWidth > ${crowd}.clientWidth`)).toBe(true);
    await inModule(app, PLAYGROUND, `${crowd}.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }))`);
    await expect.poll(() => inModule(app, PLAYGROUND, `${crowd}.scrollLeft`)).toBeGreaterThan(0);
  });

  test("ui playground: the segmented control's pill and the tabs' line follow the pick, hide when nothing is picked or disabled, and the tab strip keeps its own line", async () => {
    const { app } = running;
    await openPage(app, "pick");
    await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("segmented-many")}`)).toBe(true);

    const group = `document.querySelector('[data-testid="segmented-many"]')`;
    const pill = `${group}.querySelector('[data-testid="segmented-pill"]')`;
    const picked = `${group}.querySelector('[role="radio"][data-state="checked"]')`;
    const option = (label: string) => `[...${group}.querySelectorAll('[role="radio"]')].find((el) => el.textContent.trim() === ${JSON.stringify(label)})`;
    const mode = () => inModule<string>(app, PLAYGROUND, `${group}.dataset.indicator`);
    // The pill sits exactly on the picked option, to a hundredth of a pixel (Inter's widths are fractions).
    const gap = () =>
      inModule<number>(app, PLAYGROUND, `(() => { const a = ${pill}.getBoundingClientRect(); const b = ${picked}.getBoundingClientRect(); return Math.max(...["left", "top", "width", "height"].map((k) => Math.abs(a[k] - b[k]))); })()`);

    // First paint: placed, not moving.
    await expect.poll(mode).toBe("still");
    expect(await gap()).toBeLessThan(0.05);

    // A click slides (a press, then the click); the pill ends on the new option.
    await inModule(app, PLAYGROUND, `(() => { const el = ${option("Done")}; el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 })); el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); })()`);
    await expect.poll(mode).toBe("slide");
    await expect.poll(gap).toBeLessThan(0.05);

    // The arrow keys jump, and the labels don't fade either.
    await inModule(app, PLAYGROUND, `(() => { const el = ${picked}; el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true })); })()`);
    await expect.poll(mode).toBe("jump");
    expect(await inModule(app, PLAYGROUND, `getComputedStyle(${option("Done")}).transitionProperty`)).toBe("none");
    await expect.poll(gap).toBeLessThan(0.05);

    // The row changes size (a resize, a font arriving): the pill stays on its option.
    await inModule(app, PLAYGROUND, `${group}.style.paddingLeft = "30px"`);
    await expect.poll(gap).toBeLessThan(0.05);

    // Nothing picked, and disabled: no pill.
    const hidden = (label: string) => inModule<string[]>(app, PLAYGROUND, `(() => { const g = document.querySelector('[role="radiogroup"][aria-label=${JSON.stringify(label)}]'); return [g.dataset.indicator, getComputedStyle(g.querySelector('[data-testid="segmented-pill"]')).opacity]; })()`);
    expect(await hidden("Mixed")).toEqual(["off", "0"]);
    expect(await hidden("Locked")).toEqual(["off", "0"]);
    // The first click on a control with nothing picked slides in like every later one (it fades in out of its resting place).
    await inModule(app, PLAYGROUND, `(() => { const el = document.querySelector('[role="radiogroup"][aria-label="Mixed"] [role="radio"]:nth-of-type(2)'); el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 })); el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); })()`);
    expect((await hidden("Mixed"))[0]).toBe("slide");
    await expect.poll(async () => (await hidden("Mixed"))[1]).toBe("1");

    // Display: the tabs' line is one piece in the list and the tab has no border of its own; the closable strip keeps
    // its per-tab border and has no moving line.
    await openPage(app, "tabs");
    await expect.poll(() => inModule(app, PLAYGROUND, `!!${q("tab-strip")}`)).toBe(true);
    const list = `[...document.querySelectorAll('[data-slot="tabs-list"]')].find((el) => el.querySelector('[data-testid="tabs-line"]') && el.textContent.includes("Overview"))`;
    await expect.poll(() => inModule(app, PLAYGROUND, `${list}.dataset.indicator`)).toBe("still");
    expect(await inModule(app, PLAYGROUND, `(() => { const l = ${list}; const line = l.querySelector('[data-testid="tabs-line"]'); const tab = l.querySelector('[role="tab"][data-state="active"]'); const a = line.getBoundingClientRect(); const b = tab.getBoundingClientRect(); return [Math.abs(a.left - b.left) < 0.05, Math.abs(a.width - b.width) < 0.05, Math.abs(a.bottom - b.bottom) < 0.05, getComputedStyle(tab).borderBottomColor]; })()`)).toEqual([true, true, true, "rgba(0, 0, 0, 0)"]);
    const strip = `document.querySelector('[data-testid="tab-strip"]')`;
    expect(await inModule(app, PLAYGROUND, `[!!${strip}.querySelector('.tavora-indicator'), getComputedStyle(${strip}.querySelector('[role="tab"][data-state="active"]')).borderBottomColor !== "rgba(0, 0, 0, 0)"]`)).toEqual([false, true]);
  });
});

test("to-dos: an open menu stays open when a save comes back", async () => {
  const { app, page } = await launch();
  // Side by side: two tabs in one group would leave the first panel out of sight, and a page out of sight draws no
  // frames, so the opening animation of a menu in it only ends if the panel happens to be hidden a moment later.
  await layOutColumns(page, 2);
  await openModule(page, TODOS);
  await openModule(page, TODOS);
  await ready(app, TODOS, "empty", 0);
  await ready(app, TODOS, "empty", 1);
  for (const index of [0, 1]) await expect.poll(() => inModule(app, TODOS, `document.visibilityState`, index)).toBe("visible");
  await addInto(app, TODOS, $(`[data-testid="first-task"]`), "Find the Ancient Crypt");
  await addInto(app, TODOS, $(`[data-testid="group-name-new"]`), "Bosses");
  await expect.poll(() => inModule(app, TODOS, `!!${groupNamed("Bosses")}`, 1)).toBe(true);

  // The to-do's menu with its "Move to group" submenu open.
  const menu = `document.querySelector('[data-slot="dropdown-menu-content"][data-state="open"]')`;
  const sub = `document.querySelector('[data-slot="dropdown-menu-sub-content"][data-state="open"]')`;
  const open = (index: number) => inModule<boolean>(app, TODOS, `!!${menu} && !!${sub}`, index);
  await inModule(app, TODOS, `${taskTitled("Find the Ancient Crypt")}.querySelector('[data-testid="task-menu"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
  // The menu has finished opening (items ignore clicks until then). A failure names what is still playing.
  await expect
    .poll(() => inModule(app, TODOS, `${menu} ? ${menu}.getAnimations().map((one) => one.playState + " " + (one.animationName ?? one.transitionProperty)).join(", ") : "no menu"`))
    .toBe("");
  await inModule(
    app,
    TODOS,
    `(() => { const trigger = ${menu}.querySelector('[data-slot="dropdown-menu-sub-trigger"]'); trigger.focus(); trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); })()`,
  );
  await expect.poll(() => open(0)).toBe(true);

  // This panel saves a change while its menu is open...
  await addInto(app, TODOS, `${groupNamed("Bosses")}.querySelector("form")`, "Defeat Count Geonor");
  await expect.poll(() => taskTitles(app, "", 1)).toEqual(["Find the Ancient Crypt", "Defeat Count Geonor"]);
  // The menu must stay open: nothing closes it, so give a wrong close time to show.
  await page.waitForTimeout(300);
  expect(await open(0)).toBe(true);

  // ...and so does the other panel.
  await addInto(app, TODOS, `${groupNamed("Bosses")}.querySelector("form")`, "Defeat the Executioner", 1);
  await expect.poll(() => taskTitles(app, "", 0)).toEqual(["Find the Ancient Crypt", "Defeat Count Geonor", "Defeat the Executioner"]);
  // As above.
  await page.waitForTimeout(300);
  expect(await open(0)).toBe(true);
  await app.close();
});

test("to-dos: a group gets a color from its menu, and keeps it after a restart", async () => {
  const { app, page, userData } = await launch();
  await openModule(page, TODOS);
  await ready(app, TODOS, "empty");
  await addInto(app, TODOS, $(`[data-testid="first-task"]`), "Find the Ancient Crypt");
  await expect.poll(() => taskTitles(app)).toEqual(["Find the Ancient Crypt"]);

  const header = `${q("group-header")}`;
  const tint = () => inModule<string | null>(app, TODOS, `${header}.getAttribute("data-tint")`);
  expect(await tint()).toBeNull();

  // Tavora draws a module's menu over the panel's place on screen, so the panel must be shown first.
  await waitForShown(app, TODOS);

  // The group's menu is drawn by Tavora above every panel (ui.showMenu). A script click opens nothing;
  // a real key press on the ⋯ button does, and Color is a submenu of it.
  await inModule(app, TODOS, `${q("group-menu")}.click()`);
  // Nothing may open, so there is no state to wait for: give a wrong menu time to show.
  await page.waitForTimeout(300);
  await expect(page.getByTestId("module-menu")).toHaveCount(0);
  await inModule(app, TODOS, `${q("group-menu")}.focus()`);
  await typeInModule(app, TODOS, "\n");
  await expect(page.getByTestId("module-menu")).toBeVisible();
  await expect(page.getByTestId("module-menu-item-rename")).toBeVisible();
  await page.getByTestId("module-menu-sub-3").click();
  await page.getByTestId("module-menu-item-color:blue").click();
  await expect(page.getByTestId("module-menu")).toHaveCount(0);
  await expect.poll(tint).toBe("blue");
  expect(await inModule(app, TODOS, `getComputedStyle(${header}).backgroundColor !== getComputedStyle(${header}.closest("section")).backgroundColor`)).toBe(true);
  await app.close();

  // Saved with the group.
  const again = await launch(userData);
  await openModule(again.page, TODOS);
  await ready(again.app, TODOS, "group-header");
  await expect.poll(() => inModule<string | null>(again.app, TODOS, `${header}.getAttribute("data-tint")`)).toBe("blue");
  await again.app.close();
});

test("clipboard: a module copies a PNG only right after a key press, once, and only a real PNG", async () => {
  const { app, page } = await launch();
  await openModule(page, NOTES);
  await ready(app, NOTES, "editor");

  /** A real key press in the module's page, the way the user would make one. */
  const pressKey = () =>
    app.evaluate(
      async ({ webContents }, moduleId) => {
        const target = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(`tavora-module://${moduleId}/`));
        if (!target) throw new Error("no panel");
        target.sendInputEvent({ type: "keyDown", keyCode: "F24" });
        target.sendInputEvent({ type: "keyUp", keyCode: "F24" });
      },
      NOTES,
    );
  const copy = (picture: "png" | "text") =>
    inModule<number>(
      app,
      NOTES,
      `(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 20;
        canvas.height = 20;
        canvas.getContext("2d").fillRect(0, 0, 20, 20);
        const body = ${picture === "png" ? `await new Promise((resolve) => canvas.toBlob(resolve, "image/png"))` : `new Blob(["not a picture, only words"])`};
        const response = await fetch(new URL("/_clipboard/", location.href), { method: "POST", body });
        return response.status;
      })()`,
    );
  const clipboardTypes = () => app.evaluate(async ({ clipboard }) => (await clipboard.read()).flatMap((item) => item.types));
  // It is the PC's own clipboard: a picture copied before the run must not count as the module's.
  await app.evaluate(({ clipboard }) => clipboard.clear());

  // Without a key press the module is refused, and the clipboard is untouched.
  expect(await copy("png")).toBe(403);
  expect(await clipboardTypes()).not.toContain("image/png");

  // Right after one it works, and the press is used up.
  await pressKey();
  await expect.poll(() => copy("png")).toBe(200);
  expect(await clipboardTypes()).toContain("image/png");
  expect(await copy("png")).toBe(403);

  // Something that is not a PNG is turned away.
  await pressKey();
  await expect.poll(() => copy("text")).toBe(415);
  await app.close();
});

test("calculator: works out sums from keys and the keyboard, and keeps the last results after a restart", async () => {
  const CALCULATOR = "tavora.calculator";
  const { app, page, userData } = await launch();
  await openModule(page, CALCULATOR);
  await ready(app, CALCULATOR, "key-=");
  const text = (testId: string) => inModule<string>(app, CALCULATOR, `${q(testId)}.textContent.trim()`);
  const results = (running = app) =>
    inModule<string[]>(running, CALCULATOR, `[...document.querySelectorAll('[data-testid="history-result"]')].map((el) => el.textContent)`);

  for (const key of ["1", "2", "*", "(", "3", "+", "4"]) await clickSelector(app, CALCULATOR, `[data-testid="key-${key}"]`);
  await expect.poll(() => text("display")).toBe("12×(3+4");
  await expect.poll(() => text("preview")).toBe("= 84");
  await clickSelector(app, CALCULATOR, `[data-testid="key-="]`);
  await expect.poll(() => text("display")).toBe("84");
  await expect.poll(() => results()).toEqual(["84"]);

  // x² works on the result, and big numbers show their thousands.
  await clickSelector(app, CALCULATOR, `[data-testid="key-square"]`);
  await expect.poll(() => text("display")).toBe("84²");
  await expect.poll(() => text("preview")).toBe("= 7,056");
  await clickSelector(app, CALCULATOR, `[data-testid="key-="]`);
  await expect.poll(() => results()).toEqual(["7,056", "84"]);

  // The keyboard works too, and a sum that can't be worked out says why.
  for (const key of ["/", "0", "Enter"]) await inModule(app, CALCULATOR, `window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)} }))`);
  await expect.poll(() => text("preview")).toBe("Can't divide by 0");
  await expect.poll(() => results()).toEqual(["7,056", "84"]);

  await app.close();
  const again = await launch(userData);
  await openWorkspace(again.page, "poe2");
  await expect(panels(again.page, CALCULATOR)).toHaveCount(1);
  await ready(again.app, CALCULATOR, "history-item");
  await expect.poll(() => results(again.app)).toEqual(["7,056", "84"]);
  // Clearing happens at once, with Undo on a toast for a few seconds.
  await clickSelector(again.app, CALCULATOR, `[data-testid="clear-history"]`);
  await expect.poll(() => results(again.app)).toEqual([]);
  await expect.poll(() => inModule(again.app, CALCULATOR, `${q("undo-toast")}?.innerText ?? ""`)).toContain("History cleared");
  await clickSelector(again.app, CALCULATOR, `[data-testid="undo"]`);
  await expect.poll(() => results(again.app)).toEqual(["7,056", "84"]);
  await clickSelector(again.app, CALCULATOR, `[data-testid="clear-history"]`);
  await expect.poll(() => results(again.app)).toEqual([]);

  // The toolbar switches to the Basic keypad and hides the history.
  const shown = (testId: string) => inModule<boolean>(again.app, CALCULATOR, `!!${q(testId)}`);
  await clickSelector(again.app, CALCULATOR, `[data-testid="mode-basic"]`);
  await expect.poll(() => shown("key-square")).toBe(false);
  await clickSelector(again.app, CALCULATOR, `[data-testid="toggle-history"]`);
  await expect.poll(() => shown("history")).toBe(false);
  await again.app.close();
});

test("calculator: settings are one compact page that saves at once, resets with Undo and keeps its choices", async ({}, testInfo) => {
  const CALCULATOR = "tavora.calculator";
  const { app, page, userData } = await launch();
  await openModule(page, CALCULATOR);
  await ready(app, CALCULATOR, "key-=");
  const dialog = page.getByTestId("panel-dialog");
  const inDialog = <T>(script: string) => inModule<T>(app, CALCULATOR, script);
  const text = (testId: string) => inDialog<string>(`${q(testId)}?.textContent.trim() ?? ""`);
  /** Picks an option of the Decimal places list, the way the keyboard does. */
  const pickDecimals = async (option: string) => {
    await inDialog(`${q("options-decimals")}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
    await expect.poll(() => inDialog(`!!${q(`decimals-${option}`)}`)).toBe(true);
    await inDialog(`${q(`decimals-${option}`)}.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
    await expect.poll(() => text("options-decimals")).toBe(option);
  };
  const history = () => inDialog<string[]>(`[...document.querySelectorAll('[data-testid^="history-length-"][data-state="checked"]')].map((el) => el.dataset.testid)`);
  const short = () => inDialog<string>(`${q("options-short")}.getAttribute("aria-checked")`);
  /** The page of the dialog (a module draws in a view of its own, so the window's screenshot shows only the frame). */
  const shoot = async (name: string) => {
    // Lists and toasts finish their little motions first.
    await page.waitForTimeout(600);
    const png = await app.evaluate(async ({ webContents }, moduleId) => {
      const view = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(`tavora-module://${moduleId}/`));
      return view ? (await view.capturePage()).toPNG().toString("base64") : "";
    }, CALCULATOR);
    await writeFile(testInfo.outputPath(`${name}.png`), Buffer.from(png, "base64"));
  };

  // One page in a compact dialog: no menu, no Done, a short line under every setting, Reset and the saved note in the footer.
  await clickSelector(app, CALCULATOR, `[data-testid="options"]`);
  await expect(dialog).toBeVisible();
  await ready(app, CALCULATOR, "settings-dialog");
  expect((await dialog.boundingBox())!.width).toBeLessThan(800);
  expect(await inDialog(`!!document.querySelector('[data-slot="nav-list"]')`)).toBe(false);
  expect(await inDialog(`!!${q("settings-done")}`)).toBe(false);
  const rows = await inDialog<string[]>(`[...document.querySelectorAll('[data-slot="settings-row"]')].map((row) => row.innerText.replace(/\\s+/g, " ").trim())`);
  expect(rows).toHaveLength(3);
  expect(rows[0]).toContain("Decimal places Digits after the point.");
  expect(rows[1]).toContain("Short numbers Like 1.5M.");
  expect(rows[2]).toContain("History keeps Older results drop off.");
  expect(await text("settings-reset")).toBe("Reset this page");
  expect(await text("settings-saved")).toBe("Changes save as you make them.");
  await shoot("calculator-settings-open");

  // Every change saves at once.
  await pickDecimals("2");
  await clickSelector(app, CALCULATOR, `[data-testid="options-short"]`);
  await clickSelector(app, CALCULATOR, `[data-testid="history-length-25"]`);
  await expect.poll(() => text("settings-saved")).toBe("Saved");
  await shoot("calculator-settings-changed");
  expect(await text("options-decimals")).toBe("2");
  expect(await short()).toBe("true");
  expect(await history()).toEqual(["history-length-25"]);

  // Reset puts the three settings back; Undo brings them back.
  await clickSelector(app, CALCULATOR, `[data-testid="settings-reset"]`);
  await expect.poll(() => text("options-decimals")).toBe("Auto");
  expect(await short()).toBe("false");
  expect(await history()).toEqual(["history-length-10"]);
  await expect.poll(() => text("settings-reset-toast")).toContain("Page reset");
  await shoot("calculator-settings-reset");
  await clickSelector(app, CALCULATOR, `[data-testid="settings-reset-undo"]`);
  await expect.poll(() => text("options-decimals")).toBe("2");
  expect(await short()).toBe("true");
  expect(await history()).toEqual(["history-length-25"]);

  // Closing is the dialog's own X; the panel shows results with the choices.
  await page.getByTestId("panel-dialog-close").click();
  await expect(dialog).toHaveCount(0);
  await ready(app, CALCULATOR, "key-=");
  for (const key of ["1", "/", "3"]) await clickSelector(app, CALCULATOR, `[data-testid="key-${key}"]`);
  await expect.poll(() => text("preview")).toBe("= 0.33");

  // The choices are kept after a restart.
  await app.close();
  const again = await launch(userData);
  await openWorkspace(again.page, "poe2");
  await ready(again.app, CALCULATOR, "key-=");
  await clickSelector(again.app, CALCULATOR, `[data-testid="options"]`);
  await ready(again.app, CALCULATOR, "settings-dialog");
  await expect.poll(() => inModule<string>(again.app, CALCULATOR, `${q("options-decimals")}.textContent.trim()`)).toBe("2");
  await again.app.close();
});

test("calculator: keys keep a usable size and the history keeps room, whatever the panel's size", async () => {
  const CALCULATOR = "tavora.calculator";
  const { app, page } = await launch();
  await openModule(page, CALCULATOR);
  await ready(app, CALCULATOR, "key-=");
  // The height of the smallest and biggest key, whether any two keys overlap, and how tall the history is and
  // whether it stays clear of the keypad (it may sit below the fold, where the panel scrolls to it).
  const layout = () =>
    inModule<{ smallest: number; biggest: number; overlap: boolean; history: number; clear: boolean }>(
      app,
      CALCULATOR,
      `(() => {
        const keypad = ${q("keypad")}.getBoundingClientRect();
        const keys = [...${q("keypad")}.children].map((key) => key.getBoundingClientRect());
        const history = ${q("history")}.getBoundingClientRect();
        return {
          smallest: Math.round(Math.min(...keys.map((key) => key.height))),
          biggest: Math.round(Math.max(...keys.map((key) => key.height))),
          overlap: keys.some((a, i) => keys.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)),
          history: Math.round(history.height),
          clear: history.top >= keypad.bottom || history.left >= keypad.right,
        };
      })()`,
    );
  const fits = (history: number, biggest = Infinity) => async () => {
    const now = await layout();
    return now.smallest >= 32 && now.biggest <= biggest && !now.overlap && now.clear && now.history >= history;
  };

  // The smallest window: the panel is too narrow for the history beside the keypad and too short for both.
  await setContentSize(app, 640, 480);
  await expect.poll(fits(160)).toBe(true);
  // Wide but short: the history sits beside the keypad.
  await setContentSize(app, RAIL_WIDTH + 1000, 480);
  await expect.poll(fits(160)).toBe(true);
  // Narrow and tall: the keys stop growing and the history gets the rest (about 400px; the panel's frame takes a few).
  await setContentSize(app, 640, 1000);
  await expect.poll(fits(390, 56)).toBe(true);
  // Without the history, the Basic keypad fits the smallest window whole (Plus has a row more and may scroll there).
  await clickSelector(app, CALCULATOR, `[data-testid="toggle-history"]`);
  await clickSelector(app, CALCULATOR, `[data-testid="mode-basic"]`);
  await setContentSize(app, 640, 480);
  await expect.poll(() => inModule<boolean>(app, CALCULATOR, `${q("calculator-body")}.scrollHeight <= ${q("calculator-body")}.clientHeight`)).toBe(true);
  await app.close();
});

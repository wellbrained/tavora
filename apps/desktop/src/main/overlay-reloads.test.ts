import { describe, expect, it, vi } from "vitest";
import { OverlayReloads } from "./overlay-reloads";

describe("OverlayReloads", () => {
  it("tells the pages of the module that was built, and only those", () => {
    const reloads = new OverlayReloads();
    const map = vi.fn();
    const notes = vi.fn();
    reloads.of("local.map")(map);
    reloads.of("local.notes")(notes);
    reloads.reload("local.map");
    expect([map.mock.calls.length, notes.mock.calls.length]).toEqual([1, 0]);
  });

  it("stops telling a page that stopped listening", () => {
    const reloads = new OverlayReloads();
    const fn = vi.fn();
    const stop = reloads.of("local.map")(fn);
    stop();
    reloads.reload("local.map");
    expect(fn).not.toHaveBeenCalled();
  });

  it("lets a page stop listening while it is being told", () => {
    const reloads = new OverlayReloads();
    const later = vi.fn();
    const stop = reloads.of("local.map")(() => stop());
    reloads.of("local.map")(later);
    reloads.reload("local.map");
    reloads.reload("local.map");
    expect(later).toHaveBeenCalledTimes(2);
  });

  it("goes on with the other pages when one fails to load again", () => {
    const reloads = new OverlayReloads();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const after = vi.fn();
    reloads.of("local.map")(() => {
      throw new Error("gone");
    });
    reloads.of("local.map")(after);
    reloads.reload("local.map");
    expect(after).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

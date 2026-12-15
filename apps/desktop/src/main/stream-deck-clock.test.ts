import { describe, expect, it } from "vitest";
import { clockFace, clockText, counterText } from "./stream-deck-clock";

const clock = (fields: Record<string, unknown>) => ({ kind: "clock", label: "Run", look: {}, clock: { kind: "stopwatch", format: "m:ss", since: null, counted: 0, duration: 0, repeat: false, doneText: "", ...fields }, lastLap: null });

describe("Clock & Counter on keys", () => {
  it("reads a counter, with and without a goal", () => {
    expect(clockFace({ kind: "counter", label: "Deaths", look: {}, value: 17, goal: null }, 0)).toEqual({ kind: "counter", label: "Deaths", value: 17, goal: null });
    expect(clockFace({ kind: "counter", label: "Deaths", look: {}, value: 17, goal: 50 }, 0)).toMatchObject({ goal: 50 });
    expect(counterText(17, null)).toBe("17");
    expect(counterText(17, 50)).toBe("17/50");
  });

  it("counts a running stopwatch from when it started", () => {
    expect(clockFace(clock({ since: 1_000, counted: 5_000 }), 66_500)).toEqual({ kind: "clock", label: "Run", seconds: 70, running: true });
    expect(clockFace(clock({ counted: 5_999 }), 99_999)).toEqual({ kind: "clock", label: "Run", seconds: 5, running: false });
  });

  it("counts a countdown down, stopping at 0 or starting again when it repeats", () => {
    const countdown = { kind: "countdown", duration: 60_000 };
    expect(clockFace(clock({ ...countdown, since: 0 }), 15_500)).toMatchObject({ seconds: 45, running: true });
    expect(clockFace(clock({ ...countdown, since: 0 }), 90_000)).toMatchObject({ seconds: 0, running: false });
    expect(clockFace(clock({ ...countdown, since: 0, repeat: true }), 90_000)).toMatchObject({ seconds: 30, running: true });
  });

  it("leaves out what isn't an item's state", () => {
    expect(clockFace(undefined, 0)).toBeNull();
    expect(clockFace({ kind: "group", look: {}, line: "a" }, 0)).toBeNull();
    expect(clockFace(clock({ counted: "x" }), 0)).toBeNull();
    expect(clockFace(clock({ kind: "countdown", duration: 0 }), 0)).toBeNull();
  });

  it("writes times as m:ss, and h:mm:ss from an hour", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(754)).toBe("12:34");
    expect(clockText(3754)).toBe("1:02:34");
  });
});

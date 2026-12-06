import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchQueue, networkFetchQueue } from "./fetch-queue.js";
import { LIMITS } from "./protocol.js";

class Busy extends Error {
  code = "NETWORK_BUSY";
}

/** A stand-in for Tavora: each request waits until the test answers it, and at most `limit` may run, as in bridge.ts. */
function host(limit: number = LIMITS.maxNetworkInFlight) {
  const running: { name: string; answer(): void }[] = [];
  const sent: string[] = [];
  let most = 0;
  return {
    running,
    sent,
    most: () => most,
    send: (name: string) => () => {
      sent.push(name);
      if (running.length >= limit) return Promise.reject(Object.assign(new Error(`at most ${limit} network requests at once`), { code: "BAD_REQUEST" }));
      return new Promise<string>((resolve) => {
        const entry = { name, answer: () => (running.splice(running.indexOf(entry), 1), resolve(name)) };
        running.push(entry);
        most = Math.max(most, running.length);
      });
    },
  };
}

const queueWith = (options: Partial<Parameters<typeof fetchQueue>[0]> = {}) =>
  fetchQueue({
    slots: 6,
    maxWaiting: 64,
    waitMs: 30_000,
    retryMs: 250,
    busy: (message) => new Busy(message),
    refused: (error) => (error as { code?: string }).code === "BAD_REQUEST",
    ...options,
  });

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("fetchQueue", () => {
  it("sends a burst of 20 six at a time, in the order asked, and every one succeeds", async () => {
    const tavora = host();
    const queue = queueWith();
    const names = Array.from({ length: 20 }, (_, i) => `r${i}`);
    const results = Promise.all(names.map((name) => queue(tavora.send(name))));
    await settle();
    expect(tavora.sent).toEqual(names.slice(0, 6));
    // Answered out of order: the next waiting one still goes first.
    while (tavora.running.length > 0) {
      tavora.running.at(-1)!.answer();
      await settle();
    }
    expect(await results).toEqual(names);
    expect(tavora.sent).toEqual(names);
    expect(tavora.most()).toBe(6);
  });

  it("takes a request out of the queue when its signal aborts while it waits, unsent", async () => {
    const tavora = host();
    const queue = queueWith();
    const running = Array.from({ length: 6 }, (_, i) => queue(tavora.send(`r${i}`)));
    const controller = new AbortController();
    const aborted = queue(tavora.send("aborted"), controller.signal);
    const after = queue(tavora.send("after"));
    await settle();
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    tavora.running[0]!.answer();
    await settle();
    // The slot goes to the one after it; the aborted one is never sent.
    expect(tavora.sent).toEqual(["r0", "r1", "r2", "r3", "r4", "r5", "after"]);
    for (const entry of [...tavora.running]) entry.answer();
    await Promise.all([...running, after]);
  });

  it("refuses a signal that is aborted already, sending nothing", async () => {
    const tavora = host();
    const queue = queueWith();
    await expect(queue(tavora.send("r"), AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    expect(tavora.sent).toEqual([]);
  });

  it("rejects a sent request at once on abort, but keeps its slot until Tavora answers", async () => {
    const tavora = host(1);
    const queue = queueWith({ slots: 1 });
    const controller = new AbortController();
    const first = queue(tavora.send("first"), controller.signal);
    const second = queue(tavora.send("second"));
    await settle();
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await settle();
    expect(tavora.sent).toEqual(["first"]);
    tavora.running[0]!.answer();
    await settle();
    expect(tavora.sent).toEqual(["first", "second"]);
    tavora.running[0]!.answer();
    expect(await second).toBe("second");
  });

  it("fails with NETWORK_BUSY at once when the queue is full", async () => {
    const tavora = host();
    const queue = queueWith({ maxWaiting: 64 });
    const held = Array.from({ length: 6 + 64 }, (_, i) => queue(tavora.send(`r${i}`)));
    await expect(queue(tavora.send("one too many"))).rejects.toMatchObject({ code: "NETWORK_BUSY", message: expect.stringContaining("at most 64") });
    expect(tavora.sent).not.toContain("one too many");
    while (tavora.running.length > 0) {
      tavora.running[0]!.answer();
      await settle();
    }
    expect(await Promise.all(held)).toHaveLength(70);
  });

  it("fails with NETWORK_BUSY when a request waited too long, and the rest go on", async () => {
    const tavora = host(1);
    const queue = queueWith({ slots: 1, waitMs: 1000 });
    const first = queue(tavora.send("first"));
    const late = queue(tavora.send("late"));
    const failed = expect(late).rejects.toMatchObject({ code: "NETWORK_BUSY", message: expect.stringContaining("too long") });
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    tavora.running[0]!.answer();
    expect(await first).toBe("first");
    const next = queue(tavora.send("next"));
    await settle();
    tavora.running[0]!.answer();
    expect(await next).toBe("next");
    expect(tavora.sent).toEqual(["first", "next"]);
  });

  it("sends a request Tavora refused for its limit again shortly, keeping the order", async () => {
    // Requests of the page before a reload still run in Tavora: this page can't see them.
    const tavora = host(6);
    const leftover = Array.from({ length: 6 }, (_, i) => tavora.send(`old${i}`)());
    const queue = queueWith();
    const request = queue(tavora.send("new"));
    await settle();
    expect(tavora.sent.filter((name) => name === "new")).toHaveLength(1);
    tavora.running[0]!.answer();
    await vi.advanceTimersByTimeAsync(250);
    expect(tavora.sent.filter((name) => name === "new")).toHaveLength(2);
    tavora.running.find((entry) => entry.name === "new")!.answer();
    expect(await request).toBe("new");
    for (const entry of [...tavora.running]) entry.answer();
    await Promise.all(leftover);
  });

  it("frees the slot at once when a request is aborted while it waits to be sent again, and keeps the order", async () => {
    const tavora = host(6);
    const leftover = Array.from({ length: 6 }, (_, i) => tavora.send(`old${i}`)());
    const queue = queueWith({ slots: 1 });
    const controller = new AbortController();
    const refused = queue(tavora.send("refused"), controller.signal);
    const second = queue(tavora.send("second"));
    await settle();
    expect(tavora.sent.slice(6)).toEqual(["refused"]);
    controller.abort();
    await expect(refused).rejects.toMatchObject({ name: "AbortError" });
    // The slot went to the next one, which Tavora still refuses; the aborted one is never sent again.
    expect(tavora.sent.slice(6)).toEqual(["refused", "second"]);
    tavora.running[0]!.answer();
    await vi.advanceTimersByTimeAsync(250);
    expect(tavora.sent.slice(6)).toEqual(["refused", "second", "second"]);
    tavora.running.find((entry) => entry.name === "second")!.answer();
    expect(await second).toBe("second");
    for (const entry of [...tavora.running]) entry.answer();
    await Promise.all(leftover);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer behind and ignores an abort after the answer", async () => {
    const tavora = host();
    const queue = queueWith({ slots: 1 });
    const controller = new AbortController();
    const first = queue(tavora.send("first"), controller.signal);
    const second = queue(tavora.send("second"));
    await settle();
    tavora.running[0]!.answer();
    expect(await first).toBe("first");
    controller.abort();
    await settle();
    tavora.running[0]!.answer();
    expect(await second).toBe("second");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up with NETWORK_BUSY when Tavora keeps refusing until the wait is over", async () => {
    const tavora = host(0);
    const queue = queueWith({ waitMs: 1000 });
    const request = queue(tavora.send("r"));
    const failed = expect(request).rejects.toMatchObject({ code: "NETWORK_BUSY" });
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    const tries = tavora.sent.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(tavora.sent.length).toBe(tries);
  });

  it("passes other errors on and frees the slot", async () => {
    const queue = queueWith({ slots: 1 });
    await expect(queue(() => Promise.reject(Object.assign(new Error("no"), { code: "NETWORK_ERROR" })))).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(await queue(() => Promise.resolve("ok"))).toBe("ok");
  });
});

describe("networkFetchQueue", () => {
  it("knows Tavora's refusal by its words, and makes NETWORK_BUSY with the SDK's error", async () => {
    const queue = networkFetchQueue((payload) => Object.assign(new Error(payload.message), { code: payload.code }));
    let tries = 0;
    const request = queue(() => {
      tries++;
      return tries === 1 ? Promise.reject({ code: "BAD_REQUEST", message: "at most 6 network requests at once" }) : Promise.resolve("ok");
    });
    await vi.advanceTimersByTimeAsync(250);
    expect(await request).toBe("ok");
    // Another BAD_REQUEST is passed on as it is.
    await expect(queue(() => Promise.reject({ code: "BAD_REQUEST", message: "message is too large" }))).rejects.toMatchObject({ message: "message is too large" });
  });
});

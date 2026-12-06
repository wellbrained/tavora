// The module's side of network.fetch's limit: Tavora runs at most LIMITS.maxNetworkInFlight requests of one panel at
// once and refuses the next with BAD_REQUEST. Requests over that wait here, in the order they were made, so a burst
// (such as Twitch EventSub subscriptions right after the welcome) goes through instead of failing. Tavora stays the one
// that enforces the limit; this only keeps a module from running into it. The real client (index.ts) and the memory
// host (testing.ts) both use it, so a module behaves the same against either.

import { LIMITS, type ErrorPayload, type NetworkRequest } from "./protocol.js";

/** What `network.fetch(url, init)` takes: the request without its address, and a signal that cancels it. */
export interface NetworkFetchInit extends Omit<NetworkRequest, "url"> {
  /** Cancels the call: one still waiting for a slot leaves the queue unsent; a sent one rejects at once. */
  signal?: AbortSignal;
}

/**
 * Tavora's refusal for its limit, as every Tavora since 0.16.8 words it ("at most 6 network requests at once"). Matched
 * on the words, as the code alone (BAD_REQUEST) also stands for other refusals.
 */
const REFUSED = /network requests at once/;

/** The queue network.fetch goes through, with Tavora's limits. `error` makes the SDK's TavoraError. */
export function networkFetchQueue(error: (payload: ErrorPayload) => Error) {
  return fetchQueue({
    slots: LIMITS.maxNetworkInFlight,
    maxWaiting: LIMITS.maxNetworkWaiting,
    waitMs: LIMITS.networkWaitMs,
    retryMs: 250,
    busy: (message) => error({ code: "NETWORK_BUSY", message }),
    refused: (e) => (e as { code?: unknown } | null)?.code === "BAD_REQUEST" && REFUSED.test(String((e as { message?: unknown }).message)),
  });
}

/** How the queue is set up; networkFetchQueue passes the LIMITS values. */
export interface FetchQueueOptions {
  /** Requests running at once: Tavora's limit. */
  slots: number;
  /** Requests waiting at most; one more fails at once. */
  maxWaiting: number;
  /** How long a request waits for a free slot, counted from the call; then it fails. */
  waitMs: number;
  /**
   * How long a request Tavora still refused for its limit waits before it is sent again. That happens when requests of
   * the panel's page before a reload still run, which this page can't count.
   */
  retryMs: number;
  /** The error for a full queue or a wait that took too long (NETWORK_BUSY). */
  busy(message: string): Error;
  /** Whether an error is Tavora refusing the request for its limit. */
  refused(error: unknown): boolean;
}

/** Why a signal aborted: its reason, or an AbortError where the browser gives none. */
const abortReason = (signal: AbortSignal): unknown => signal.reason ?? new DOMException("The request was cancelled.", "AbortError");

const TOO_LONG = "Waited too long for a free network slot. Space out bursts of requests.";

interface Waiting {
  start(): void;
}

/** Runs requests through at most `slots` at once; the rest wait in order. Returns the function that queues one. */
export function fetchQueue(options: FetchQueueOptions) {
  let running = 0;
  const waiting: Waiting[] = [];

  function next(): void {
    while (running < options.slots && waiting.length > 0) waiting.shift()!.start();
  }

  return function queue<T>(send: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const deadline = Date.now() + options.waitMs;

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let waitTimer: ReturnType<typeof setTimeout> | undefined;
      /** Set while a request Tavora refused waits to be sent again; it holds its slot meanwhile. */
      let retryTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(waitTimer);
        signal?.removeEventListener("abort", onAbort);
        fn();
      };
      const release = () => {
        running--;
        next();
      };

      const entry: Waiting = {
        start() {
          clearTimeout(waitTimer);
          running++;
          void attempt();
        },
      };

      // Aborted while waiting: it leaves the queue. Aborted once sent: the promise rejects at once, but its slot stays
      // taken until Tavora answers, since the request still runs there. Aborted while waiting to be sent again: nothing
      // runs, so the slot is free at once.
      function onAbort() {
        const index = waiting.indexOf(entry);
        if (index >= 0) waiting.splice(index, 1);
        finish(() => reject(abortReason(signal!)));
        if (retryTimer !== undefined) {
          clearTimeout(retryTimer);
          retryTimer = undefined;
          release();
        }
      }

      async function attempt(): Promise<void> {
        retryTimer = undefined;
        let result: { ok: true; value: T } | { ok: false; error: unknown };
        try {
          result = { ok: true, value: await send() };
        } catch (error) {
          result = { ok: false, error };
        }
        if (!result.ok && options.refused(result.error) && !settled) {
          // Tavora still runs requests this page can't see: keep the slot and try again shortly, while there is time.
          const left = deadline - Date.now();
          if (left > options.retryMs) {
            retryTimer = setTimeout(() => void attempt(), options.retryMs);
            return;
          }
          result = { ok: false, error: options.busy(TOO_LONG) };
        }
        const done = result;
        finish(() => (done.ok ? resolve(done.value) : reject(done.error)));
        release();
      }

      signal?.addEventListener("abort", onAbort, { once: true });
      if (running < options.slots && waiting.length === 0) {
        entry.start();
        return;
      }
      if (waiting.length >= options.maxWaiting) {
        finish(() => reject(options.busy(`Too many network requests are waiting (at most ${options.maxWaiting}). Space out bursts of requests.`)));
        return;
      }
      waiting.push(entry);
      waitTimer = setTimeout(() => {
        const index = waiting.indexOf(entry);
        if (index < 0) return;
        waiting.splice(index, 1);
        finish(() => reject(options.busy(TOO_LONG)));
      }, options.waitMs);
    });
  };
}

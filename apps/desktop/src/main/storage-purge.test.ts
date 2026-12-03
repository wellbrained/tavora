import { describe, expect, it, vi } from "vitest";
import type { Session } from "electron";
import { PendingQuestions } from "./pending-questions";
import { StorageOverFlow, viewsInSession, type StorageOverAsk } from "./storage-purge";

const session = (name: string) => ({ name }) as unknown as Session;
const view = (moduleId: string, ses: Session, destroyed = false) => ({ moduleId, view: { webContents: { session: ses, isDestroyed: () => destroyed } } });

it("takes only the module's panels in the session that is over, even when another workspace's is listed first", () => {
  const kept = session("workspace A"), full = session("workspace B");
  const views = [view("m", kept), view("m", full), view("other", full), view("m", full, true)];
  expect(viewsInSession(views, "m", full)).toEqual([views[1]]);
  expect(viewsInSession(views, "m", kept)).toEqual([views[0]]);
});

/** A module page: what happened to it, in order. */
function page(log: string[], name: string) {
  return {
    stop: vi.fn(async () => void log.push(`stop ${name}`)),
    reload: vi.fn(() => void log.push(`reload ${name}`)),
  };
}

/** A session whose clearing is logged, and can be held or made to fail. */
function storage(log: string[], name = "ses") {
  const ses = { clearStorageData: vi.fn(async () => void log.push(`clear ${name}`)) };
  return ses as unknown as Session & { clearStorageData: typeof ses.clearStorageData };
}

/** The flow with the host's question list (queued as host.ts queues it) and owners `installed`. */
function setup(pagesOf: (moduleId: string, ses: Session) => ReturnType<typeof page>[]) {
  const installed = new Map([["m", "alice"], ["n", "bob"]]);
  const live = new Set(["w1", "w2"]);
  const questions = new PendingQuestions({ installedOwner: (moduleId) => installed.get(moduleId), queued: ["folderSave", "storageOver"] });
  const changed = vi.fn();
  const flow = new StorageOverFlow({
    pages: pagesOf,
    owner: (moduleId) => installed.get(moduleId),
    ask: (question: StorageOverAsk) => questions.ask("storageOver", { module: question.moduleId }, question).answer,
    stillThere: (question) => installed.get(question.moduleId) === question.owner && live.has(question.workspaceId),
    changed,
  });
  const shown = () => questions.snapshot().pendingStorageOver;
  const answer = (clear: boolean) => questions.answer<"storageOver">(shown()!.id, clear);
  return { flow, questions, installed, live, changed, shown, answer };
}

/** Lets the flow's awaits run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a module's storage over the limit", () => {
  it("stops the panels at once and clears nothing before the user says so; Clear empties the storage and starts them again", async () => {
    const log: string[] = [];
    const a = page(log, "a"), b = page(log, "b");
    const ses = storage(log);
    const { flow, shown, answer } = setup(() => [a, b]);
    const done = flow.over("m", "w1", ses);
    await settle();
    expect(log).toEqual(["stop a", "stop b"]);
    expect(shown()).toEqual({ id: expect.any(Number), moduleId: "m", workspaceId: "w1" });
    // Held while asked: a panel running with its game isn't started again as after a crash.
    expect(flow.step("m", "w1")).toBe("asking");
    answer(true);
    await done;
    // Stopped once more before the clearing (one may have been started again meanwhile), then started.
    expect(log).toEqual(["stop a", "stop b", "stop a", "stop b", "clear ses", "reload a", "reload b"]);
    expect(flow.step("m", "w1")).toBeUndefined();
    expect(shown()).toBeNull();
  });

  it("Leave it stopped deletes nothing and starts nothing; going over again after a reload asks again", async () => {
    const log: string[] = [];
    const a = page(log, "a");
    const ses = storage(log);
    const { flow, shown, answer } = setup(() => [a]);
    let done = flow.over("m", "w1", ses);
    await settle();
    answer(false);
    await done;
    expect(log).toEqual(["stop a"]);
    expect(ses.clearStorageData).not.toHaveBeenCalled();
    expect(flow.step("m", "w1")).toBeUndefined();
    // The user reloads the panel and it is still over: stopped and asked again.
    done = flow.over("m", "w1", ses);
    await settle();
    expect(log).toEqual(["stop a", "stop a"]);
    expect(shown()?.moduleId).toBe("m");
    answer(false);
    await done;
  });

  it("asks once for several panels of one module, and stops a panel that goes over while it asks without asking again", async () => {
    const log: string[] = [];
    const a = page(log, "a"), b = page(log, "b");
    const ses = storage(log);
    const { flow, questions, shown, answer } = setup(() => [a, b]);
    const first = flow.over("m", "w1", ses);
    // The other panel's watch saw it too.
    const second = flow.over("m", "w1", ses);
    await second;
    const id = shown()!.id;
    // Reloaded by the user while asked: stopped again, the same question.
    await flow.over("m", "w1", ses);
    expect(shown()!.id).toBe(id);
    expect(questions.cancelKind("storageOver")).toBe(1);
    await first;
    expect(ses.clearStorageData).not.toHaveBeenCalled();
    void answer;
  });

  it("asks about two modules one after the other, never both at once", async () => {
    const log: string[] = [];
    const m = page(log, "m"), n = page(log, "n");
    const sesM = storage(log, "m"), sesN = storage(log, "n");
    const { flow, shown, answer } = setup((moduleId) => (moduleId === "m" ? [m] : [n]));
    const doneM = flow.over("m", "w1", sesM);
    const doneN = flow.over("n", "w2", sesN);
    await settle();
    // Both stopped at once; one question shown.
    expect(log).toEqual(["stop m", "stop n"]);
    expect(shown()?.moduleId).toBe("m");
    expect(flow.step("n", "w2")).toBe("asking");
    answer(false);
    await doneM;
    expect(shown()?.moduleId).toBe("n");
    answer(true);
    await doneN;
    expect(sesM.clearStorageData).not.toHaveBeenCalled();
    expect(log.slice(-2)).toEqual(["clear n", "reload n"]);
  });

  it("clears nothing when its panels close, the module goes or Tavora quits while it asks", async () => {
    const log: string[] = [];
    const a = page(log, "a");
    const ses = storage(log);
    const { flow, questions } = setup(() => [a]);
    // The module's last panel closed, or it was removed: its questions end (host.ts moduleGone).
    let done = flow.over("m", "w1", ses);
    await settle();
    questions.cancel({ module: "m" });
    await done;
    expect(ses.clearStorageData).not.toHaveBeenCalled();
    expect(flow.step("m", "w1")).toBeUndefined();
    // Tavora quits: the question is never answered, and nothing was cleared.
    done = flow.over("m", "w1", ses);
    await settle();
    expect(flow.step("m", "w1")).toBe("asking");
    expect(ses.clearStorageData).not.toHaveBeenCalled();
  });

  it("acts on Clear only for the same copy in a workspace that is still there", async () => {
    const log: string[] = [];
    const a = page(log, "a");
    const ses = storage(log);
    const { flow, questions, installed, live, shown, answer } = setup(() => [a]);
    // The workspace went to the Trash while asked.
    let done = flow.over("m", "w1", ses);
    await settle();
    live.delete("w1");
    answer(true);
    await done;
    // Another publisher's copy took the id meanwhile.
    live.add("w1");
    done = flow.over("m", "w1", ses);
    await settle();
    installed.set("m", "mallory");
    // The host ends the question when the owner changes, and the window no longer shows it; answered anyway, it still clears nothing.
    expect(shown()).toBeNull();
    questions.answer<"storageOver">(questions.peek("storageOver")!.id, true);
    await done;
    expect(ses.clearStorageData).not.toHaveBeenCalled();
    expect(a.reload).not.toHaveBeenCalled();
  });

  it("asks nothing for a module that isn't installed any more", async () => {
    const log: string[] = [];
    const ses = storage(log);
    const { flow, installed, shown } = setup(() => [page(log, "a")]);
    installed.delete("m");
    await flow.over("m", "w1", ses);
    expect(log).toEqual(["stop a"]);
    expect(shown()).toBeNull();
    expect(flow.step("m", "w1")).toBeUndefined();
  });

  it("lets the module's panels go again when clearing fails", async () => {
    const log: string[] = [];
    const ses = storage(log);
    ses.clearStorageData.mockRejectedValueOnce(new Error("busy"));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { flow, answer } = setup(() => [page(log, "a")]);
    const done = flow.over("m", "w1", ses);
    await settle();
    answer(true);
    await done;
    expect(flow.step("m", "w1")).toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

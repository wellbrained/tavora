// Measures how long a workspace takes to open, from the click until every panel has drawn and the loading cover is
// gone. Run it after `pnpm build` (it starts the built app in out/, never a packaged one):
//
//   pnpm perf:workspace-open                       3 cold starts, 6 switches in each
//   pnpm perf:workspace-open --starts 5 --switches 10 --steps
//   pnpm perf:workspace-open --modules tavora.notes,tavora.todos
//   pnpm perf:workspace-open --module-dirs ../tavora-modules --workspaces "enshrouded=local.enshrouded,tavora.notes;poe2=local.poe2-builds,tavora.notes"
//
// `--workspaces` names each game workspace by its catalog id (poe2, satisfactory, enshrouded: a game module opens only
// in its own game) with the panels it opens (`module:type` for a panel type); switches go round them in order. Without
// it, poe2 and satisfactory both get `--modules`. `--module-dirs` adds development folders (a tavora-modules checkout
// for the game modules, which load as local.<module>).
//
// It makes a throwaway data folder with two game workspaces of the same panels (7 built-in modules by default, laid out
// side by side so each is in sight), then starts Tavora a few times. "cold" is the workspace Tavora opens as it starts;
// "warm" is switching between the two in a running Tavora (every switch makes the panels' pages anew, so it still
// loads each module). The numbers come from Tavora's own timing log (TAVORA_TIMINGS); `--steps` also prints each
// panel's start, step by step. Compare runs on the same PC, back to back: other programs move the numbers.
//
// The window is the tests' one (TAVORA_HIDDEN: shown, but see-through, click-through and off the taskbar), so the PC
// can be used meanwhile; PERF_VISIBLE=1 shows it. The two give different numbers (the see-through one was about 100 ms
// faster on a switch), so compare runs made the same way. The app is driven through the DevTools protocol on 127.0.0.1 only,
// not Playwright, which changes how windows draw. Every Tavora it starts is stopped, and the data folder deleted
// (--keep keeps it). PERF_JSON=<file> writes every result with its steps.
import { spawn, execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import electron from "electron";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: {
    starts: { type: "string", default: "3" },
    switches: { type: "string", default: "6" },
    modules: { type: "string", default: "tavora.notes,tavora.todos,tavora.calculator,tavora.clock-counter,tavora.system-monitor,tavora.whiteboard,tavora.pdf-viewer" },
    keep: { type: "boolean", default: false },
    steps: { type: "boolean", default: false },
    profile: { type: "string" },
    workspaces: { type: "string" },
    "module-dirs": { type: "string" },
  },
});
const starts = Number(values.starts);
const switches = Number(values.switches);
const modules = values.modules.split(",").filter(Boolean);
/** Each workspace's catalog id and the modules it opens, in the order switches go round them. */
const plan = values.workspaces
  ? values.workspaces.split(";").filter(Boolean).map((entry) => {
      const [id, list = ""] = entry.split("=");
      return { id: id.trim(), modules: list.split(",").map((m) => m.trim()).filter(Boolean) };
    })
  : [
      { id: "poe2", modules },
      { id: "satisfactory", modules },
    ];
const moduleDirs = (values["module-dirs"] ?? "").split(path.delimiter).filter(Boolean).map((dir) => path.resolve(dir));

if (process.platform !== "win32") {
  console.error("This benchmark runs on Windows only (it stops Tavora with taskkill).");
  process.exit(1);
}
if (!existsSync(path.join(desktop, "out", "main", "index.cjs"))) {
  console.error("Build Tavora first: pnpm build");
  process.exit(1);
}

/** The Tavora started last and not stopped yet: stopped at the end even when its start failed half-way. */
let current;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function library() {
  const at = "2026-10-01T12:00:00.000Z";
  const first = plan[0].id;
  const workspace = (id) => ({ id, kind: "game", catalogId: id, name: id, icon: { kind: "monogram", text: id.slice(0, 2).toUpperCase() }, showNews: false, addedAt: at, lastOpenedAt: id === first ? at : null, trashedAt: null });
  return {
    version: 2,
    workspaces: Object.fromEntries(plan.map(({ id }) => [id, workspace(id)])),
    folders: {},
    root: plan.map(({ id }) => ({ kind: "workspace", id })),
    favorites: [],
    sort: "manual",
    rail: { expanded: false, width: 280 },
    startup: "last-workspace",
    lastWorkspaceId: first,
  };
}

/** One running Tavora: its timing lines as they come, and the host page through the DevTools protocol. */
class Run {
  lines = [];
  waiters = [];

  static async start(userData) {
    const run = new Run();
    const port = await freePort();
    const env = { ...process.env, TAVORA_USER_DATA: userData, TAVORA_TIMINGS: "1", TAVORA_HIDDEN: process.env.PERF_VISIBLE ? "0" : "1", TAVORA_LOCALE: "en", TAVORA_STEAM_ICONS_URL: "off", TAVORA_TEST_INSTALLED: "[]", TAVORA_PICTURES_DIR: path.join(userData, "Pictures"), TAVORA_DOCUMENTS_DIR: path.join(userData, "Documents") };
    if (moduleDirs.length) env.TAVORA_MODULE_DIRS = [path.resolve(desktop, "../../examples"), ...moduleDirs].join(path.delimiter);
    delete env.ELECTRON_RUN_AS_NODE;
    run.startedAt = performance.now();
    run.child = spawn(electron, [desktop, `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let buffer = "";
    const take = (chunk) => {
      buffer += chunk.toString("utf8");
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop();
      for (const line of parts) run.take(line);
    };
    run.child.stdout.on("data", take);
    run.child.stderr.on("data", take);
    run.port = port;
    current = run;
    run.page = await run.hostPage();
    return run;
  }

  take(line) {
    this.lines.push({ line, at: performance.now() });
    if (process.env.PERF_VERBOSE) console.log(`    | ${line}`);
    for (const waiter of [...this.waiters]) if (waiter.test(line)) waiter.resolve(line);
  }

  /** The next line (from now on) that matches. */
  next(pattern, ms = 15_000) {
    return new Promise((resolve, reject) => {
      const drop = () => {
        const at = this.waiters.indexOf(waiter);
        if (at >= 0) this.waiters.splice(at, 1);
      };
      const waiter = { test: (line) => pattern.test(line), resolve: (line) => (clearTimeout(timer), drop(), resolve(line)) };
      const timer = setTimeout(() => {
        drop();
        reject(new Error(`no line like ${pattern} within ${ms} ms`));
      }, ms);
      this.waiters.push(waiter);
    });
  }

  /** The lines after `from` that belong to the workspace open logged last (its steps follow it, indented). */
  stepsAfter(index) {
    const out = [];
    for (const { line } of this.lines.slice(index)) if (/^\[tavora\]\s{3}/.test(line)) out.push(line.replace(/^\[tavora\]\s+/, ""));
    return out;
  }

  async hostPage() {
    for (let i = 0; i < 200; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
        const host = list.find((target) => target.type === "page" && target.url.startsWith("tavora-host://app/index.html"));
        if (host) return await Cdp.open(host.webSocketDebuggerUrl);
      } catch {
        // Not up yet.
      }
      await sleep(100);
    }
    throw new Error("the host page never came");
  }

  act(action) {
    return this.page.evaluate(`window.tavoraHost.act(${JSON.stringify(action)})`);
  }

  stop() {
    if (current === this) current = undefined;
    this.page?.close();
    if (this.child.exitCode === null) {
      try {
        execFileSync("taskkill", ["/pid", String(this.child.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        this.child.kill();
      }
    }
  }
}

class Cdp {
  id = 0;
  pending = new Map();

  static open(url) {
    return new Promise((resolve, reject) => {
      const cdp = new Cdp();
      cdp.socket = new WebSocket(url);
      cdp.socket.onopen = () => resolve(cdp);
      cdp.socket.onerror = (error) => reject(error);
      cdp.socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        const call = cdp.pending.get(message.id);
        if (!call) return;
        cdp.pending.delete(message.id);
        if (message.error) call.reject(new Error(message.error.message));
        else call.resolve(message.result);
      };
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }

  close() {
    this.socket?.close();
  }
}

const OPEN = /\[tavora\] workspace open: data (\d+) ms, every panel drawn (\d+) ms, cover fire (?:shown|not shown), cover held (\d+) ms more, views made (\d+) ms before/;

async function measure(run, label, results) {
  const index = run.lines.length;
  const line = await run.next(OPEN, 20_000);
  const [, data, drawn, held, made] = line.match(OPEN).map(Number);
  // From the click (the views are made first) until the cover is gone.
  const total = made + drawn + held;
  // The step lines come right after it.
  await sleep(50);
  results.push({ label, data, drawn, held, made, total, steps: run.stepsAfter(index) });
  console.log(`  ${label.padEnd(18)} views ${String(made).padStart(3)} ms + data ${String(data).padStart(5)} ms + drawn ${String(drawn - data).padStart(4)} ms + cover ${String(held).padStart(3)} ms = ${String(total).padStart(5)} ms`);
  if (values.steps) for (const step of run.stepsAfter(index)) console.log(`      ${step}`);
}

const userData = values.profile ? path.resolve(values.profile) : await mkdtemp(path.join(os.tmpdir(), "tavora-perf-"));
const results = [];
let run;
// Ctrl+C stops the Tavora running now and deletes the data folder, as the end of a run does.
process.once("SIGINT", () => {
  current?.stop();
  if (!values.keep && !values.profile) rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  process.exit(130);
});
try {
  if (!values.profile) {
    await writeFile(path.join(userData, "library.json"), JSON.stringify(library()));
    console.log(`Setting up ${plan.map((w) => `${w.id}: ${w.modules.join(", ")}`).join("; ")} (${userData})`);
    run = await Run.start(userData);
    await sleep(3000);
    // The first workspace last, so Tavora starts on it.
    for (const { id: workspaceId, modules } of [...plan.slice(1), plan[0]]) {
      await run.act({ type: "open-workspace", workspaceId });
      await sleep(1500);
      for (const entry of modules) {
        // A panel type after a colon: local.poe2-builds:gear.
        const [moduleId, panelType] = entry.split(":");
        await run.act({ type: "open-module", moduleId, ...(panelType ? { panelType } : {}) });
        await sleep(400);
      }
      await sleep(3000);
    }
    run.stop();
    run = undefined;
    await sleep(1500);
    // Added panels land as tabs of one group; spread them over a grid, so every one is in sight.
    const file = path.join(userData, "workspace.json");
    const state = JSON.parse(await readFile(file, "utf8"));
    for (const workspace of Object.values(state.workspaces)) {
      const ids = workspace.instances.map((record) => record.instanceId);
      const { width, height } = workspace.layout;
      const columns = Math.ceil(ids.length / 2);
      const children = Array.from({ length: columns }, (_, column) => {
        const panels = ids.slice(column * 2, column * 2 + 2);
        return { kind: "split", size: width / columns, children: panels.map((id) => ({ kind: "group", size: height / panels.length, panels: [id], active: id })) };
      });
      workspace.layout = { width, height, direction: "row", root: { kind: "split", size: height, children } };
    }
    await writeFile(file, JSON.stringify(state));
  }
  for (let start = 1; start <= starts; start++) {
    console.log(`Start ${start}`);
    run = await Run.start(userData);
    await measure(run, `cold ${plan[0].id}`, results);
    let at = 0;
    for (let i = 0; i < switches; i++) {
      await sleep(1500);
      at = (at + 1) % plan.length;
      const measured = measure(run, `warm ${plan[at].id}`, results);
      await run.act({ type: "open-workspace", workspaceId: plan[at].id });
      await measured;
    }
    await sleep(1500);
    run.stop();
    run = undefined;
    await sleep(1500);
  }
} finally {
  current?.stop();
  if (!values.keep && !values.profile) await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => console.warn(`Could not delete ${userData}`));
}

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : NaN;
};
const labels = [...new Set(results.map((result) => result.label))].sort();
// With several workspaces, every switch together too.
if (plan.length > 1) labels.push("warm");
for (const label of labels) {
  const of = results.filter((result) => result.label === label || (label === "warm" && result.label.startsWith("warm ")));
  if (!of.length) continue;
  const totals = of.map((r) => r.total);
  console.log(`${label}: median ${median(totals)} ms from the click to the cover gone (min ${Math.min(...totals)}, max ${Math.max(...totals)}, n=${of.length}); views ${median(of.map((r) => r.made))}, data ${median(of.map((r) => r.data))}, drawn ${median(of.map((r) => r.drawn))}`);
}
if (process.env.PERF_JSON) await writeFile(process.env.PERF_JSON, JSON.stringify(results, null, 2));

import { readFile } from "node:fs/promises";
import { MAX_REPORTED_ERRORS } from "../shared/conversations";
import { writeFileAtomic } from "./fsutil";

/**
 * How often each module's panels stopped with an error on this PC since its installed version, kept in one small file
 * (panel-errors.json). A player who says a module stops working can send this count with the bug report (Contact the
 * developer); it is never sent otherwise. Only the count is kept: no error text, no paths. A new version starts at 0.
 */

/** The file holds at most this many modules; the longest without an error go first. */
const MAX_MODULES = 500;
const MAX_ID = 200;
const MAX_VERSION = 64;

interface Entry {
  version: string;
  errors: number;
  /** When the last error was counted. */
  at: number;
}

export class PanelErrors {
  private entries = new Map<string, Entry>();
  private loaded: Promise<void> | null = null;
  /** Writes go one after the other, so an older count never lands over a newer one. */
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
  ) {}

  private load(): Promise<void> {
    this.loaded ??= readFile(this.file, "utf8").then(
      (text) => {
        try {
          const data = JSON.parse(text) as { v?: unknown; modules?: unknown };
          if (data.v !== 1 || typeof data.modules !== "object" || data.modules === null || Array.isArray(data.modules)) return;
          const read: [string, Entry][] = [];
          for (const [id, raw] of Object.entries(data.modules as Record<string, unknown>)) {
            const entry = raw as Partial<Entry> | null;
            if (id.length > MAX_ID || typeof entry !== "object" || entry === null) continue;
            if (typeof entry.version !== "string" || entry.version.length > MAX_VERSION) continue;
            if (!Number.isSafeInteger(entry.errors) || entry.errors! < 0 || typeof entry.at !== "number" || !Number.isFinite(entry.at)) continue;
            read.push([id, { version: entry.version, errors: Math.min(entry.errors!, MAX_REPORTED_ERRORS), at: entry.at }]);
          }
          // Oldest first, as record keeps them.
          for (const [id, entry] of read.sort((a, b) => a[1].at - b[1].at).slice(-MAX_MODULES)) this.entries.set(id, entry);
        } catch {
          // A file this app cannot read starts again.
        }
      },
      () => undefined,
    );
    return this.loaded;
  }

  /** How often the module's panels stopped with an error since `version`; 0 when none did, or only an older version did. */
  async count(moduleId: string, version: string): Promise<number> {
    await this.load();
    const entry = this.entries.get(moduleId);
    return entry && entry.version === version ? entry.errors : 0;
  }

  /** One of the module's panels stopped with an error while `version` was installed. */
  async record(moduleId: string, version: string): Promise<void> {
    if (moduleId.length > MAX_ID || version.length > MAX_VERSION) return;
    await this.load();
    const entry = this.entries.get(moduleId);
    // At the cap there is nothing new to write, however often a page reloads and throws.
    if (entry && entry.version === version && entry.errors >= MAX_REPORTED_ERRORS) return;
    const errors = entry && entry.version === version ? Math.min(entry.errors + 1, MAX_REPORTED_ERRORS) : 1;
    // Newest last, so the cap below drops the longest quiet ones.
    this.entries.delete(moduleId);
    this.entries.set(moduleId, { version, errors, at: this.now() });
    while (this.entries.size > MAX_MODULES) this.entries.delete(this.entries.keys().next().value!);
    const text = JSON.stringify({ v: 1, modules: Object.fromEntries(this.entries) });
    this.writing = this.writing.then(() => writeFileAtomic(this.file, text).catch(() => undefined));
    await this.writing;
  }
}

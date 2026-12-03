import { readFile, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./fsutil";
import { keepNewerCopy, readJsonOrSetAside, setAside } from "./json";
import { libraryToSave, sanitizeLibrary, type Library } from "./library";
import { isProfileId, sanitizeProfile, type Profile } from "./profile";
import { SAVED_FILES, SavedFile } from "./saved-file";
import { SUPPORTED_VERSIONS } from "./saved-versions";
import type { WindowState } from "./window-state";
import { loadWorkspace, saveWorkspace, workspaceFile, type WorkspaceState } from "./workspace";

// The files the host keeps in the data folder: the library, the workspaces, the profile and the
// window. This module is the only one that knows their names. It reads them, writes them one after
// another, and says which are the user's own (backed up and in the cloud copy) and which library
// settings belong to this PC. Every file's version is in saved-versions.ts, with the rules for raising one.

export const LIBRARY_FILE = "library.json";
export const WORKSPACE_FILE = "workspace.json";
export const PROFILE_FILE = "profile.json";
/** Where the window was; this PC's own, so it is neither backed up nor copied. */
export const WINDOW_FILE = "window.json";

/** The user's own data files: backed up every day and part of the cloud copy. */
export const DATA_FILES = [LIBRARY_FILE, WORKSPACE_FILE, PROFILE_FILE] as const;

export { SUPPORTED_VERSIONS } from "./saved-versions";

/** Library settings that belong to this PC; a cloud copy from another PC never replaces them. */
export const PC_SETTINGS = ["moduleFilesFolder", "developmentFolders", "collapsedDevelopmentFolders", "dialogFolders", "moduleFolders", "steamProfile", "installId", "askedModules", "pc"] as const satisfies readonly (keyof Library)[];

export function libraryFile(userData: string): string {
  return path.join(userData, LIBRARY_FILE);
}

/** Whether there is any saved library yet, so anything to back up. */
export async function hasLibrary(userData: string): Promise<boolean> {
  return stat(libraryFile(userData)).then(
    () => true,
    () => false,
  );
}

/** The saved library, cleaned up; a missing file gives an empty one, and an unreadable one is set aside first. */
export async function loadLibrary(userData: string): Promise<Library> {
  return sanitizeLibrary(await new SavedFile(libraryFile(userData), SAVED_FILES[LIBRARY_FILE]).read());
}

/**
 * Whether the saved library asks for grayscale text. Read before the app is ready, when Chromium
 * still takes the switch, so it is a plain sync read that never sets a broken file aside.
 */
export function readGrayscaleText(userData: string): boolean {
  try {
    const saved: unknown = JSON.parse(readFileSync(libraryFile(userData), "utf8"));
    return (saved as { grayscaleText?: unknown } | null)?.grayscaleText === true;
  } catch {
    return false;
  }
}

/**
 * A file written by a newer Tavora (its `version` is above what this one
 * understands) is copied aside before this version can overwrite it, so
 * going back to an older Tavora never loses what the newer one saved.
 * Returns the copy's path, or null when nothing was needed. Missing and
 * unreadable files are left to the code that reads them.
 */
export async function keepNewerFile(file: string, supportedVersion: number): Promise<string | null> {
  let bytes: Buffer;
  let version: unknown;
  try {
    bytes = await readFile(file);
    version = (JSON.parse(bytes.toString("utf8")) as { version?: unknown } | null)?.version;
  } catch {
    return null;
  }
  if (typeof version !== "number" || !(version > supportedVersion)) return null;
  return keepNewerCopy(file, version, bytes);
}

/**
 * Reads and writes the data files in `userData`. Writes run one after another in the order they were
 * asked for, each with the data as it was then; a failed write is logged and the next one runs.
 * A file waits for at most one write: a newer save while one still waits takes its place, at the end of
 * the line, so a fast caller can't grow the queue and the order stays that of the newest saves.
 * Profile saves are the exception: each is written, as its caller learns whether it landed.
 *
 * A failed write of the library, the workspaces or the window is tried again by itself (RETRY_FIRST_MS, twice as long
 * each time up to RETRY_MAX_MS) until it lands or a newer save of that file takes its place, and `onTrouble` hears
 * when the first file starts failing (true, with the error) and when the last one landed again (false). flush() tries
 * a waiting retry at once, so quitting doesn't skip it.
 */
export class SavedData {
  private saving: Promise<void> = Promise.resolve();
  /** Writes that haven't started, in the order they run, by file (or by profile save). */
  private readonly waiting = new Map<string, { write: () => Promise<void>; what: string }>();
  /** Files whose last write failed, with how long the next retry waits and its timer while it waits. */
  private readonly failing = new Map<string, { write: () => Promise<void>; what: string; delay: number; timer: ReturnType<typeof setTimeout> | undefined }>();
  private draining = false;
  private profileSaves = 0;
  /** Told when saving starts failing (with the first error) and when everything landed again. */
  onTrouble: (failing: boolean, error?: unknown) => void = () => {};
  /** The user's files, kept by the save rules: what each read decides what it may write. */
  private readonly library: SavedFile;
  private readonly workspace: SavedFile;
  private readonly profile: SavedFile;

  constructor(private readonly userData: string) {
    this.library = new SavedFile(libraryFile(userData), SAVED_FILES[LIBRARY_FILE]);
    this.workspace = workspaceFile(this.file(WORKSPACE_FILE));
    this.profile = new SavedFile(this.file(PROFILE_FILE), SAVED_FILES[PROFILE_FILE]);
  }

  /**
   * Copies aside every file in the data folder a newer Tavora wrote, before anything here (a move of old names
   * included) can overwrite it. One that can't be copied now is tried again by the store that reads it.
   */
  async keepNewerFiles(): Promise<void> {
    for (const [name, version] of Object.entries(SUPPORTED_VERSIONS)) {
      await keepNewerFile(path.join(this.userData, name), version).catch(() => null);
    }
  }

  async loadLibrary(): Promise<Library> {
    return sanitizeLibrary(await this.library.read());
  }

  /** The panels and layouts of the workspaces in the library (Trash included), with only panels of installed modules. */
  loadWorkspace(workspaceIds: readonly string[], isInstalled: (moduleId: string) => boolean): Promise<WorkspaceState> {
    return loadWorkspace(this.workspace, workspaceIds, isInstalled);
  }

  /**
   * The profile, and whether there was one. One without a usable id is set aside like an unreadable one, before a
   * new id is made: the id never changes, so the old one is kept.
   */
  async loadProfile(): Promise<{ profile: Profile; saved: boolean }> {
    const file = this.file(PROFILE_FILE);
    let saved = await this.profile.read();
    if (saved !== null && !isProfileId(saved.id)) {
      await setAside(file, true);
      saved = null;
    }
    return { profile: sanitizeProfile(saved), saved: saved !== null };
  }

  loadWindow(): Promise<WindowState | null> {
    return readJsonOrSetAside<WindowState>(this.file(WINDOW_FILE));
  }

  saveLibrary(library: Library): void {
    // Taken as it is now; it is written when its turn comes.
    const fields = structuredClone(libraryToSave(library));
    this.enqueue(() => this.library.write(fields), "library");
  }

  /** Queues the write like the others, and also tells the caller whether it landed. */
  saveProfile(profile: Profile): Promise<void> {
    const fields = structuredClone(profile);
    return new Promise((resolve, reject) => {
      const write = () => this.profile.write(fields).then(resolve, (error: unknown) => {
        reject(error);
        throw error;
      });
      this.enqueue(write, "profile", `profile:${++this.profileSaves}`);
    });
  }

  /** Writes this workspace state as it is when the write runs: the caller hands over a copy it won't change (Workspaces.save makes one). */
  saveWorkspace(workspace: WorkspaceState): void {
    this.enqueue(() => saveWorkspace(this.workspace, workspace), "workspace");
  }

  saveWindow(state: WindowState): void {
    const body = JSON.stringify(state);
    this.enqueue(() => writeFileAtomic(this.file(WINDOW_FILE), body), "window");
  }

  /** Resolves once pending writes, each file's newest data included, are on disk; a failing file is tried once more now. */
  flush(): Promise<void> {
    for (const [slot, entry] of this.failing) {
      if (entry.timer === undefined) continue;
      clearTimeout(entry.timer);
      entry.timer = undefined;
      this.enqueue(entry.write, entry.what, slot);
    }
    return this.saving;
  }

  /** Whether a write failed and is waiting to be tried again. */
  get troubled(): boolean {
    return this.failing.size > 0;
  }

  private file(name: string): string {
    return path.join(this.userData, name);
  }

  private enqueue(write: () => Promise<void>, what: string, slot = what): void {
    // A newer save of a failing file takes the place of its retry.
    const failing = this.failing.get(slot);
    if (failing?.timer !== undefined) {
      clearTimeout(failing.timer);
      failing.timer = undefined;
    }
    // A write still waiting for this file is replaced, and the new one goes to the end of the line.
    this.waiting.delete(slot);
    this.waiting.set(slot, { write, what });
    if (this.draining) return;
    this.draining = true;
    this.saving = this.drain();
  }

  /** Runs the waiting writes one after another until none is left, including those that come in meanwhile. */
  private async drain(): Promise<void> {
    // Saves asked for in this same moment come in first, so a burst of them is one write per file.
    await Promise.resolve();
    try {
      for (let next = this.waiting.entries().next(); !next.done; next = this.waiting.entries().next()) {
        const [slot, { write, what }] = next.value;
        this.waiting.delete(slot);
        await write().then(
          () => this.landed(slot),
          (error: unknown) => {
            console.error(`[tavora] could not save ${what}`, error);
            // Tried again later, unless a newer save of the file already waits; a profile's caller hears it failed.
            if (!slot.startsWith("profile:") && !this.waiting.has(slot)) this.retryLater(slot, write, what, error);
          },
        );
      }
    } finally {
      this.draining = false;
    }
  }

  private retryLater(slot: string, write: () => Promise<void>, what: string, error: unknown): void {
    const before = this.failing.get(slot);
    const delay = before ? Math.min(RETRY_MAX_MS, before.delay * 2) : RETRY_FIRST_MS;
    const first = this.failing.size === 0;
    const entry = { write, what, delay, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      this.enqueue(write, what, slot);
    }, delay);
    entry.timer.unref?.();
    this.failing.set(slot, entry);
    if (first) this.onTrouble(true, error);
  }

  private landed(slot: string): void {
    const entry = this.failing.get(slot);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.failing.delete(slot);
    if (this.failing.size === 0) this.onTrouble(false);
  }
}

/** How long the first retry of a failed write waits. */
export const RETRY_FIRST_MS = 2_000;
/** The longest a retry waits. */
export const RETRY_MAX_MS = 60_000;

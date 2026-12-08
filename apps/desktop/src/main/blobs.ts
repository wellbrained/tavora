// Files (pictures, PDFs and sounds) a module keeps for one workspace, or for every workspace (blobs.app): one folder
// per module and workspace (or `_app`), files named by
// the host (32 hex characters and an extension from what the file turned out to be). A module
// never gives a name or a path; it gets an id back. Reading and writing go through the module's
// own address (see module-view.ts), so a file is never held in memory whole.

import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { BLOB_ID, LIMITS, type BlobInfo, type BlobType, type BlobUsage } from "@tavora/sdk/protocol";
import { HostError } from "./errors";
import { SerialQueue } from "./fsutil";

const EXTENSIONS: Record<BlobType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
};
const TYPE_BY_EXTENSION = new Map(Object.entries(EXTENSIONS).map(([type, extension]) => [extension, type as BlobType]));

/** The id and type of a stored file from its name (`<32 hex>.<extension>`); null for any other name. */
export function parseBlobFileName(name: string): { id: string; type: BlobType } | null {
  const dot = name.indexOf(".");
  const type = TYPE_BY_EXTENSION.get(name.slice(dot + 1));
  const id = name.slice(0, dot);
  return dot === 32 && type && BLOB_ID.test(id) ? { id, type } : null;
}

/** What a file is, judged by its first bytes and nothing the module says. Null for any other kind of file. */
export function sniffType(head: Uint8Array): BlobType | null {
  const is = (offset: number, bytes: number[]) => bytes.every((byte, index) => head[offset + index] === byte);
  if (is(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (is(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (is(0, [0x47, 0x49, 0x46, 0x38]) && (head[4] === 0x37 || head[4] === 0x39) && head[5] === 0x61) return "image/gif";
  if (is(0, [0x52, 0x49, 0x46, 0x46]) && is(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  if (is(0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (is(0, [0x52, 0x49, 0x46, 0x46]) && is(8, [0x57, 0x41, 0x56, 0x45])) return "audio/wav";
  if (is(0, [0x4f, 0x67, 0x67, 0x53])) return "audio/ogg";
  // MP3: an ID3 tag first, or straight away an MPEG audio frame (11 sync bits, a known version, layer III).
  if (is(0, [0x49, 0x44, 0x33])) return "audio/mpeg";
  if (head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0 && ((head[1] ?? 0) & 0x18) !== 0x08 && ((head[1] ?? 0) & 0x06) === 0x02) return "audio/mpeg";
  return null;
}

export interface BlobLimits {
  maxFileBytes: number;
  maxTotalBytes: number;
  /** How long a file may stop coming before it is given up (BLOB_IDLE_MS). */
  idleMs?: number;
}

/**
 * How long an upload may stop coming before it is given up: a write holds the module's files and every move of the
 * pictures folder until it ends, so one that never does must not hold them for good (hunt 2026-11-25 A6).
 */
export const BLOB_IDLE_MS = 30_000;

export const BLOB_LIMITS: BlobLimits = { maxFileBytes: LIMITS.maxBlobBytes, maxTotalBytes: LIMITS.maxBlobsBytes };

/** Enough of a file to tell its kind. */
const HEAD_BYTES = 16;

/** The temp file put() writes first, `<id>.tmp`. */
const TEMP_BLOB = /^[0-9a-f]{32}\.tmp$/;

/** How long a folder move waits for writes it cut off to clean up (close and remove their temp files). */
export const CUT_OFF_MS = 5_000;

/** The files being written across all stores, so moving their folder can wait until none is on its way. */
export class BlobWrites {
  private active = 0;
  private waiting: (() => void)[] = [];
  /** How to stop each write that is on its way, for a folder move that can't wait any longer. */
  private readonly cuts = new Set<() => void>();

  /** A write starts; the answer ends it. `cut`, when given, stops it (finish() calls it for a write that ran too long). */
  begin(cut?: () => void): () => void {
    this.active++;
    if (cut) this.cuts.add(cut);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      if (cut) this.cuts.delete(cut);
      if (--this.active === 0) for (const wake of this.waiting.splice(0)) wake();
    };
  }

  /**
   * For a move of the pictures folder, which refuses new writes while it runs: waits up to `waitMs` for the writes on
   * their way, then cuts off the ones still running (their files are not kept) and waits up to `cutMs` for them to clean
   * up. So a module that keeps uploads open (each may stall BLOB_IDLE_MS) can't keep the move busy (audit L8). False
   * only when a write is still on its way after both.
   */
  async finish(waitMs: number, cutMs: number = CUT_OFF_MS): Promise<boolean> {
    if (await this.idle(waitMs)) return true;
    for (const cut of [...this.cuts]) cut();
    return this.idle(cutMs);
  }

  /** True once no write is on its way; false when one still is after `timeoutMs` (a stream that stalled). */
  idle(timeoutMs: number): Promise<boolean> {
    if (this.active === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((item) => item !== wake);
        resolve(false);
      }, timeoutMs);
      this.waiting.push(wake);
    });
  }
}

export class BlobStore {
  private readonly queue = new SerialQueue();

  /** `dir` is asked for each time, so the folder can be moved while Tavora runs. */
  constructor(
    private readonly dir: () => string,
    private readonly limits: BlobLimits = BLOB_LIMITS,
    /** True while the files are being moved to another folder, when nothing new may be added. */
    private readonly locked: () => boolean = () => false,
    /** What the total is counted over, for the message when it is full. */
    private readonly scope: "workspace" | "app" = "workspace",
    private readonly writes: BlobWrites = new BlobWrites(),
  ) {}

  list(): Promise<BlobInfo[]> {
    return this.queue.run(() => this.scan());
  }

  usage(): Promise<BlobUsage> {
    return this.queue.run(async () => {
      const files = await this.scan();
      return {
        bytes: files.reduce((sum, file) => sum + file.bytes, 0),
        count: files.length,
        maxBytes: this.limits.maxTotalBytes,
        maxFileBytes: this.limits.maxFileBytes,
      };
    });
  }

  /**
   * Stores what the stream delivers. Refused, with nothing left behind, when it is empty, larger than
   * one file may be, would take the module past its total, or is not a picture, PDF or sound of a kind we accept.
   */
  put(body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>, declaredBytes?: number): Promise<BlobInfo> {
    if (this.locked()) return Promise.reject(this.moving());
    if (declaredBytes !== undefined && declaredBytes > this.limits.maxFileBytes) {
      return Promise.reject(this.tooLarge());
    }
    // Counted from now: a move of the folder waits for this write, also while it is still in the queue, and cuts it
    // off when it runs too long.
    const cut = new AbortController();
    const ended = this.writes.begin(() => cut.abort());
    return this.queue.run(async () => {
      // The folder started moving while this waited its turn.
      if (this.locked() || cut.signal.aborted) throw this.moving();
      const used = (await this.scan()).reduce((sum, file) => sum + file.bytes, 0);
      const room = Math.min(this.limits.maxFileBytes, this.limits.maxTotalBytes - used);
      if (room <= 0) throw this.tooMuch();
      const dir = this.dir();
      await mkdir(dir, { recursive: true });

      const id = randomBytes(16).toString("hex");
      const temp = path.join(dir, `${id}.tmp`);
      const handle = await open(temp, "wx");
      let written = 0;
      let type: BlobType | null = null;
      const head: number[] = [];
      try {
        for await (const chunk of untilIdle(body, this.limits.idleMs ?? BLOB_IDLE_MS, cut.signal, () => this.moving())) {
          written += chunk.byteLength;
          if (written > room) throw written > this.limits.maxFileBytes ? this.tooLarge() : this.tooMuch();
          for (let index = 0; head.length < HEAD_BYTES && index < chunk.byteLength; index++) head.push(chunk[index]!);
          if (type === null && head.length >= HEAD_BYTES) {
            type = sniffType(Uint8Array.from(head));
            if (type === null) throw this.notAccepted();
          }
          await handle.write(chunk);
        }
        // Cut off by a folder move while its last piece was written.
        if (cut.signal.aborted) throw this.moving();
        // A file shorter than the head is checked at the end.
        type ??= sniffType(Uint8Array.from(head));
        if (written === 0 || type === null) throw this.notAccepted();
        await handle.close();
        const name = `${id}.${EXTENSIONS[type]}`;
        await rename(temp, path.join(dir, name));
        const info = await stat(path.join(dir, name));
        return { id, bytes: written, type, createdAt: info.birthtime.toISOString() };
      } catch (error) {
        await handle.close().catch(() => undefined);
        await rm(temp, { force: true });
        throw error;
      }
    }).finally(ended);
  }

  /**
   * Removes a file; a missing one is not an error. An id that is not one of ours is refused. Refused like `put` while
   * the folder moves: the move copies every file first, so a delete then would leave its copy in the new folder and the
   * picture would come back (hunt 2026-11-25 A2).
   */
  delete(id: unknown): Promise<void> {
    const valid = this.validId(id);
    if (this.locked()) return Promise.reject(this.moving());
    // Counted from now, as a write: a move waits for it.
    const ended = this.writes.begin();
    return this.queue
      .run(async () => {
        if (this.locked()) throw this.moving();
        const found = await this.find(valid);
        if (found) await rm(found.file, { force: true });
      })
      .finally(ended);
  }

  /** Where a file is and what it is, for serving it. Null when there is no such file. */
  open(id: unknown): Promise<{ file: string; type: BlobType; bytes: number } | null> {
    if (typeof id !== "string" || !BLOB_ID.test(id)) return Promise.resolve(null);
    return this.queue.run(() => this.find(id));
  }

  private validId(id: unknown): string {
    if (typeof id !== "string" || !BLOB_ID.test(id)) throw new HostError("INVALID_PARAMS", "id must be the id of a stored file");
    return id;
  }

  private async find(id: string): Promise<{ file: string; type: BlobType; bytes: number } | null> {
    const dir = this.dir();
    for (const [extension, type] of TYPE_BY_EXTENSION) {
      const file = path.join(dir, `${id}.${extension}`);
      try {
        const info = await stat(file);
        if (info.isFile()) return { file, type, bytes: info.size };
      } catch {
        // Not this extension.
      }
    }
    return null;
  }

  private async scan(): Promise<BlobInfo[]> {
    const dir = this.dir();
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return [];
    }
    const files: BlobInfo[] = [];
    for (const name of names) {
      // Everything is stored one at a time, so a leftover temp file is from a write that was cut off. Only the ones put()
      // makes (`<32 hex>.tmp`) go: another program's .tmp file in this folder (the user's pictures folder) is not ours.
      if (TEMP_BLOB.test(name)) {
        await rm(path.join(dir, name), { force: true });
        continue;
      }
      const parsed = parseBlobFileName(name);
      if (!parsed) continue;
      try {
        const info = await stat(path.join(dir, name));
        if (info.isFile()) files.push({ id: parsed.id, bytes: info.size, type: parsed.type, createdAt: info.birthtime.toISOString() });
      } catch {
        // Removed while we looked.
      }
    }
    return files.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  private moving(): HostError {
    return new HostError("INTERNAL", "pictures are being moved to another folder; try again in a moment");
  }

  private tooLarge(): HostError {
    return new HostError("QUOTA_EXCEEDED", `a file can be at most ${this.limits.maxFileBytes} bytes`);
  }

  private tooMuch(): HostError {
    return new HostError("QUOTA_EXCEEDED", `files are limited to ${this.limits.maxTotalBytes} bytes per module and ${this.scope === "app" ? "for every workspace together" : "workspace"}`);
  }

  private notAccepted(): HostError {
    return new HostError("INVALID_PARAMS", "only PNG, JPEG, GIF and WebP pictures, PDF files and MP3, Ogg and WAV sounds can be stored");
  }
}

/**
 * The pieces of `body`, given up with an error when none comes for `idleMs`, or with `cutError()` once `cut` aborts (a
 * folder move cut the write off). A request body (a web stream) is read and, on giving up, cancelled with its reader: a
 * pending read of a stream that stalled never settles, and return() on its iterator would wait for it.
 */
export async function* untilIdle(body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>, idleMs: number, cut: AbortSignal, cutError: () => Error): AsyncGenerator<Uint8Array> {
  const stream = "getReader" in body ? body.getReader() : null;
  const pieces = stream ? null : (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
  const next = (): Promise<IteratorResult<Uint8Array>> => (stream ? stream.read() : pieces!.next()) as Promise<IteratorResult<Uint8Array>>;
  let ended = false;
  try {
    for (;;) {
      if (cut.aborted) throw cutError();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onCut: (() => void) | undefined;
      const idle = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new HostError("INTERNAL", "the file stopped coming; try again")), idleMs);
        onCut = () => reject(cutError());
        cut.addEventListener("abort", onCut, { once: true });
      });
      let piece: IteratorResult<Uint8Array>;
      try {
        piece = await Promise.race([next(), idle]);
      } finally {
        clearTimeout(timer);
        cut.removeEventListener("abort", onCut!);
      }
      if (piece.done) {
        ended = true;
        return;
      }
      yield piece.value;
    }
  } finally {
    // Ends the body too when it was given up or refused; its own wait is never awaited.
    if (!ended) {
      if (stream) void stream.cancel().catch(() => undefined);
      else void Promise.resolve(pieces!.return?.()).catch(() => undefined);
    }
  }
}

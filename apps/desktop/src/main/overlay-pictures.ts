// Overlay pictures (apps/docs/guide/security.md, "Overlay pictures"): a module's panel hands a picture to Tavora
// (overlay.pictures.put, POST /_overlay-pictures/ on the panel's own address), and the module's overlay pages show it from
// `_pictures/<id>` next to them, on the game overlay scheme (game-overlay-page.ts) and on each Stream overlay link
// (overlays.ts). Kept in memory only, never on disk, per module (publisher and id) and workspace. Tavora reads each
// picture's kind and size from its own bytes (pictureHeader in the SDK), picks its id from them, and serves it with that
// kind only, so an overlay page can show nothing but a picture of its own module that is no bigger than 1024 × 1024 pixels.

import { createHash } from "node:crypto";
import { LIMITS, OVERLAY_PICTURE_ID, OVERLAY_PICTURE_PATH, pictureHeader, type ErrorCode, type OverlayPictureInfo, type OverlayPictureType } from "@tavora/sdk/protocol";
import { BLOB_IDLE_MS, untilIdle } from "./blobs";
import { json } from "./clipboard-http";
import { HostError } from "./errors";

/** Whose pictures: a module, by its publisher and id, in one workspace. */
export interface PictureScope {
  owner: string;
  moduleId: string;
  workspaceId: string;
}

/** A picture Tavora keeps, as it serves it. */
export interface OverlayPicture extends OverlayPictureInfo {
  type: OverlayPictureType;
  bytes: Uint8Array;
}

export interface OverlayPictureLimits {
  /** One picture's bytes. */
  maxPictureBytes: number;
  /** Its width and its height, in pixels. */
  maxPictureSide: number;
  /** Pictures of one module in one workspace. */
  maxPictures: number;
  /** Their bytes together. */
  maxScopeBytes: number;
  /** The bytes of every module's pictures together. */
  maxTotalBytes: number;
  /** What one module may hand over in a minute, in every workspace together. */
  maxBytesPerMinute: number;
  /** Pictures one module may hand over at once, in every workspace together. */
  maxUploads: number;
  /** Pictures one module may hand over in a minute, in every workspace together, refused ones too. */
  maxUploadsPerMinute: number;
  /** What each handover counts as at least toward `maxBytesPerMinute`, refused ones too, so tiny ones cost as well. */
  minUploadBytes: number;
  /** How long a picture may stop coming before it is given up. */
  idleMs: number;
}

export const OVERLAY_PICTURE_LIMITS: OverlayPictureLimits = {
  maxPictureBytes: LIMITS.maxOverlayPictureBytes,
  maxPictureSide: LIMITS.maxOverlayPictureSide,
  maxPictures: LIMITS.maxOverlayPictures,
  maxScopeBytes: LIMITS.maxOverlayPicturesBytes,
  maxTotalBytes: LIMITS.maxOverlayPicturesTotalBytes,
  maxBytesPerMinute: LIMITS.maxOverlayPictureBytesPerMinute,
  maxUploads: LIMITS.maxOverlayPictureUploads,
  maxUploadsPerMinute: LIMITS.maxOverlayPictureUploadsPerMinute,
  minUploadBytes: 4 * 1024,
  idleMs: BLOB_IDLE_MS,
};

/** The seconds a module's handovers count for. */
const WINDOW_SECONDS = 60;

/** Refused handovers, with the HTTP status the panel gets for them. */
export class OverlayPictureError extends HostError {
  constructor(
    code: ErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(code, message);
  }
}

interface Entry {
  scope: PictureScope;
  /** The scope's key and the id: where it is in `order` and in its module's list. */
  key: string;
  picture: OverlayPicture;
}

interface Kept {
  scope: PictureScope;
  /** By id, the one used longest ago first. */
  pictures: Map<string, Entry>;
  bytes: number;
}

/**
 * What one module handed over in the last minute, in every workspace, and how many handovers are on their way. One entry
 * per second that had any, oldest first, so it never holds more than a minute's seconds; `bytes` and `uploads` are their
 * totals.
 */
interface Sender {
  running: number;
  seconds: { second: number; bytes: number; uploads: number }[];
  bytes: number;
  uploads: number;
}

/** A handover on its way; its module or workspace going away, or the panel clearing its pictures, stops it at once. */
interface Upload {
  scope: PictureScope;
  stop: AbortController;
}

const scopeKey = (scope: PictureScope) => JSON.stringify([scope.owner, scope.moduleId, scope.workspaceId]);
const moduleKey = (scope: Pick<PictureScope, "owner" | "moduleId">) => JSON.stringify([scope.owner, scope.moduleId]);
const sameScope = (a: PictureScope, b: PictureScope) => a.owner === b.owner && a.moduleId === b.moduleId && a.workspaceId === b.workspaceId;

/** The pictures of every module, in memory. One for the whole app: the per-module and overall limits are counted here. */
export class OverlayPictures {
  private readonly kept = new Map<string, Kept>();
  /** Every picture, the one used longest ago first, for the limit over all modules. */
  private readonly order = new Map<string, Entry>();
  /** Every picture of each module (in any workspace), the one used longest ago first. */
  private readonly byModule = new Map<string, Map<string, Entry>>();
  private total = 0;
  private readonly senders = new Map<string, Sender>();
  private readonly uploads = new Set<Upload>();

  constructor(
    private readonly limits: OverlayPictureLimits = OVERLAY_PICTURE_LIMITS,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Keeps the picture `body` delivers for `scope`'s overlay pages. Refused with PERMISSION_DENIED once `current` says the
   * scope is gone (its module isn't installed under that publisher, or its workspace was deleted); with QUOTA_EXCEEDED
   * past one picture's bytes (while it comes, before more is read), and past what the module may hand over in a minute
   * or at once; with INVALID_PARAMS for an empty body and for anything but a PNG, GIF, WebP, JPEG or still AVIF up to the
   * size in pixels. The same bytes give the same id and are kept once; when the module's pictures in the workspace, or
   * every module's, are full, the ones used longest ago go.
   */
  async put(scope: PictureScope, body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>, options: { current: () => boolean; declaredBytes?: number | undefined }): Promise<OverlayPictureInfo> {
    const { limits } = this;
    if (!options.current()) throw gone();
    const sender = this.senderOf(scope);
    // Every handover counts, refused ones too, and at least its minimum, so a stream of tiny ones runs out as well.
    this.charge(sender, limits.minUploadBytes, 1);
    if (sender.uploads > limits.maxUploadsPerMinute) {
      throw new OverlayPictureError("QUOTA_EXCEEDED", `a module can hand over ${limits.maxUploadsPerMinute} overlay pictures a minute; try again later`, 429);
    }
    if (sender.bytes > limits.maxBytesPerMinute) throw this.tooFast();
    if (sender.running >= limits.maxUploads) {
      throw new OverlayPictureError("QUOTA_EXCEEDED", `a module can hand over ${limits.maxUploads} overlay pictures at once; try again when one is done`, 429);
    }
    if (options.declaredBytes !== undefined && options.declaredBytes > limits.maxPictureBytes) throw this.tooLarge();
    const upload: Upload = { scope: { ...scope }, stop: new AbortController() };
    sender.running++;
    this.uploads.add(upload);
    try {
      const parts: Uint8Array[] = [];
      let size = 0;
      let charged = limits.minUploadBytes;
      const removed = () => new HostError("INTERNAL", "the module's overlay pictures were removed while this one came");
      for await (const chunk of untilIdle(body, limits.idleMs, upload.stop.signal, removed)) {
        size += chunk.byteLength;
        // Counted as it comes, not when the handover started.
        if (size > charged) {
          this.charge(sender, size - charged, 0);
          charged = size;
        }
        if (size > limits.maxPictureBytes) throw this.tooLarge();
        if (sender.bytes > limits.maxBytesPerMinute) throw this.tooFast();
        parts.push(chunk);
      }
      if (upload.stop.signal.aborted) throw removed();
      if (!options.current()) throw gone();
      if (size === 0) throw new OverlayPictureError("INVALID_PARAMS", "send the picture as the request body", 400);
      const bytes = concat(parts, size);
      const header = pictureHeader(bytes);
      if (!header) throw new OverlayPictureError("INVALID_PARAMS", "only PNG, GIF, WebP, JPEG and still AVIF pictures can be shown on overlays", 415);
      if (header.width > limits.maxPictureSide || header.height > limits.maxPictureSide) {
        throw new OverlayPictureError("INVALID_PARAMS", `an overlay picture can be at most ${limits.maxPictureSide} × ${limits.maxPictureSide} pixels`, 415);
      }
      const id = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
      const picture = this.keep(scope, { id, type: header.type, width: header.width, height: header.height, bytes });
      return { id: picture.id, width: picture.width, height: picture.height };
    } finally {
      sender.running--;
      this.uploads.delete(upload);
    }
  }

  /** The picture `id` of `scope`, which counts as used now; null for one it doesn't have (any more). */
  get(scope: PictureScope, id: string): OverlayPicture | null {
    if (!OVERLAY_PICTURE_ID.test(id)) return null;
    const entry = this.kept.get(scopeKey(scope))?.pictures.get(id);
    if (!entry) return null;
    this.touch(entry);
    return entry.picture;
  }

  /** Drops one picture of `scope`; nothing happens when there is none. */
  delete(scope: PictureScope, id: string): void {
    const entry = this.kept.get(scopeKey(scope))?.pictures.get(id);
    if (entry) this.drop(entry);
  }

  /** Drops every picture of `scope` (overlay.clearPictures), and stops the ones on their way for it. */
  clear(scope: PictureScope): void {
    this.forget((other) => sameScope(other, scope));
  }

  /** Drops the pictures of every scope matching `test`, and stops the ones on their way for it. */
  forget(test: (scope: PictureScope) => boolean): void {
    for (const kept of [...this.kept.values()]) {
      if (test(kept.scope)) for (const entry of [...kept.pictures.values()]) this.drop(entry);
    }
    for (const upload of this.uploads) if (test(upload.scope)) upload.stop.abort();
  }

  /** The module was removed, or its data deleted. */
  forgetModule(owner: string, moduleId: string): void {
    this.forget((scope) => scope.owner === owner && scope.moduleId === moduleId);
  }

  /** The workspace was deleted. */
  forgetWorkspace(workspaceId: string): void {
    this.forget((scope) => scope.workspaceId === workspaceId);
  }

  /** Keeps only the pictures of modules installed now under the same publisher: one removed or replaced by another publisher's loses them. */
  keepInstalled(installedOwner: (moduleId: string) => string | undefined): void {
    this.forget((scope) => installedOwner(scope.moduleId) !== scope.owner);
  }

  /** How many pictures `scope` has and their bytes, or every module's together. */
  usage(scope?: PictureScope): { count: number; bytes: number } {
    if (!scope) return { count: this.order.size, bytes: this.total };
    const kept = this.kept.get(scopeKey(scope));
    return { count: kept?.pictures.size ?? 0, bytes: kept?.bytes ?? 0 };
  }

  private keep(scope: PictureScope, picture: OverlayPicture): OverlayPicture {
    const key = scopeKey(scope);
    let kept = this.kept.get(key);
    if (!kept) this.kept.set(key, (kept = { scope: { ...scope }, pictures: new Map(), bytes: 0 }));
    const existing = kept.pictures.get(picture.id);
    if (existing) {
      this.touch(existing);
      return existing.picture;
    }
    const entry: Entry = { scope: kept.scope, key: `${key}\n${picture.id}`, picture };
    kept.pictures.set(picture.id, entry);
    kept.bytes += picture.bytes.byteLength;
    this.order.set(entry.key, entry);
    const mine = this.byModule.get(moduleKey(scope)) ?? new Map<string, Entry>();
    this.byModule.set(moduleKey(scope), mine);
    mine.set(entry.key, entry);
    this.total += picture.bytes.byteLength;
    // Full: the ones used longest ago go, never the one just handed over.
    while (kept.pictures.size > 1 && (kept.pictures.size > this.limits.maxPictures || kept.bytes > this.limits.maxScopeBytes)) {
      this.drop(kept.pictures.values().next().value!);
    }
    // Every module's together: the module's own go first (in any workspace), so it can't push out another's; only when
    // it has no other, the one used longest ago of any module.
    while (this.order.size > 1 && this.total > this.limits.maxTotalBytes) {
      const own = mine.size > 1 ? mine.values().next().value! : undefined;
      this.drop(own ?? this.order.values().next().value!);
    }
    return picture;
  }

  /** Used now: it goes to the end of every list. */
  private touch(entry: Entry): void {
    const kept = this.kept.get(scopeKey(entry.scope))!;
    kept.pictures.delete(entry.picture.id);
    kept.pictures.set(entry.picture.id, entry);
    this.order.delete(entry.key);
    this.order.set(entry.key, entry);
    const mine = this.byModule.get(moduleKey(entry.scope))!;
    mine.delete(entry.key);
    mine.set(entry.key, entry);
  }

  private drop(entry: Entry): void {
    const key = scopeKey(entry.scope);
    const kept = this.kept.get(key);
    if (!kept?.pictures.delete(entry.picture.id)) return;
    kept.bytes -= entry.picture.bytes.byteLength;
    if (kept.pictures.size === 0) this.kept.delete(key);
    this.order.delete(entry.key);
    const mine = this.byModule.get(moduleKey(entry.scope));
    mine?.delete(entry.key);
    if (mine?.size === 0) this.byModule.delete(moduleKey(entry.scope));
    this.total -= entry.picture.bytes.byteLength;
  }

  /** The module's count, up to now; modules with nothing left in the last minute and nothing on its way are forgotten. */
  private senderOf(scope: PictureScope): Sender {
    const key = moduleKey(scope);
    for (const [other, sender] of this.senders) {
      if (other === key) continue;
      this.trim(sender);
      if (sender.running === 0 && sender.seconds.length === 0) this.senders.delete(other);
    }
    let sender = this.senders.get(key);
    if (!sender) this.senders.set(key, (sender = { running: 0, seconds: [], bytes: 0, uploads: 0 }));
    this.trim(sender);
    return sender;
  }

  private charge(sender: Sender, bytes: number, uploads: number): void {
    this.trim(sender);
    const second = Math.floor(this.now() / 1000);
    let last = sender.seconds.at(-1);
    if (last?.second !== second) sender.seconds.push((last = { second, bytes: 0, uploads: 0 }));
    last.bytes += bytes;
    last.uploads += uploads;
    sender.bytes += bytes;
    sender.uploads += uploads;
  }

  /** Seconds a minute ago or longer stop counting. */
  private trim(sender: Sender): void {
    const since = Math.floor(this.now() / 1000) - WINDOW_SECONDS;
    while (sender.seconds.length > 0 && sender.seconds[0]!.second <= since) {
      const old = sender.seconds.shift()!;
      sender.bytes -= old.bytes;
      sender.uploads -= old.uploads;
    }
  }

  private tooLarge(): OverlayPictureError {
    return new OverlayPictureError("QUOTA_EXCEEDED", `an overlay picture can be at most ${this.limits.maxPictureBytes} bytes`, 413);
  }

  private tooFast(): OverlayPictureError {
    return new OverlayPictureError("QUOTA_EXCEEDED", `a module can hand over ${this.limits.maxBytesPerMinute} bytes of overlay pictures a minute; try again later`, 429);
  }
}

const gone = () => new OverlayPictureError("PERMISSION_DENIED", "this panel's module or workspace is gone; open it again", 403);

function concat(parts: Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

/**
 * POST /_overlay-pictures/ on a module's own address: the picture in the body, its id and size back (or `{ error }`).
 * `current` says whether the panel's module and workspace are still there.
 */
export async function serveOverlayPicturePut(store: OverlayPictures, scope: PictureScope, request: Request, current: () => boolean): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    const length = Number(request.headers.get("content-length"));
    if (!request.body || request.headers.get("content-length") === "0") throw new OverlayPictureError("INVALID_PARAMS", "send the picture as the request body", 400);
    return json(201, await store.put(scope, request.body, { current, declaredBytes: Number.isFinite(length) && length > 0 ? length : undefined }));
  } catch (error) {
    if (error instanceof OverlayPictureError) return json(error.status, { error: error.toPayload() });
    if (error instanceof HostError) return json(400, { error: error.toPayload() });
    console.error("[tavora] overlay picture error", error);
    return json(500, { error: { code: "INTERNAL", message: "internal error" } });
  }
}

/**
 * The id an overlay page asks for at `pathname`: undefined when it is no picture address (one ending in
 * `/_pictures/<something>`, from any folder, so a stylesheet in a folder or a page that changed its address still reaches
 * it), null for one that is but names no picture (404 then).
 */
export function pictureIdOf(pathname: string): string | null | undefined {
  const marker = `/${OVERLAY_PICTURE_PATH}`;
  const at = pathname.lastIndexOf(marker);
  if (at < 0) return undefined;
  const id = pathname.slice(at + marker.length);
  if (id.includes("/")) return undefined;
  return OVERLAY_PICTURE_ID.test(id) ? id : null;
}

/**
 * How a picture is served to an overlay page: as the kind Tavora read from its bytes, never sniffed as anything else,
 * never kept, and never run or shown as a page (its own policy is empty and sandboxed). Only the page's own origin may
 * load it.
 */
export function pictureHeaders(picture: OverlayPicture): Record<string, string> {
  return {
    "Content-Type": picture.type,
    "Content-Length": String(picture.bytes.byteLength),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
}

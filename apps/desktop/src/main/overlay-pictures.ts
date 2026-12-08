// Overlay pictures (docs/features/overlay-pictures.md in the vault, apps/docs/guide/security.md "Overlay pictures"): a
// module's panel hands a picture to Tavora (overlay.pictures.put, POST /_overlay-pictures/ on the panel's own address),
// and the module's overlay pages show it from `_pictures/<id>` next to them, on the game overlay scheme
// (game-overlay-page.ts) and on each Stream overlay link (overlays.ts). Kept in memory only, never on disk, per module
// (publisher and id) and workspace. Tavora reads each picture's kind and size from its own bytes (pictureHeader in the
// SDK), picks its id from them, and serves it with that kind only, so an overlay page can show nothing but a picture of
// its own module that is no bigger than 1024 × 1024 pixels.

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
  idleMs: BLOB_IDLE_MS,
};

const MINUTE_MS = 60_000;

interface Entry {
  scope: PictureScope;
  /** The scope's key and the id: where it is in `order`. */
  key: string;
  picture: OverlayPicture;
}

interface Kept {
  scope: PictureScope;
  /** By id, the one used longest ago first. */
  pictures: Map<string, Entry>;
  bytes: number;
}

/** What one module handed over lately and hands over now, in every workspace. */
interface Sender {
  running: number;
  /** Each handover of the last minute: when it started and how many bytes came so far. */
  recent: { at: number; bytes: number }[];
}

/** A handover on its way; the module or workspace going away cuts it off, so it can't bring a picture back after that. */
interface Upload {
  scope: PictureScope;
  cut: boolean;
}

const scopeKey = (scope: PictureScope) => JSON.stringify([scope.owner, scope.moduleId, scope.workspaceId]);
const senderKey = (scope: Pick<PictureScope, "owner" | "moduleId">) => JSON.stringify([scope.owner, scope.moduleId]);

/** The pictures of every module, in memory. One for the whole app: the per-module and overall limits are counted here. */
export class OverlayPictures {
  private readonly kept = new Map<string, Kept>();
  /** Every picture, the one used longest ago first, for the limit over all modules. */
  private readonly order = new Map<string, Entry>();
  private total = 0;
  private readonly senders = new Map<string, Sender>();
  private readonly uploads = new Set<Upload>();

  constructor(
    private readonly limits: OverlayPictureLimits = OVERLAY_PICTURE_LIMITS,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Keeps the picture `body` delivers for `scope`'s overlay pages. Refused with QUOTA_EXCEEDED past one picture's bytes
   * (while it comes, before more is read), past what the module may hand over in a minute or at once; with INVALID_PARAMS
   * for anything but a PNG, GIF, WebP, JPEG or AVIF up to the size in pixels. The same bytes give the same id and are kept
   * once; when the module's pictures in the workspace, or every module's, are full, the ones used longest ago go.
   */
  async put(scope: PictureScope, body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>, declaredBytes?: number): Promise<OverlayPictureInfo> {
    const { limits } = this;
    if (declaredBytes !== undefined && declaredBytes > limits.maxPictureBytes) throw this.tooLarge();
    const key = senderKey(scope);
    const sender = this.senders.get(key) ?? { running: 0, recent: [] };
    this.senders.set(key, sender);
    this.forgetOld(sender);
    if (sender.running >= limits.maxUploads) throw new HostError("QUOTA_EXCEEDED", `a module can hand over ${limits.maxUploads} overlay pictures at once; try again when one is done`);
    if (sent(sender) >= limits.maxBytesPerMinute) throw this.tooFast();
    const upload: Upload = { scope: { ...scope }, cut: false };
    const counted = { at: this.now(), bytes: 0 };
    sender.recent.push(counted);
    sender.running++;
    this.uploads.add(upload);
    try {
      const parts: Uint8Array[] = [];
      let size = 0;
      // Never cut off from outside: a module or workspace going away marks it, and it is dropped at the end.
      const never = new AbortController().signal;
      for await (const chunk of untilIdle(body, limits.idleMs, never, () => new HostError("INTERNAL", "the picture stopped coming; try again"))) {
        size += chunk.byteLength;
        counted.bytes += chunk.byteLength;
        if (size > limits.maxPictureBytes) throw this.tooLarge();
        if (sent(sender) > limits.maxBytesPerMinute) throw this.tooFast();
        parts.push(chunk);
      }
      if (upload.cut) throw new HostError("INTERNAL", "the module's overlay pictures were removed while this one came");
      const bytes = concat(parts, size);
      const header = size === 0 ? null : pictureHeader(bytes);
      if (!header) throw new HostError("INVALID_PARAMS", "only PNG, GIF, WebP, JPEG and AVIF pictures can be shown on overlays");
      if (header.width > limits.maxPictureSide || header.height > limits.maxPictureSide) {
        throw new HostError("INVALID_PARAMS", `an overlay picture can be at most ${limits.maxPictureSide} × ${limits.maxPictureSide} pixels`);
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

  /** Drops every picture of `scope` (overlay.clearPictures). A picture on its way still lands: the module asked for both. */
  clear(scope: PictureScope): void {
    const kept = this.kept.get(scopeKey(scope));
    if (kept) for (const entry of [...kept.pictures.values()]) this.drop(entry);
  }

  /** Drops the pictures of every scope matching `test`, and cuts off the ones on their way for it. */
  forget(test: (scope: PictureScope) => boolean): void {
    for (const kept of [...this.kept.values()]) {
      if (test(kept.scope)) for (const entry of [...kept.pictures.values()]) this.drop(entry);
    }
    for (const upload of this.uploads) if (test(upload.scope)) upload.cut = true;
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
    this.total += picture.bytes.byteLength;
    // Full: the ones used longest ago go, never the one just handed over.
    while (kept.pictures.size > 1 && (kept.pictures.size > this.limits.maxPictures || kept.bytes > this.limits.maxScopeBytes)) {
      this.drop(kept.pictures.values().next().value!);
    }
    while (this.order.size > 1 && this.total > this.limits.maxTotalBytes) this.drop(this.order.values().next().value!);
    return picture;
  }

  /** Used now: it goes to the end of both lists. */
  private touch(entry: Entry): void {
    const kept = this.kept.get(scopeKey(entry.scope))!;
    kept.pictures.delete(entry.picture.id);
    kept.pictures.set(entry.picture.id, entry);
    this.order.delete(entry.key);
    this.order.set(entry.key, entry);
  }

  private drop(entry: Entry): void {
    const key = scopeKey(entry.scope);
    const kept = this.kept.get(key);
    if (!kept?.pictures.delete(entry.picture.id)) return;
    kept.bytes -= entry.picture.bytes.byteLength;
    if (kept.pictures.size === 0) this.kept.delete(key);
    this.order.delete(entry.key);
    this.total -= entry.picture.bytes.byteLength;
  }

  /** Handovers that started over a minute ago stop counting; a module with none left and none running is forgotten. */
  private forgetOld(sender: Sender): void {
    const since = this.now() - MINUTE_MS;
    while (sender.recent.length > 0 && sender.recent[0]!.at <= since) sender.recent.shift();
    for (const [key, other] of this.senders) if (other !== sender && other.running === 0 && other.recent.every((item) => item.at <= since)) this.senders.delete(key);
  }

  private tooLarge(): HostError {
    return new HostError("QUOTA_EXCEEDED", `an overlay picture can be at most ${this.limits.maxPictureBytes} bytes`);
  }

  private tooFast(): HostError {
    return new HostError("QUOTA_EXCEEDED", `a module can hand over ${this.limits.maxBytesPerMinute} bytes of overlay pictures a minute; try again later`);
  }
}

const sent = (sender: Sender) => sender.recent.reduce((sum, item) => sum + item.bytes, 0);

function concat(parts: Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

const STATUS: Partial<Record<ErrorCode, number>> = { QUOTA_EXCEEDED: 413, INVALID_PARAMS: 415 };

/** POST /_overlay-pictures/ on a module's own address: the picture in the body, its id and size back (or `{ error }`). */
export async function serveOverlayPicturePut(store: OverlayPictures, scope: PictureScope, request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    if (!request.body) throw new HostError("INVALID_PARAMS", "send the picture as the request body");
    const length = Number(request.headers.get("content-length"));
    return json(201, await store.put(scope, request.body, Number.isFinite(length) && length > 0 ? length : undefined));
  } catch (error) {
    if (error instanceof HostError) return json(STATUS[error.code] ?? 400, { error: error.toPayload() });
    console.error("[tavora] overlay picture error", error);
    return json(500, { error: { code: "INTERNAL", message: "internal error" } });
  }
}

/**
 * The id an overlay page asks for at `pathname`: undefined when it is no picture address (`/_pictures/…`), null for one
 * that is but names no picture (404 then).
 */
export function pictureIdOf(pathname: string): string | null | undefined {
  const prefix = `/${OVERLAY_PICTURE_PATH}`;
  if (!pathname.startsWith(prefix)) return undefined;
  const id = pathname.slice(prefix.length);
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

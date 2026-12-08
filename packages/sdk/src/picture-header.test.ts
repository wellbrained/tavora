import { describe, expect, it } from "vitest";
import { pictureHeader } from "./protocol.js";

const zeros = (count: number) => Array.from({ length: count }, () => 0);
const bytes = (...parts: (number[] | string | Uint8Array)[]) =>
  Uint8Array.from(parts.flatMap((part) => (typeof part === "string" ? [...part].map((char) => char.charCodeAt(0)) : [...part])));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const le16 = (n: number) => [n & 255, (n >>> 8) & 255];
const le24 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];

/** A PNG's signature and IHDR (and a byte of something after). */
const pngOf = (width: number, height: number) => bytes("\x89PNG\r\n\x1a\n", be32(13), "IHDR", be32(width), be32(height), [8, 6, 0, 0, 0], be32(0), [0]);

/** A GIF with a logical screen, no colour table, and the frames given as [left, top, width, height]. */
const gifOf = (width: number, height: number, frames: [number, number, number, number][] = [[0, 0, width, height]], version = "GIF89a") =>
  bytes(
    version,
    le16(width),
    le16(height),
    [0, 0, 0],
    // A graphic control extension, as animated GIFs have before each frame.
    ...frames.flatMap(([left, top, w, h]) => [[0x21, 0xf9, 4, 0, 10, 0, 0, 0], [0x2c, ...le16(left), ...le16(top), ...le16(w), ...le16(h), 0], [2, 2, 0x4c, 0x01, 0]]),
    [0x3b],
  );

const webpOf = (chunk: string, body: number[]) => bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, [10, 0, 0, 0], body);
const vp8 = (width: number, height: number) => webpOf("VP8 ", [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...le16(width), ...le16(height)]);
const vp8l = (width: number, height: number) => {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  return webpOf("VP8L", [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]);
};
const vp8x = (width: number, height: number) => webpOf("VP8X", [0x02, 0, 0, 0, ...le24(width - 1), ...le24(height - 1)]);

/** A JPEG with an APP0 segment, then a baseline frame header (or the marker given). */
const jpegOf = (width: number, height: number, marker = 0xc0) =>
  bytes([0xff, 0xd8], [0xff, 0xe0, ...be16(16)], "JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0], [0xff, 0xdb, ...be16(4), 0, 0], [0xff, marker, ...be16(17), 8, ...be16(height), ...be16(width), 3], zeros(9), [0xff, 0xd9]);

const box = (type: string, ...body: (number[] | string | Uint8Array)[]) => {
  const inner = bytes(...body);
  return bytes(be32(inner.length + 8), type, inner);
};
const ftyp = (major: string, ...compatible: string[]) => box("ftyp", major, be32(0), ...compatible);
const ispe = (width: number, height: number) => box("ispe", be32(0), be32(width), be32(height));
const avifOf = (width: number, height: number, brand = "avif") =>
  bytes(ftyp(brand, "mif1", "miaf"), box("meta", be32(0), box("hdlr", be32(0), be32(0), "pict", zeros(13)), box("iprp", box("ipco", ispe(width, height)))), box("mdat", [1, 2, 3]));
const av01 = (width: number, height: number) => box("av01", zeros(6), be16(1), zeros(16), be16(width), be16(height), zeros(50));
const avisOf = (width: number, height: number) =>
  bytes(ftyp("avis", "avif", "msf1"), box("moov", box("trak", box("mdia", box("minf", box("stbl", box("stsd", be32(0), be32(1), av01(width, height))))))));

describe("pictureHeader", () => {
  it("reads a PNG's size from IHDR", () => {
    expect(pictureHeader(pngOf(64, 32))).toEqual({ type: "image/png", width: 64, height: 32 });
  });

  it("reads a GIF's screen, and the frames that reach past it", () => {
    expect(pictureHeader(gifOf(28, 28))).toEqual({ type: "image/gif", width: 28, height: 28 });
    expect(pictureHeader(gifOf(28, 28, [[0, 0, 28, 28]], "GIF87a"))).toEqual({ type: "image/gif", width: 28, height: 28 });
    // A small screen with a huge frame: a decoder may grow the picture to it.
    expect(pictureHeader(gifOf(10, 10, [[0, 0, 10, 10], [5000, 0, 2000, 3000]]))).toEqual({ type: "image/gif", width: 7000, height: 3000 });
  });

  it("walks a GIF's global colour table and extensions", () => {
    const withTable = bytes("GIF89a", le16(4), le16(4), [0x81, 0, 0], zeros(12), [0x21, 0xff, 11], "NETSCAPE2.0", [3, 1, 0, 0, 0], [0x2c, 0, 0, 0, 0, ...le16(2000), ...le16(4), 0, 2, 1, 0, 0, 0x3b]);
    expect(pictureHeader(withTable)?.width).toBe(2000);
  });

  it("reads all three kinds of WebP", () => {
    expect(pictureHeader(vp8(320, 200))).toEqual({ type: "image/webp", width: 320, height: 200 });
    expect(pictureHeader(vp8l(1, 16384))).toEqual({ type: "image/webp", width: 1, height: 16384 });
    expect(pictureHeader(vp8x(112, 56))).toEqual({ type: "image/webp", width: 112, height: 56 });
    expect(pictureHeader(vp8x(1 << 24, 1))?.width).toBe(1 << 24);
  });

  it("finds a JPEG's frame header past the other segments, progressive too", () => {
    expect(pictureHeader(jpegOf(800, 600))).toEqual({ type: "image/jpeg", width: 800, height: 600 });
    expect(pictureHeader(jpegOf(30, 40, 0xc2))).toEqual({ type: "image/jpeg", width: 30, height: 40 });
  });

  it("reads an AVIF still picture's ispe", () => {
    expect(pictureHeader(avifOf(128, 96))).toEqual({ type: "image/avif", width: 128, height: 96 });
    // The brand may be among the compatible ones.
    expect(pictureHeader(bytes(ftyp("mif1", "avif"), box("meta", be32(0), box("iprp", box("ipco", ispe(5, 6))))))).toEqual({ type: "image/avif", width: 5, height: 6 });
  });

  it("refuses an animated AVIF: a browser takes its size from the track and the AV1 stream", () => {
    expect(pictureHeader(avisOf(56, 56))).toBeNull();
    // The avis brand anywhere, also next to avif and with a still picture's sizes.
    expect(pictureHeader(avifOf(56, 56, "avis"))).toBeNull();
    expect(pictureHeader(bytes(ftyp("avif", "mif1", "avis"), box("meta", be32(0), box("iprp", box("ipco", ispe(5, 6))))))).toBeNull();
    // Any moov box, also in a file that says it is a still picture and lists a small ispe.
    const still = bytes(ftyp("avif", "mif1"), box("meta", be32(0), box("iprp", box("ipco", ispe(5, 6)))));
    expect(pictureHeader(bytes(still, box("moov", box("trak", []))))).toBeNull();
    expect(pictureHeader(bytes(still, box("moov", [])))).toBeNull();
    expect(pictureHeader(bytes(box("moov", []), still))).toBeNull();
  });

  it("refuses an AVIF whose ftyp is longer than 64 bytes, so a file can't be an ICO or CUR too", () => {
    const meta = box("meta", be32(0), box("iprp", box("ipco", ispe(5, 6))));
    // 64 bytes: 12 compatible brands.
    const brands = Array.from({ length: 12 }, () => "mif1");
    expect(pictureHeader(bytes(ftyp("avif", ...brands), meta))).toEqual({ type: "image/avif", width: 5, height: 6 });
    expect(pictureHeader(bytes(ftyp("avif", ...brands, "miaf"), meta))).toBeNull();
    // An ICO starts with 00 00 01 00 (an ftyp of 256 bytes), a CUR with 00 00 02 00 (512).
    for (const kind of [1, 2]) {
      const ftypBox = bytes([0, 0, kind, 0], "ftyp", "avif", be32(0), "mif1", zeros(kind * 256 - 20));
      expect(pictureHeader(bytes(ftypBox, meta)), `kind ${kind}`).toBeNull();
    }
    // A length that splits a brand.
    expect(pictureHeader(bytes(be32(18), "ftyp", "avif", be32(0), [0, 0], meta))).toBeNull();
  });

  it("takes the largest size an AVIF lists", () => {
    const two = bytes(ftyp("avif"), box("meta", be32(0), box("iprp", box("ipco", ispe(64, 64), ispe(4096, 64)))));
    expect(pictureHeader(two)).toEqual({ type: "image/avif", width: 4096, height: 64 });
  });

  it("refuses what is no picture of these kinds", () => {
    expect(pictureHeader(new Uint8Array())).toBeNull();
    expect(pictureHeader(bytes('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'))).toBeNull();
    expect(pictureHeader(bytes("<!doctype html><html></html>"))).toBeNull();
    expect(pictureHeader(bytes("BM", zeros(60)))).toBeNull();
    // A HEIC is ISO-BMFF too, without an AVIF brand.
    expect(pictureHeader(bytes(ftyp("heic", "mif1"), box("meta", be32(0), box("iprp", box("ipco", ispe(5, 6))))))).toBeNull();
    // A WebP of another chunk.
    expect(pictureHeader(webpOf("ALPH", zeros(10)))).toBeNull();
  });

  it("refuses a PNG cut short or with a broken IHDR", () => {
    const whole = pngOf(10, 10);
    for (let length = 8; length < 24; length++) expect(pictureHeader(whole.subarray(0, length)), `length ${length}`).toBeNull();
    const notIhdr = whole.slice();
    notIhdr.set(bytes("IDAT"), 12);
    expect(pictureHeader(notIhdr)).toBeNull();
    const badLength = whole.slice();
    badLength.set(be32(12), 8);
    expect(pictureHeader(badLength)).toBeNull();
    expect(pictureHeader(pngOf(0, 10))).toBeNull();
    expect(pictureHeader(pngOf(10, 0))).toBeNull();
  });

  it("refuses a GIF cut short in its screen, with no size, or with a block it doesn't know", () => {
    const whole = gifOf(10, 10);
    for (let length = 6; length < 13; length++) expect(pictureHeader(whole.subarray(0, length)), `length ${length}`).toBeNull();
    expect(pictureHeader(gifOf(0, 10, []))).toBeNull();
    expect(pictureHeader(bytes("GIF89a", le16(4), le16(4), [0, 0, 0], [0x99]))).toBeNull();
    expect(pictureHeader(bytes("GIF88a", le16(4), le16(4), [0, 0, 0]))).toBeNull();
  });

  it("keeps a GIF cut short in a frame's data at the sizes seen so far", () => {
    const whole = gifOf(10, 10, [[0, 0, 10, 10], [0, 0, 900, 10]]);
    // Cut inside the second frame's descriptor: it can't be drawn, the first one can.
    const cut = whole.subarray(0, whole.length - 9);
    expect(pictureHeader(cut)?.width).toBe(10);
    expect(pictureHeader(whole)?.width).toBe(900);
  });

  it("refuses a WebP cut short or without its start code", () => {
    for (const whole of [vp8(10, 10), vp8l(10, 10), vp8x(10, 10)]) {
      expect(pictureHeader(whole)).not.toBeNull();
      for (let length = 12; length < whole.length; length++) expect(pictureHeader(whole.subarray(0, length)), `length ${length}`).toBeNull();
    }
    const noStart = vp8(10, 10);
    noStart[23] = 0;
    expect(pictureHeader(noStart)).toBeNull();
    const noSignature = vp8l(10, 10);
    noSignature[20] = 0;
    expect(pictureHeader(noSignature)).toBeNull();
    expect(pictureHeader(vp8(0, 10))).toBeNull();
  });

  it("refuses a JPEG with no frame header before the scan or the end, cut short, or broken", () => {
    const whole = jpegOf(10, 10);
    const sof = whole.findIndex((byte, index) => byte === 0xff && whole[index + 1] === 0xc0);
    for (let length = 3; length < sof + 9; length++) expect(pictureHeader(whole.subarray(0, length)), `length ${length}`).toBeNull();
    expect(pictureHeader(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBeNull();
    expect(pictureHeader(bytes([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    // A segment that doesn't start with a marker.
    expect(pictureHeader(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0x12, 0x34]))).toBeNull();
    // A length under 2, which would never move on.
    expect(pictureHeader(bytes([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBeNull();
    // A height of 0, given later in a DNL segment.
    expect(pictureHeader(jpegOf(10, 0))).toBeNull();
  });

  it("refuses an AVIF with no size, a box that doesn't fit, or cut short", () => {
    expect(pictureHeader(bytes(ftyp("avif"), box("mdat", [1, 2, 3])))).toBeNull();
    const whole = avifOf(10, 10);
    for (let length = 4; length < whole.length - 11; length++) expect(pictureHeader(whole.subarray(0, length)), `length ${length}`).toBeNull();
    // A child larger than its parent.
    const tooBig = bytes(ftyp("avif"), be32(20), "meta", be32(0), be32(4000), "iprp");
    expect(pictureHeader(tooBig)).toBeNull();
    // A 64-bit size past 4 GB.
    expect(pictureHeader(bytes(ftyp("avif"), be32(1), "mdat", be32(1), be32(0)))).toBeNull();
    // A box smaller than its own header.
    expect(pictureHeader(bytes(ftyp("avif"), be32(4), "free"))).toBeNull();
    expect(pictureHeader(bytes(ftyp("avif"), box("meta", be32(0), box("iprp", box("ipco", ispe(0, 10))))))).toBeNull();
  });

  it("stops walking boxes nested too deep", () => {
    let nested = ispe(5, 5);
    for (let level = 0; level < 40; level++) nested = box("ipco", nested);
    expect(pictureHeader(bytes(ftyp("avif"), nested))).toBeNull();
  });
});

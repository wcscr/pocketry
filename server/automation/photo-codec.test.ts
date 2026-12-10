import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  applyExifOrientation,
  decodePhoto,
  encodeJpeg,
  encodePng,
  inspectPhotoDimensions,
  readExifOrientation,
  TRACE_PHOTO_MAX_BYTES,
  type ExifOrientation,
} from "./photo-codec";

const require = createRequire(import.meta.url);

function makeTiffExif(orientation: number, littleEndian: boolean): Uint8Array {
  const buf = new Uint8Array(26);
  const view = new DataView(buf.buffer);
  buf[0] = littleEndian ? 0x49 : 0x4d;
  buf[1] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(2, 0x002a, littleEndian);
  view.setUint32(4, 8, littleEndian);
  view.setUint16(8, 1, littleEndian); // 1 IFD0 entry
  view.setUint16(10, 0x0112, littleEndian); // Orientation tag
  view.setUint16(12, 3, littleEndian); // SHORT
  view.setUint32(14, 1, littleEndian); // count = 1
  view.setUint16(18, orientation, littleEndian);
  return buf;
}

function injectJpegApp1Exif(jpeg: Uint8Array, orientation: number, littleEndian: boolean): Uint8Array {
  const tiff = makeTiffExif(orientation, littleEndian);
  const header = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]); // "Exif\0\0"
  const segLen = 2 + header.length + tiff.length;
  const app1 = new Uint8Array(2 + segLen);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1[2] = (segLen >> 8) & 0xff;
  app1[3] = segLen & 0xff;
  app1.set(header, 4);
  app1.set(tiff, 4 + header.length);
  const out = new Uint8Array(jpeg.length + app1.length);
  out.set(jpeg.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(jpeg.subarray(2), 2 + app1.length);
  return out;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  return out;
}

function makeSyntheticPngHeader(width: number, height: number, extraChunk?: { type: string; data: Uint8Array }): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width, false);
  view.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [
    sig,
    makePngChunk("IHDR", ihdr),
    ...(extraChunk ? [makePngChunk(extraChunk.type, extraChunk.data)] : []),
    makePngChunk("IDAT", new Uint8Array([0x00])),
    makePngChunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const part of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

function makeVp8xWebp(
  width: number,
  height: number,
  options: {
    animated?: boolean;
    exif?: Uint8Array;
    includeAnimChunk?: boolean;
    junkChunks?: number;
    extraImageChunk?: boolean;
    vp8lWidth?: number;
    vp8lHeight?: number;
  } = {},
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const vp8x = new Uint8Array(18);
  vp8x.set([0x56, 0x50, 0x38, 0x58], 0); // VP8X
  new DataView(vp8x.buffer).setUint32(4, 10, true);
  vp8x[8] = (options.animated ? 0x02 : 0x00) | (options.exif ? 0x08 : 0x00);
  const w1 = width - 1;
  const h1 = height - 1;
  vp8x[12] = w1 & 0xff;
  vp8x[13] = (w1 >> 8) & 0xff;
  vp8x[14] = (w1 >> 16) & 0xff;
  vp8x[15] = h1 & 0xff;
  vp8x[16] = (h1 >> 8) & 0xff;
  vp8x[17] = (h1 >> 16) & 0xff;
  chunks.push(vp8x);

  for (let i = 0; i < (options.junkChunks ?? 0); i++) {
    const junk = new Uint8Array(8);
    junk.set([0x4a, 0x55, 0x4e, 0x4b], 0); // JUNK (0 bytes payload)
    chunks.push(junk);
  }

  if (options.includeAnimChunk) {
    const anim = new Uint8Array(14);
    anim.set([0x41, 0x4e, 0x49, 0x4d], 0); // ANIM
    new DataView(anim.buffer).setUint32(4, 6, true);
    chunks.push(anim);
  }
  const makeVp8l = (w: number, h: number) => {
    const vp8l = new Uint8Array(14);
    vp8l.set([0x56, 0x50, 0x38, 0x4c], 0); // VP8L
    new DataView(vp8l.buffer).setUint32(4, 5, true);
    vp8l[8] = 0x2f;
    const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
    new DataView(vp8l.buffer).setUint32(9, bits, true);
    return vp8l;
  };
  chunks.push(makeVp8l(options.vp8lWidth ?? 1, options.vp8lHeight ?? 1));
  if (options.extraImageChunk) {
    chunks.push(makeVp8l(1, 1));
  }

  if (options.exif) {
    const pad = options.exif.length & 1;
    const exifChunk = new Uint8Array(8 + options.exif.length + pad);
    exifChunk.set([0x45, 0x58, 0x49, 0x46], 0); // EXIF
    new DataView(exifChunk.buffer).setUint32(4, options.exif.length, true);
    exifChunk.set(options.exif, 8);
    chunks.push(exifChunk);
  }

  const bodyLen = 4 + chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(8 + bodyLen);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  new DataView(out.buffer).setUint32(4, bodyLen, true);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  let off = 12;
  for (const chunk of chunks) {
    out.set(chunk, off);
    off += chunk.length;
  }
  return out;
}

describe("photo-codec pre-decode inspection, EXIF orientation, and @jsquash codecs", () => {
  it("rejects decompression bombs, oversized files, unsupported formats, APNG, and animated WebP before decoding", () => {
    expect(() => inspectPhotoDimensions(new Uint8Array(0))).toThrow(/empty/i);
    expect(() => inspectPhotoDimensions(new Uint8Array(TRACE_PHOTO_MAX_BYTES + 1))).toThrow(/10 MiB/);
    expect(() => inspectPhotoDimensions(new TextEncoder().encode("not an image"))).toThrow(/Unsupported photo format/);

    // > 16,384 px per side PNG bomb (only 60 bytes on disk!)
    expect(() => inspectPhotoDimensions(makeSyntheticPngHeader(20_000, 100))).toThrow(/16384 px/);
    // > 50 MP PNG bomb (8000x8000 = 64 MP)
    expect(() => inspectPhotoDimensions(makeSyntheticPngHeader(8000, 8000))).toThrow(/50 MP/);
    // Animated PNG (acTL chunk before IDAT)
    expect(() => inspectPhotoDimensions(makeSyntheticPngHeader(100, 100, { type: "acTL", data: new Uint8Array(8) }))).toThrow(/Animated PNG/);
    // Valid still PNG header passes
    expect(inspectPhotoDimensions(makeSyntheticPngHeader(4000, 3000))).toEqual({
      format: "png",
      mimeType: "image/png",
      width: 4000,
      height: 3000,
    });

    // Animated WebP via VP8X flag, via ANIM chunk without flag, and via chunk-count padding bypass
    expect(() => inspectPhotoDimensions(makeVp8xWebp(640, 480, { animated: true }))).toThrow(/Animated WebP/);
    expect(() => inspectPhotoDimensions(makeVp8xWebp(640, 480, { includeAnimChunk: true }))).toThrow(/Animated WebP/);
    expect(() => inspectPhotoDimensions(makeVp8xWebp(640, 480, { junkChunks: 2048, includeAnimChunk: true }))).toThrow(/maximum supported chunk count/);
    // Embedded bitstream larger than VP8X canvas, duplicate image chunk, and truncated RIFF container
    expect(() => inspectPhotoDimensions(makeVp8xWebp(640, 480, { vp8lWidth: 1000, vp8lHeight: 480 }))).toThrow(/exceed VP8X canvas/);
    expect(() => inspectPhotoDimensions(makeVp8xWebp(640, 480, { extraImageChunk: true }))).toThrow(/multiple image bitstreams/);
    const validWebp = makeVp8xWebp(1920, 1080);
    expect(() => inspectPhotoDimensions(validWebp.subarray(0, validWebp.length - 4))).toThrow(/truncated or exceeds file bounds/);
    // > 50 MP WebP bomb
    expect(() => inspectPhotoDimensions(makeVp8xWebp(8000, 7000))).toThrow(/50 MP/);
    expect(inspectPhotoDimensions(validWebp)).toEqual({
      format: "webp",
      mimeType: "image/webp",
      width: 1920,
      height: 1080,
    });
  });

  it("reads trailing PNG eXIf chunks even after > 2048 IDAT chunks", () => {
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = new Uint8Array(13);
    new DataView(ihdr.buffer).setUint32(0, 16, false);
    new DataView(ihdr.buffer).setUint32(4, 16, false);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const parts: Uint8Array[] = [sig, makePngChunk("IHDR", ihdr)];
    const tinyIdat = makePngChunk("IDAT", new Uint8Array([0x00]));
    for (let i = 0; i < 2100; i++) parts.push(tinyIdat);
    parts.push(makePngChunk("eXIf", makeTiffExif(6, true)));
    parts.push(makePngChunk("IEND", new Uint8Array(0)));
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const png = new Uint8Array(total);
    let off = 0;
    for (const part of parts) { png.set(part, off); off += part.length; }
    expect(readExifOrientation(png, "png")).toBe(6);
  });

  it("parses all 8 EXIF orientations across JPEG APP1, WebP EXIF, and PNG eXIf and never throws on fuzzed inputs", async () => {
    const baseImg = {
      width: 4,
      height: 2,
      data: new Uint8ClampedArray(4 * 2 * 4).fill(255),
    };
    const baseJpeg = await encodeJpeg(baseImg, 90);

    for (const orientation of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
      for (const littleEndian of [true, false]) {
        const jpegWithExif = injectJpegApp1Exif(baseJpeg, orientation, littleEndian);
        expect(readExifOrientation(jpegWithExif, "jpeg")).toBe(orientation);

        const tiff = makeTiffExif(orientation, littleEndian);
        const webpRawTiff = makeVp8xWebp(4, 2, { exif: tiff });
        expect(readExifOrientation(webpRawTiff, "webp")).toBe(orientation);

        const prefixed = new Uint8Array(6 + tiff.length);
        prefixed.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
        prefixed.set(tiff, 6);
        const webpPrefixed = makeVp8xWebp(4, 2, { exif: prefixed });
        expect(readExifOrientation(webpPrefixed, "webp")).toBe(orientation);

        const pngWithExif = makeSyntheticPngHeader(4, 2, { type: "eXIf", data: tiff });
        expect(readExifOrientation(pngWithExif, "png")).toBe(orientation);
      }
    }

    // Out-of-range orientation falls back safely to 1.
    expect(readExifOrientation(injectJpegApp1Exif(baseJpeg, 0, true), "jpeg")).toBe(1);
    expect(readExifOrientation(injectJpegApp1Exif(baseJpeg, 9, false), "jpeg")).toBe(1);

    // Deterministic fuzz test: truncated, mutated, cyclic-offset, and random buffers never throw.
    let seed = 0x12345678;
    const nextByte = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed >>> 24) & 0xff;
    };
    for (let i = 0; i < 200; i++) {
      const len = i % 64;
      const buf = new Uint8Array(len);
      for (let j = 0; j < len; j++) buf[j] = nextByte();
      if (i % 3 === 0 && len >= 4) { buf[0] = 0xff; buf[1] = 0xd8; buf[2] = 0xff; buf[3] = 0xe1; }
      if (i % 3 === 1 && len >= 12) { buf.set([0x52, 0x49, 0x46, 0x46], 0); buf.set([0x57, 0x45, 0x42, 0x50], 8); }
      const o = readExifOrientation(buf);
      expect(o).toBeGreaterThanOrEqual(1);
      expect(o).toBeLessThanOrEqual(8);
    }
  });

  it("applies exact EXIF orientation transforms (1..8) and round-trips JPEG, PNG (subarray-safe), and WebP", async () => {
    // 3x2 image with uniquely tagged pixels: (0,0)=R, (2,0)=G, (0,1)=B, (2,1)=Y
    const src = {
      width: 3,
      height: 2,
      data: new Uint8ClampedArray([
        255, 0, 0, 255,   10, 10, 10, 255,   0, 255, 0, 255,
        0, 0, 255, 255,   20, 20, 20, 255,   255, 255, 0, 255,
      ]),
    };
    const pixel = (img: { width: number; data: Uint8ClampedArray }, x: number, y: number) => {
      const i = (y * img.width + x) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2]];
    };

    const cases: Array<{ orientation: ExifOrientation; w: number; h: number; tl: number[]; br: number[] }> = [
      { orientation: 1, w: 3, h: 2, tl: [255, 0, 0], br: [255, 255, 0] },
      { orientation: 2, w: 3, h: 2, tl: [0, 255, 0], br: [0, 0, 255] },
      { orientation: 3, w: 3, h: 2, tl: [255, 255, 0], br: [255, 0, 0] },
      { orientation: 4, w: 3, h: 2, tl: [0, 0, 255], br: [0, 255, 0] },
      { orientation: 5, w: 2, h: 3, tl: [255, 0, 0], br: [255, 255, 0] },
      { orientation: 6, w: 2, h: 3, tl: [0, 0, 255], br: [0, 255, 0] },
      { orientation: 7, w: 2, h: 3, tl: [255, 255, 0], br: [255, 0, 0] },
      { orientation: 8, w: 2, h: 3, tl: [0, 255, 0], br: [0, 0, 255] },
    ];
    for (const c of cases) {
      const rotated = applyExifOrientation(src, c.orientation);
      expect(rotated.width).toBe(c.w);
      expect(rotated.height).toBe(c.h);
      expect(pixel(rotated, 0, 0)).toEqual(c.tl);
      expect(pixel(rotated, c.w - 1, c.h - 1)).toEqual(c.br);
    }

    // Subarray-backed PNG encode + decode round-trip
    const bigBacking = new Uint8ClampedArray(64).fill(99);
    bigBacking.set(src.data, 16);
    const viewImg = { width: 3, height: 2, data: bigBacking.subarray(16, 16 + src.data.length) };
    const pngBytes = await encodePng(viewImg);
    const decodedPng = await decodePhoto(pngBytes);
    expect(decodedPng.format).toBe("png");
    expect(decodedPng.image.width).toBe(3);
    expect(decodedPng.image.height).toBe(2);
    expect(Array.from(decodedPng.image.data)).toEqual(Array.from(src.data));

    // JPEG with EXIF orientation 6 (90° CW) swaps 3x2 -> 2x3 without double-rotating
    const jpegBytes = injectJpegApp1Exif(await encodeJpeg(src, 95), 6, true);
    const decodedJpeg = await decodePhoto(jpegBytes);
    expect(decodedJpeg.format).toBe("jpeg");
    expect(decodedJpeg.orientation).toBe(6);
    expect(decodedJpeg.rawWidth).toBe(3);
    expect(decodedJpeg.rawHeight).toBe(2);
    expect(decodedJpeg.image.width).toBe(2);
    expect(decodedJpeg.image.height).toBe(3);

    // WebP lossy and lossless (VP8L) decode round-trip via @dusrel/image-webp (libwebp 1.6.0)
    const { default: createWebpEncoder } = (await import(
      pathToFileURL(require.resolve("@dusrel/image-webp/codec/webp_enc.js")).href
    )) as {
      default: (opts: { wasmBinary: Uint8Array }) => Promise<{
        HEAPU8: Uint8Array;
        HEAPU32: Uint32Array;
        _malloc(n: number): number;
        _free(p: number): void;
        cwrap(name: string, ret: "number", args: readonly ("number")[]): (...a: number[]) => number;
      }>;
    };
    const encMod = await createWebpEncoder({
      wasmBinary: readFileSync(require.resolve("@dusrel/image-webp/codec/webp_enc.wasm")),
    });
    const encFn = encMod.cwrap("dusrel_webp_encode", "number", [
      "number", "number", "number", "number", "number", "number", "number", "number",
    ]);
    const encodeTestWebp = (lossless: boolean): Uint8Array => {
      const inPtr = encMod._malloc(src.data.length);
      const sizePtr = encMod._malloc(4);
      try {
        encMod.HEAPU8.set(src.data, inPtr);
        const outPtr = encFn(inPtr, src.width, src.height, 95, lossless ? 1 : 0, 4, 100, sizePtr);
        if (!outPtr) throw new Error("Failed to encode WebP test fixture");
        try {
          const size = encMod.HEAPU32[sizePtr >> 2];
          return new Uint8Array(encMod.HEAPU8.slice(outPtr, outPtr + size));
        } finally { encMod._free(outPtr); }
      } finally { encMod._free(sizePtr); encMod._free(inPtr); }
    };

    const decodedLossyWebp = await decodePhoto(encodeTestWebp(false));
    expect(decodedLossyWebp.format).toBe("webp");
    expect(decodedLossyWebp.image.width).toBe(3);
    expect(decodedLossyWebp.image.height).toBe(2);

    const decodedLosslessWebp = await decodePhoto(encodeTestWebp(true));
    expect(decodedLosslessWebp.format).toBe("webp");
    expect(decodedLosslessWebp.image.width).toBe(3);
    expect(decodedLosslessWebp.image.height).toBe(2);
    expect(Array.from(decodedLosslessWebp.image.data)).toEqual(Array.from(src.data));
  });
});

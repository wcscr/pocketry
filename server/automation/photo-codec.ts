import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import decodeJpegWasm, { init as initJpegDecode } from "@jsquash/jpeg/decode.js";
import encodeJpegWasm, { init as initJpegEncode } from "@jsquash/jpeg/encode.js";
import decodePngWasm, { init as initPngDecode } from "@jsquash/png/decode.js";
import encodePngWasm, { init as initPngEncode } from "@jsquash/png/encode.js";
import type { ImageLike } from "../../client/src/lib/detect/types";
import { LibraryError } from "../../shared/project-library/format";

export const TRACE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const TRACE_PHOTO_MAX_PIXELS = 50_000_000;
export const TRACE_PHOTO_MAX_SIDE = 16_384;

export type PhotoFormat = "jpeg" | "png" | "webp";
export type PhotoMimeType = "image/jpeg" | "image/png" | "image/webp";
export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface PhotoHeaderInfo {
  format: PhotoFormat;
  mimeType: PhotoMimeType;
  width: number;
  height: number;
}

export interface DecodedPhoto {
  image: ImageLike;
  format: PhotoFormat;
  mimeType: PhotoMimeType;
  orientation: ExifOrientation;
  rawWidth: number;
  rawHeight: number;
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_EXIF_IFD_ENTRIES = 128;
const MAX_CONTAINER_CHUNKS = 2048;
const MAX_PNG_IDAT_CHUNKS = 65_536;

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) return "";
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i]);
  return out;
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readU16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function assertPhotoDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new LibraryError("validation", "Photo has invalid image dimensions.");
  }
  if (width > TRACE_PHOTO_MAX_SIDE || height > TRACE_PHOTO_MAX_SIDE) {
    throw new LibraryError(
      "resource-limit",
      `Photo dimensions (${width}x${height}) exceed the ${TRACE_PHOTO_MAX_SIDE} px per-side limit.`,
    );
  }
  if (width * height > TRACE_PHOTO_MAX_PIXELS) {
    throw new LibraryError(
      "resource-limit",
      `Photo pixel count (${width}x${height}) exceeds the ${TRACE_PHOTO_MAX_PIXELS / 1_000_000} MP limit.`,
    );
  }
}

function inspectPngDimensions(bytes: Uint8Array): PhotoHeaderInfo {
  if (bytes.length < 33) {
    throw new LibraryError("validation", "PNG file is truncated or invalid.");
  }
  let offset = PNG_SIGNATURE.length;
  const ihdrLen = readU32BE(bytes, offset);
  const ihdrType = ascii(bytes, offset + 4, 4);
  if (ihdrLen !== 13 || ihdrType !== "IHDR") {
    throw new LibraryError("validation", "PNG file is missing a valid IHDR header.");
  }
  const width = readU32BE(bytes, offset + 8);
  const height = readU32BE(bytes, offset + 12);
  assertPhotoDimensions(width, height);

  // Walk ancillary chunks before the first IDAT to reject animated PNGs (APNG).
  offset += 12 + ihdrLen;
  let chunks = 0;
  let seenIdat = false;
  while (offset + 12 <= bytes.length && chunks < MAX_CONTAINER_CHUNKS) {
    chunks++;
    const len = readU32BE(bytes, offset);
    if (len > 0x7fffffff || offset + 12 + len > bytes.length) {
      throw new LibraryError("validation", "PNG chunk structure is truncated or invalid.");
    }
    const type = ascii(bytes, offset + 4, 4);
    if (type === "acTL") {
      throw new LibraryError("validation", "Animated PNG (APNG) files are not supported; supply a still photo.");
    }
    if (type === "IDAT") {
      seenIdat = true;
      break;
    }
    if (type === "IEND") break;
    offset += 12 + len;
  }
  if (!seenIdat) {
    throw new LibraryError("validation", "PNG file has no image data (IDAT).");
  }
  return { format: "png", mimeType: "image/png", width, height };
}

function inspectJpegDimensions(bytes: Uint8Array): PhotoHeaderInfo {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new LibraryError("validation", "JPEG file is truncated or invalid.");
  }
  let offset = 2;
  let segments = 0;
  while (offset < bytes.length - 1 && segments < MAX_CONTAINER_CHUNKS) {
    segments++;
    if (bytes[offset] !== 0xff) {
      throw new LibraryError("validation", "JPEG marker framing is invalid.");
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9) break;
    if (offset + 2 > bytes.length) {
      throw new LibraryError("validation", "JPEG segment length is truncated.");
    }
    const segLen = readU16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.length) {
      throw new LibraryError("validation", "JPEG segment exceeds file bounds.");
    }
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segLen < 8) throw new LibraryError("validation", "JPEG SOF header is truncated.");
      const height = readU16BE(bytes, offset + 3);
      const width = readU16BE(bytes, offset + 5);
      assertPhotoDimensions(width, height);
      return { format: "jpeg", mimeType: "image/jpeg", width, height };
    }
    if (marker === 0xda) break; // SOS reached without SOF
    offset += segLen;
  }
  throw new LibraryError("validation", "JPEG file is missing a valid frame header.");
}

function parseVp8FrameDimensions(bytes: Uint8Array, payloadStart: number, payloadSize: number): { width: number; height: number } {
  if (payloadSize < 10 || payloadStart + payloadSize > bytes.length) {
    throw new LibraryError("validation", "WebP VP8 header is truncated.");
  }
  // Frame tag bit 0 == 0 indicates keyframe; start code is 0x9d 0x01 0x2a at payload+3..5.
  const isKeyframe = (bytes[payloadStart] & 0x01) === 0;
  if (!isKeyframe || bytes[payloadStart + 3] !== 0x9d || bytes[payloadStart + 4] !== 0x01 || bytes[payloadStart + 5] !== 0x2a) {
    throw new LibraryError("validation", "WebP VP8 keyframe header is invalid.");
  }
  return {
    width: readU16LE(bytes, payloadStart + 6) & 0x3fff,
    height: readU16LE(bytes, payloadStart + 8) & 0x3fff,
  };
}

function parseVp8lFrameDimensions(bytes: Uint8Array, payloadStart: number, payloadSize: number): { width: number; height: number } {
  if (payloadSize < 5 || payloadStart + payloadSize > bytes.length || bytes[payloadStart] !== 0x2f) {
    throw new LibraryError("validation", "WebP VP8L header is invalid.");
  }
  const bits = readU32LE(bytes, payloadStart + 1);
  return {
    width: (bits & 0x3fff) + 1,
    height: ((bits >> 14) & 0x3fff) + 1,
  };
}

function inspectWebpDimensions(bytes: Uint8Array): PhotoHeaderInfo {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") {
    throw new LibraryError("validation", "WebP file is truncated or invalid.");
  }
  const riffSize = readU32LE(bytes, 4);
  if (riffSize < 12 || 8 + riffSize > bytes.length) {
    throw new LibraryError("validation", "WebP container header is truncated or exceeds file bounds.");
  }
  const limit = 8 + riffSize;
  const firstType = ascii(bytes, 12, 4);
  const firstSize = readU32LE(bytes, 16);
  if (20 + firstSize > limit) {
    throw new LibraryError("validation", "WebP chunk exceeds file bounds.");
  }

  let width = 0;
  let height = 0;
  if (firstType === "VP8 " || firstType === "VP8L") {
    const dims = firstType === "VP8 "
      ? parseVp8FrameDimensions(bytes, 20, firstSize)
      : parseVp8lFrameDimensions(bytes, 20, firstSize);
    width = dims.width;
    height = dims.height;
    const afterFirst = 20 + firstSize + (firstSize & 1);
    if (afterFirst + 8 <= limit) {
      throw new LibraryError("validation", "Simple WebP container contains unexpected trailing chunks.");
    }
  } else if (firstType === "VP8X") {
    if (firstSize < 10) throw new LibraryError("validation", "WebP VP8X header is truncated.");
    const flags = bytes[20];
    if ((flags & 0x02) !== 0) {
      throw new LibraryError("validation", "Animated WebP files are not supported; supply a still photo.");
    }
    width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
    height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
    assertPhotoDimensions(width, height);

    // Scan all remaining RIFF chunks to reject animated WebPs and malformed bitstreams.
    let offset = 20 + firstSize + (firstSize & 1);
    let chunks = 0;
    let imageChunks = 0;
    while (offset + 8 <= limit && chunks < MAX_CONTAINER_CHUNKS) {
      chunks++;
      const chunkType = ascii(bytes, offset, 4);
      const chunkSize = readU32LE(bytes, offset + 4);
      const payloadStart = offset + 8;
      if (payloadStart + chunkSize > limit) {
        throw new LibraryError("validation", "WebP chunk structure is truncated or invalid.");
      }
      if (chunkType === "ANIM" || chunkType === "ANMF") {
        throw new LibraryError("validation", "Animated WebP files are not supported; supply a still photo.");
      }
      if (chunkType === "VP8 " || chunkType === "VP8L") {
        imageChunks++;
        if (imageChunks > 1) {
          throw new LibraryError("validation", "WebP VP8X container has multiple image bitstreams.");
        }
        const frame = chunkType === "VP8 "
          ? parseVp8FrameDimensions(bytes, payloadStart, chunkSize)
          : parseVp8lFrameDimensions(bytes, payloadStart, chunkSize);
        assertPhotoDimensions(frame.width, frame.height);
        if (frame.width > width || frame.height > height) {
          throw new LibraryError("validation", "WebP image bitstream dimensions exceed VP8X canvas bounds.");
        }
      }
      offset = payloadStart + chunkSize + (chunkSize & 1);
    }
    if (offset + 8 <= limit) {
      throw new LibraryError("validation", "WebP container exceeds the maximum supported chunk count.");
    }
    if (imageChunks === 0) {
      throw new LibraryError("validation", "WebP VP8X container has no still image bitstream.");
    }
  } else {
    throw new LibraryError("validation", `Unsupported WebP chunk type: ${firstType}`);
  }

  assertPhotoDimensions(width, height);
  return { format: "webp", mimeType: "image/webp", width, height };
}

/**
 * Pure-JS pre-decode photo header inspection.
 *
 * Runs BEFORE invoking any WASM decoder so oversized, corrupted, unsupported,
 * decompression-bomb (> 50 MP or > 16,384 px per side), or animated images
 * (APNG / animated WebP) are rejected deterministically with minimal memory.
 */
export function inspectPhotoDimensions(bytes: Uint8Array): PhotoHeaderInfo {
  if (bytes.byteLength === 0) {
    throw new LibraryError("validation", "Photo file is empty.");
  }
  if (bytes.byteLength > TRACE_PHOTO_MAX_BYTES) {
    throw new LibraryError(
      "resource-limit",
      `Photo exceeds the ${TRACE_PHOTO_MAX_BYTES / (1024 * 1024)} MiB size limit.`,
    );
  }
  if (bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    return inspectPngDimensions(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return inspectJpegDimensions(bytes);
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") {
    return inspectWebpDimensions(bytes);
  }
  throw new LibraryError("validation", "Unsupported photo format. Provide a still JPEG, PNG, or WebP image.");
}

/** Parse TIFF IFD0 orientation tag (0x0112) from a bounded slice. Returns 1..8 or null. */
function parseTiffOrientation(bytes: Uint8Array, tiffStart: number, tiffEnd: number): ExifOrientation | null {
  if (tiffStart < 0 || tiffEnd > bytes.length || tiffEnd - tiffStart < 8) return null;
  const order = ascii(bytes, tiffStart, 2);
  let littleEndian: boolean;
  if (order === "II") littleEndian = true;
  else if (order === "MM") littleEndian = false;
  else return null;

  const u16 = (off: number) => (littleEndian ? readU16LE(bytes, off) : readU16BE(bytes, off));
  const u32 = (off: number) => (littleEndian ? readU32LE(bytes, off) : readU32BE(bytes, off));

  if (u16(tiffStart + 2) !== 0x002a) return null;
  const ifdOffset = u32(tiffStart + 4);
  if (ifdOffset < 8 || ifdOffset > tiffEnd - tiffStart - 2) return null;
  const ifdPos = tiffStart + ifdOffset;
  const rawEntryCount = u16(ifdPos);
  const entryCount = Math.min(rawEntryCount, MAX_EXIF_IFD_ENTRIES);

  for (let i = 0; i < entryCount; i++) {
    const entryPos = ifdPos + 2 + i * 12;
    if (entryPos + 12 > tiffEnd) break;
    const tag = u16(entryPos);
    if (tag !== 0x0112) continue;
    const type = u16(entryPos + 2);
    const count = u32(entryPos + 4);
    if (count !== 1) return null;
    // TIFF type 3 = SHORT (2 bytes), type 4 = LONG (4 bytes).
    const value = type === 3 ? u16(entryPos + 8) : type === 4 ? u32(entryPos + 8) : 0;
    if (value >= 1 && value <= 8) return value as ExifOrientation;
    return null;
  }
  return null;
}

/**
 * Minimal, defensive EXIF Orientation reader (JPEG APP1, WebP EXIF, PNG eXIf).
 * Never throws on malformed/corrupt/truncated metadata; returns `1..8` (default `1`).
 */
export function readExifOrientation(bytes: Uint8Array, format?: PhotoFormat): ExifOrientation {
  const detected: PhotoFormat | null = format ?? (
    bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpeg"
      : bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP" ? "webp"
      : bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b) ? "png"
      : null
  );
  if (detected === "jpeg") {
    let offset = 2;
    let segments = 0;
    while (offset < bytes.length - 1 && segments < MAX_CONTAINER_CHUNKS) {
      segments++;
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) break;
      const marker = bytes[offset++];
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (marker === 0xd9 || marker === 0xda) break;
      if (offset + 2 > bytes.length) break;
      const segLen = readU16BE(bytes, offset);
      if (segLen < 2 || offset + segLen > bytes.length) break;
      if (marker === 0xe1 && segLen >= 16 && ascii(bytes, offset + 2, 6) === "Exif\0\0") {
        const orientation = parseTiffOrientation(bytes, offset + 8, offset + segLen);
        if (orientation !== null) return orientation;
      }
      offset += segLen;
    }
    return 1;
  }
  if (detected === "webp") {
    if (bytes.length < 20) return 1;
    const riffSize = readU32LE(bytes, 4);
    const limit = Math.min(bytes.length, 8 + riffSize);
    let offset = 12;
    let chunks = 0;
    while (offset + 8 <= limit && chunks < MAX_CONTAINER_CHUNKS) {
      chunks++;
      const chunkType = ascii(bytes, offset, 4);
      const chunkSize = readU32LE(bytes, offset + 4);
      const payloadStart = offset + 8;
      const payloadEnd = payloadStart + chunkSize;
      if (payloadEnd > limit) break;
      if (chunkType === "EXIF") {
        const hasPrefix = chunkSize >= 6 && ascii(bytes, payloadStart, 6) === "Exif\0\0";
        const tiffStart = hasPrefix ? payloadStart + 6 : payloadStart;
        const orientation = parseTiffOrientation(bytes, tiffStart, payloadEnd);
        if (orientation !== null) return orientation;
      }
      offset = payloadEnd + (chunkSize & 1);
    }
    return 1;
  }
  if (detected === "png") {
    let offset = PNG_SIGNATURE.length;
    let ancillaryChunks = 0;
    let idatChunks = 0;
    while (offset + 12 <= bytes.length && ancillaryChunks < MAX_CONTAINER_CHUNKS && idatChunks < MAX_PNG_IDAT_CHUNKS) {
      const len = readU32BE(bytes, offset);
      if (len > 0x7fffffff || offset + 12 + len > bytes.length) break;
      const type = ascii(bytes, offset + 4, 4);
      if (type === "IDAT") {
        idatChunks++;
      } else {
        ancillaryChunks++;
        if (type === "eXIf") {
          const orientation = parseTiffOrientation(bytes, offset + 8, offset + 8 + len);
          if (orientation !== null) return orientation;
        }
        if (type === "IEND") break;
      }
      offset += 12 + len;
    }
    return 1;
  }
  return 1;
}

/** Apply EXIF orientation `1..8` to RGBA pixels, returning upright pixels. */
export function applyExifOrientation(image: ImageLike, orientation: ExifOrientation): ImageLike {
  if (orientation === 1) return image;
  const { width, height, data } = image;
  const swap = orientation >= 5;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let dx: number;
      let dy: number;
      switch (orientation) {
        case 2: dx = width - 1 - x; dy = y; break;
        case 3: dx = width - 1 - x; dy = height - 1 - y; break;
        case 4: dx = x; dy = height - 1 - y; break;
        case 5: dx = y; dy = x; break;
        case 6: dx = height - 1 - y; dy = x; break;
        case 7: dx = height - 1 - y; dy = width - 1 - x; break;
        case 8: dx = y; dy = width - 1 - x; break;
      }
      const src = (y * width + x) * 4;
      const dst = (dy * outWidth + dx) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}

function ensureNodeImageDataGlobal(): void {
  if (typeof globalThis.ImageData !== "undefined") return;
  class NodeImageData {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
    readonly colorSpace = "srgb" as const;
    constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight: number, maybeHeight?: number) {
      if (typeof dataOrWidth === "number") {
        this.width = dataOrWidth;
        this.height = widthOrHeight;
        this.data = new Uint8ClampedArray(this.width * this.height * 4);
      } else {
        this.data = dataOrWidth instanceof Uint8ClampedArray ? dataOrWidth : new Uint8ClampedArray(dataOrWidth);
        this.width = widthOrHeight;
        this.height = maybeHeight ?? Math.floor(this.data.length / (4 * widthOrHeight));
      }
    }
  }
  (globalThis as unknown as { ImageData: typeof NodeImageData }).ImageData = NodeImageData;
}

const require = createRequire(import.meta.url);

interface WebpDecModule {
  HEAPU8: Uint8Array;
  HEAPU32: Uint32Array;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  cwrap(
    name: string,
    returnType: "number",
    argTypes: readonly ("number")[],
  ): (dataPtr: number, size: number, widthPtr: number, heightPtr: number) => number;
}

interface WebpDecoderRuntime {
  mod: WebpDecModule;
  decodeFn: (dataPtr: number, size: number, widthPtr: number, heightPtr: number) => number;
}

let jpegDecodeInit: Promise<void> | null = null;
let jpegEncodeInit: Promise<void> | null = null;
let pngDecodeInit: Promise<unknown> | null = null;
let pngEncodeInit: Promise<unknown> | null = null;
let webpDecodeInit: Promise<WebpDecoderRuntime> | null = null;

function initJpegDecoder(): Promise<void> {
  if (!jpegDecodeInit) {
    jpegDecodeInit = (async () => {
      ensureNodeImageDataGlobal();
      const wasm = await WebAssembly.compile(readFileSync(require.resolve("@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm")));
      await initJpegDecode(wasm);
    })().catch((error) => {
      jpegDecodeInit = null;
      throw error;
    });
  }
  return jpegDecodeInit;
}

function initJpegEncoder(): Promise<void> {
  if (!jpegEncodeInit) {
    jpegEncodeInit = (async () => {
      ensureNodeImageDataGlobal();
      const wasm = await WebAssembly.compile(readFileSync(require.resolve("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm")));
      await initJpegEncode(wasm);
    })().catch((error) => {
      jpegEncodeInit = null;
      throw error;
    });
  }
  return jpegEncodeInit;
}

function initPngDecoder(): Promise<unknown> {
  if (!pngDecodeInit) {
    pngDecodeInit = (async () => {
      ensureNodeImageDataGlobal();
      const wasm = readFileSync(require.resolve("@jsquash/png/codec/pkg/squoosh_png_bg.wasm"));
      return initPngDecode(wasm);
    })().catch((error) => {
      pngDecodeInit = null;
      throw error;
    });
  }
  return pngDecodeInit;
}

function initPngEncoder(): Promise<unknown> {
  if (!pngEncodeInit) {
    pngEncodeInit = (async () => {
      ensureNodeImageDataGlobal();
      const wasm = readFileSync(require.resolve("@jsquash/png/codec/pkg/squoosh_png_bg.wasm"));
      return initPngEncode(wasm);
    })().catch((error) => {
      pngEncodeInit = null;
      throw error;
    });
  }
  return pngEncodeInit;
}

function initWebpDecoder(): Promise<WebpDecoderRuntime> {
  if (!webpDecodeInit) {
    webpDecodeInit = (async () => {
      ensureNodeImageDataGlobal();
      const jsPath = require.resolve("@dusrel/image-webp/codec/webp_dec.js");
      const wasmPath = require.resolve("@dusrel/image-webp/codec/webp_dec.wasm");
      const { default: createWebpDecoder } = (await import(pathToFileURL(jsPath).href)) as {
        default: (options: { wasmBinary: Uint8Array }) => Promise<WebpDecModule>;
      };
      const mod = await createWebpDecoder({ wasmBinary: readFileSync(wasmPath) });
      const decodeFn = mod.cwrap("dusrel_webp_decode", "number", ["number", "number", "number", "number"]);
      return { mod, decodeFn };
    })().catch((error) => {
      webpDecodeInit = null;
      throw error;
    });
  }
  return webpDecodeInit;
}

async function decodeWebpRgba(bytes: Uint8Array): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const { mod, decodeFn } = await initWebpDecoder();
  const inPtr = mod._malloc(bytes.byteLength);
  if (!inPtr) {
    throw new LibraryError("resource-limit", "WebP decoder could not allocate input buffer.");
  }
  const widthPtr = mod._malloc(4);
  const heightPtr = mod._malloc(4);
  if (!widthPtr || !heightPtr) {
    if (widthPtr) mod._free(widthPtr);
    if (heightPtr) mod._free(heightPtr);
    mod._free(inPtr);
    throw new LibraryError("resource-limit", "WebP decoder could not allocate metadata buffers.");
  }
  try {
    mod.HEAPU8.set(bytes, inPtr);
    const outPtr = decodeFn(inPtr, bytes.byteLength, widthPtr, heightPtr);
    if (!outPtr) {
      throw new LibraryError("validation", "WebP decoder rejected the image bitstream.");
    }
    try {
      const width = mod.HEAPU32[widthPtr >> 2];
      const height = mod.HEAPU32[heightPtr >> 2];
      assertPhotoDimensions(width, height);
      const byteLength = width * height * 4;
      const pixels = new Uint8ClampedArray(byteLength);
      pixels.set(mod.HEAPU8.subarray(outPtr, outPtr + byteLength));
      return { width, height, data: pixels };
    } finally {
      mod._free(outPtr);
    }
  } finally {
    mod._free(heightPtr);
    mod._free(widthPtr);
    mod._free(inPtr);
  }
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function toTightRgba(image: ImageLike): ImageData {
  ensureNodeImageDataGlobal();
  const expected = image.width * image.height * 4;
  if (image.data.length !== expected) {
    throw new LibraryError("validation", "RGBA image buffer size does not match width and height.");
  }
  const copy = new Uint8ClampedArray(expected);
  copy.set(image.data);
  return new ImageData(copy, image.width, image.height);
}

/**
 * Decode a still JPEG, PNG, or WebP photo into upright RGBA pixels (`ImageLike`).
 * Enforces pre-decode header limits (<= 10 MiB, <= 50 MP, <= 16,384 px per side, still-only)
 * and applies EXIF orientation tags 1..8 consistently across all supported formats.
 */
export async function decodePhoto(bytes: Uint8Array): Promise<DecodedPhoto> {
  const header = inspectPhotoDimensions(bytes);
  const orientation = readExifOrientation(bytes, header.format);
  const buffer = toExactArrayBuffer(bytes);
  let decoded: { width: number; height: number; data: Uint8ClampedArray };
  try {
    if (header.format === "jpeg") {
      await initJpegDecoder();
      // Always decode raw pixels and apply our own EXIF orientation transform so
      // JPEG, WebP, and PNG share one uniform orientation path without double rotation.
      decoded = await decodeJpegWasm(buffer, { preserveOrientation: false });
    } else if (header.format === "png") {
      await initPngDecoder();
      decoded = await decodePngWasm(buffer);
    } else {
      decoded = await decodeWebpRgba(bytes);
    }
  } catch (error) {
    if (error instanceof LibraryError) throw error;
    const detail = error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error && typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message
        : String(error);
    throw new LibraryError(
      "validation",
      `Failed to decode ${header.format.toUpperCase()} photo: ${detail}`,
    );
  }
  assertPhotoDimensions(decoded.width, decoded.height);
  if (decoded.width !== header.width || decoded.height !== header.height) {
    throw new LibraryError("validation", "Decoded photo dimensions do not match its header.");
  }
  const rawData = decoded.data instanceof Uint8ClampedArray ? decoded.data : new Uint8ClampedArray(decoded.data);
  if (rawData.length !== decoded.width * decoded.height * 4) {
    throw new LibraryError("validation", "Decoded photo pixel buffer does not match image dimensions.");
  }
  const oriented = applyExifOrientation(
    { width: decoded.width, height: decoded.height, data: rawData },
    orientation,
  );
  return {
    image: oriented,
    format: header.format,
    mimeType: header.mimeType,
    orientation,
    rawWidth: decoded.width,
    rawHeight: decoded.height,
  };
}

/** Encode RGBA pixels to PNG bytes via `@jsquash/png`. */
export async function encodePng(image: ImageLike): Promise<Uint8Array> {
  await initPngEncoder();
  const tight = toTightRgba(image);
  const encoded = await encodePngWasm(tight);
  return new Uint8Array(encoded);
}

/** Encode RGBA pixels to JPEG bytes via `@jsquash/jpeg` (MozJPEG). */
export async function encodeJpeg(image: ImageLike, quality = 80): Promise<Uint8Array> {
  await initJpegEncoder();
  const tight = toTightRgba(image);
  const clampedQuality = Math.min(100, Math.max(10, Math.round(quality)));
  const encoded = await encodeJpegWasm(tight, { quality: clampedQuality });
  return new Uint8Array(encoded);
}

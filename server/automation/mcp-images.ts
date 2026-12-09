import { LibraryError } from "../../shared/project-library/format";

export const MAX_MCP_IMAGE_BYTES = 512 * 1024;
export const MAX_MCP_REPLY_IMAGE_BYTES = 1024 * 1024;
const MAX_MCP_IMAGE_SIDE = 16_384;
const MAX_MCP_IMAGE_PIXELS = 50_000_000;
const MAX_MCP_IMAGE_CHUNKS = 2048;
const MCP_IMAGES = Symbol("pocketry.mcpImages");
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface McpImageContent {
  /** Base64-encoded image bytes (<= 512 KiB decoded per image, <= 1 MiB total per reply). */
  data: string;
  mimeType: "image/jpeg" | "image/png";
}

function isValidPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;
  let seenIhdr = false;
  let seenNonEmptyIdat = false;
  let seenIend = false;
  let chunks = 0;
  while (offset + 12 <= bytes.length) {
    if (++chunks > MAX_MCP_IMAGE_CHUNKS) return false;
    const chunkLen = view.getUint32(offset);
    if (chunkLen > 0x7fffffff || offset + 12 + chunkLen > bytes.length) return false;
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (!seenIhdr) {
      if (type !== "IHDR" || chunkLen !== 13) return false;
      const width = view.getUint32(offset + 8);
      const height = view.getUint32(offset + 12);
      if (width === 0 || height === 0 || width > MAX_MCP_IMAGE_SIDE || height > MAX_MCP_IMAGE_SIDE || width * height > MAX_MCP_IMAGE_PIXELS) {
        return false;
      }
      seenIhdr = true;
    } else if (type === "acTL") {
      return false;
    } else if (type === "IDAT") {
      if (chunkLen > 0) seenNonEmptyIdat = true;
    } else if (type === "IEND") {
      if (chunkLen !== 0) return false;
      seenIend = true;
      offset += 12;
      break;
    }
    offset += 12 + chunkLen;
  }
  return seenIhdr && seenNonEmptyIdat && seenIend && offset === bytes.length;
}

function isValidJpeg(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false;
  let offset = 2;
  let seenSof = false;
  let segments = 0;
  while (offset < bytes.length - 1) {
    if (++segments > MAX_MCP_IMAGE_CHUNKS) return false;
    if (bytes[offset] !== 0xff) return false;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) return false;
    const marker = bytes[offset++];
    if (marker === 0x00) return false;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9) return false;
    if (offset + 2 > bytes.length) return false;
    const segmentLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLen < 2 || offset + segmentLen > bytes.length) return false;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segmentLen < 8) return false;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (width === 0 || height === 0 || width > MAX_MCP_IMAGE_SIDE || height > MAX_MCP_IMAGE_SIDE || width * height > MAX_MCP_IMAGE_PIXELS) {
        return false;
      }
      seenSof = true;
    }
    if (marker === 0xda) {
      return seenSof && offset + segmentLen < bytes.length - 2;
    }
    offset += segmentLen;
  }
  return false;
}

function decodeAndValidateMcpImage(image: McpImageContent): { entry: McpImageContent; decodedBytes: number } {
  if (image.mimeType !== "image/jpeg" && image.mimeType !== "image/png") {
    throw new LibraryError("validation", `Unsupported MCP image MIME type: ${String(image.mimeType)}`);
  }
  if (typeof image.data !== "string" || image.data.length === 0 || image.data.length % 4 !== 0) {
    throw new LibraryError("validation", "MCP image payload must be a non-empty canonical base64 string.");
  }
  const padding = image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0;
  const expectedBytes = (image.data.length / 4) * 3 - padding;
  if (expectedBytes <= 0 || expectedBytes > MAX_MCP_IMAGE_BYTES) {
    throw new LibraryError("resource-limit", `MCP image payload must be between 1 and ${MAX_MCP_IMAGE_BYTES} bytes.`);
  }
  if (!BASE64_PATTERN.test(image.data)) {
    throw new LibraryError("validation", "MCP image payload must be a non-empty canonical base64 string.");
  }
  const decoded = Buffer.from(image.data, "base64");
  if (decoded.length !== expectedBytes || decoded.toString("base64") !== image.data) {
    throw new LibraryError("validation", "MCP image payload must be a non-empty canonical base64 string.");
  }
  const validFormat = image.mimeType === "image/png" ? isValidPng(decoded) : isValidJpeg(decoded);
  if (!validFormat) {
    throw new LibraryError("validation", `MCP image payload is not a valid ${image.mimeType} image.`);
  }
  return { entry: Object.freeze({ data: image.data, mimeType: image.mimeType }), decodedBytes: decoded.length };
}

/** Attach bounded, format-validated MCP image content blocks to a tool result without altering
 * `structuredContent` or CLI JSON stdout (`JSON.stringify` ignores symbols). */
export function withMcpImages<T extends Record<string, unknown>>(
  result: T,
  images: readonly McpImageContent[],
): T {
  let totalBytes = 0;
  const validated: McpImageContent[] = [];
  for (const image of images) {
    const { entry, decodedBytes } = decodeAndValidateMcpImage(image);
    totalBytes += decodedBytes;
    if (totalBytes > MAX_MCP_REPLY_IMAGE_BYTES) {
      throw new LibraryError(
        "resource-limit",
        `Total MCP reply image payload must not exceed ${MAX_MCP_REPLY_IMAGE_BYTES} bytes.`,
      );
    }
    validated.push(entry);
  }
  Object.defineProperty(result, MCP_IMAGES, { value: Object.freeze(validated), enumerable: false });
  return result;
}

/** Read any MCP image blocks attached via {@link withMcpImages}. */
export function extractMcpImages(result: unknown): readonly McpImageContent[] {
  if (!result || typeof result !== "object") return [];
  const attached = (result as Record<symbol, unknown>)[MCP_IMAGES];
  return Array.isArray(attached) ? attached as McpImageContent[] : [];
}

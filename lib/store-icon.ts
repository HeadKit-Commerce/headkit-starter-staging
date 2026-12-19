/**
 * Per-store icon bytes for every browser icon URL.
 *
 * Safari (and several other browsers) request `/favicon.ico` even when HTML
 * names another icon. Older Safari also ignores SVG favicons, so the raster
 * paths (`/favicon.ico`, apple-touch PNGs, manifest PNGs) must be PNG/ICO
 * generated from the store's configured branding icon.
 *
 * Resolution is {@link import("./branding").getBrandingAssets}: dashboard
 * Mongo `iconUrl` first, commerce WP `siteIcon` fallback, then last-good GCS
 * probe. HeadKit artwork is served only when that resolver returns no icon.
 * A configured icon that cannot be fetched is a 502, never HeadKit — serving
 * the platform mark for a store that has its own icon is the failure this
 * module exists to remove.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { getBrandingAssets } from "@/lib/branding";

/** Raster (or original) format a browser icon URL returns. */
export type StoreIconFormat = "favicon" | "apple" | "png192" | "png512" | "svg";

const FETCH_TIMEOUT_MS = 4_000;
const MAX_ICON_BYTES = 2_000_000;
const FALLBACK_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "icon-fallbacks",
);

const RASTER_SIZE: Record<
  Exclude<StoreIconFormat, "svg" | "favicon">,
  number
> = {
  apple: 180,
  png192: 192,
  png512: 512,
};

const FALLBACK_FILE: Record<StoreIconFormat, string> = {
  favicon: "favicon-32.png",
  apple: "apple-180.png",
  png192: "manifest-192.png",
  png512: "manifest-512.png",
  svg: "icon-default.svg",
};

const STORE_ICON_CACHE = "public, max-age=60, stale-while-revalidate=300";
const FALLBACK_CACHE = "public, max-age=30";
const ERROR_CACHE = "no-store";

interface FetchedIcon {
  bytes: Buffer;
  contentType: string;
}

/**
 * Wrap a PNG in a single-image ICO container.
 *
 * Safari and Windows still treat `/favicon.ico` as an ICO. A PNG payload
 * inside the ICO is widely accepted and avoids a second raster format.
 */
export function pngToIco(png: Buffer, size: number): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);

  return Buffer.concat([header, entry, png]);
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function looksLikeSvg(bytes: Buffer, contentType: string): boolean {
  if (contentType.includes("svg")) return true;
  const head = bytes.subarray(0, 256).toString("utf8").trimStart();
  return head.startsWith("<svg") || head.startsWith("<?xml");
}

async function readFallback(format: StoreIconFormat): Promise<Buffer> {
  return readFile(path.join(FALLBACK_DIR, FALLBACK_FILE[format]));
}

async function fetchStoreIcon(url: string): Promise<FetchedIcon | null> {
  if (!isHttpUrl(url)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { Accept: "image/*,*/*;q=0.8" },
    });
    if (!response.ok) return null;
    if (!isHttpUrl(response.url || url)) return null;

    const lengthHeader = response.headers.get("content-length");
    if (lengthHeader !== null) {
      const declared = Number(lengthHeader);
      if (Number.isFinite(declared) && declared > MAX_ICON_BYTES) return null;
    }

    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) {
      return null;
    }

    const contentType = (
      response.headers.get("content-type") ?? "application/octet-stream"
    )
      .split(";")[0]
      ?.trim()
      .toLowerCase();

    return {
      bytes,
      contentType:
        contentType && contentType.length > 0
          ? contentType
          : "application/octet-stream",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function rasterizePng(bytes: Buffer, size: number): Promise<Buffer> {
  return sharp(bytes, { density: 384, failOn: "none" })
    .resize(size, size, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
}

function imageResponse(
  body: Buffer,
  contentType: string,
  cacheControl: string,
): Response {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function fallbackResponse(format: StoreIconFormat): Promise<Response> {
  if (format === "svg") {
    return imageResponse(
      await readFallback("svg"),
      "image/svg+xml",
      FALLBACK_CACHE,
    );
  }
  if (format === "favicon") {
    const png = await readFallback("favicon");
    return imageResponse(pngToIco(png, 32), "image/x-icon", FALLBACK_CACHE);
  }
  return imageResponse(await readFallback(format), "image/png", FALLBACK_CACHE);
}

async function storeResponse(
  format: StoreIconFormat,
  icon: FetchedIcon,
): Promise<Response> {
  if (format === "svg") {
    if (looksLikeSvg(icon.bytes, icon.contentType)) {
      return imageResponse(icon.bytes, "image/svg+xml", STORE_ICON_CACHE);
    }
    const png = await rasterizePng(icon.bytes, 192);
    return imageResponse(png, "image/png", STORE_ICON_CACHE);
  }

  const size = format === "favicon" ? 32 : RASTER_SIZE[format];
  const png = await rasterizePng(icon.bytes, size);
  if (format === "favicon") {
    return imageResponse(pngToIco(png, 32), "image/x-icon", STORE_ICON_CACHE);
  }
  return imageResponse(png, "image/png", STORE_ICON_CACHE);
}

/**
 * Resolve this store's icon and return the bytes for one browser icon URL.
 *
 * HeadKit fallback is used only when branding resolves with no icon, or when
 * branding itself cannot be read. A store that has an icon never receives
 * HeadKit artwork from this function.
 */
export async function storeIconResponse(
  format: StoreIconFormat,
): Promise<Response> {
  let iconUrl: string | null = null;
  let brandingReadable = true;
  try {
    const assets = await getBrandingAssets();
    const raw = assets.iconUrl?.trim() ?? "";
    iconUrl = raw.length > 0 ? raw : null;
  } catch {
    brandingReadable = false;
  }

  if (!iconUrl) {
    const response = await fallbackResponse(format);
    if (!brandingReadable) {
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", ERROR_CACHE);
      return new Response(response.body, { status: response.status, headers });
    }
    return response;
  }

  const fetched = await fetchStoreIcon(iconUrl);
  if (!fetched) {
    return new Response("Store icon unavailable", {
      status: 502,
      headers: { "Cache-Control": ERROR_CACHE },
    });
  }

  try {
    return await storeResponse(format, fetched);
  } catch {
    return new Response("Store icon unavailable", {
      status: 502,
      headers: { "Cache-Control": ERROR_CACHE },
    });
  }
}

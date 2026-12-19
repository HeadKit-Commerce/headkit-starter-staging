import { connection, type NextRequest } from "next/server";
import { storeIconResponse } from "@/lib/store-icon";

/**
 * GET /api/icon?size=192|512
 *
 * Dynamic PWA / share icon. Resolves the merchant mark through
 * `getBrandingAssets` (inside {@link storeIconResponse}) and rasterizes it
 * to PNG so SVG uploads still render. HeadKit artwork is used only when
 * the store has no icon.
 *
 * Org JSON-LD falls back to this URL when a store has no separate logo.
 */
export async function GET(request: NextRequest): Promise<Response> {
  await connection();
  const { searchParams } = new URL(request.url);
  const size = searchParams.get("size") === "512" ? "png512" : "png192";
  return storeIconResponse(size);
}

/** Crawlers probe share-icon URLs with HEAD. */
export async function HEAD(request: NextRequest): Promise<Response> {
  const response = await GET(request);
  return new Response(null, {
    status: response.status,
    headers: response.headers,
  });
}

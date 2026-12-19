import { connection } from "next/server";
import { storeIconResponse, type StoreIconFormat } from "@/lib/store-icon";

/**
 * Shared GET/HEAD handlers for a same-origin store icon URL.
 *
 * HEAD is included because crawlers and some browsers probe icon URLs
 * without downloading the body. `connection()` keeps the response off the
 * static shell so a build-time branding miss cannot pin HeadKit onto the
 * icon URL for the life of the deployment.
 */
export function createStoreIconRoute(format: StoreIconFormat): {
  GET: () => Promise<Response>;
  HEAD: () => Promise<Response>;
} {
  async function GET(): Promise<Response> {
    await connection();
    return storeIconResponse(format);
  }

  async function HEAD(): Promise<Response> {
    const response = await GET();
    return new Response(null, {
      status: response.status,
      headers: response.headers,
    });
  }

  return { GET, HEAD };
}

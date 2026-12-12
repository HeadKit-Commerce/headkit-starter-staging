import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import type { BrowserSeenPayload } from "@/lib/purchase-tracking";

/**
 * POST /api/tracking/browser-seen — first-party "GTM tags settled" beacon (P0).
 *
 * Fired from the purchase dataLayer `eventCallback` (see `pushGa4Ecommerce`
 * + `Ga4EcommerceEmitter`), NEVER synchronously on push. A blocked or
 * never-loaded GTM container must leave the order unmarked so P2 Measurement
 * Protocol gap-fill can send.
 *
 * P0: structured log only (`tracking.browser_seen`). P2 persists this against
 * the paid-order outbox. `sendBeacon` may post `text/plain` or
 * `application/json`; both are accepted.
 *
 * No auth: same-origin beacon from the thank-you page. Payload is capped and
 * shape-validated; nothing here mutates commerce state.
 *
 * Do not set `export const runtime` — Next cacheComponents rejects it on
 * this starter (Vercel build). Node is the default for this Route Handler.
 */

const EVENT = "tracking.browser_seen";
const MAX_BODY_BYTES = 4_096;

function parsePayload(raw: string): BrowserSeenPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const transactionId =
    typeof obj.transactionId === "string" ? obj.transactionId.trim() : "";
  if (!transactionId || transactionId.length > 64) return null;

  const orderId =
    typeof obj.orderId === "string" && obj.orderId.trim()
      ? obj.orderId.trim().slice(0, 64)
      : undefined;
  const gtmLoaded = obj.gtmLoaded === true;
  const tagsSettled = obj.tagsSettled === true;
  const timedOut = obj.timedOut === true ? true : undefined;

  return {
    transactionId: transactionId.slice(0, 64),
    ...(orderId ? { orderId } : {}),
    gtmLoaded,
    tagsSettled,
    ...(timedOut !== undefined ? { timedOut } : {}),
  };
}

export async function POST(request: Request): Promise<Response> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 });
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (raw.length > MAX_BODY_BYTES) {
    return new NextResponse(null, { status: 413 });
  }

  const payload = parsePayload(raw);
  if (!payload) {
    return new NextResponse(null, { status: 400 });
  }

  // Shadow / observe only — P2 writes the outbox "browser seen" row here.
  logger.info(EVENT, {
    transaction_id: payload.transactionId,
    ...(payload.orderId ? { order_id: payload.orderId } : {}),
    gtm_loaded: payload.gtmLoaded,
    tags_settled: payload.tagsSettled,
    ...(payload.timedOut !== undefined ? { timed_out: payload.timedOut } : {}),
  });

  return new NextResponse(null, { status: 204 });
}

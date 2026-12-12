import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import type { BrowserSeenPayload } from "@/lib/purchase-tracking";

/**
 * POST /api/tracking/browser-seen — first-party "GTM tags settled" beacon (P0/P2).
 *
 * Fired from the purchase dataLayer `eventCallback` (see `pushGa4Ecommerce`
 * + `Ga4EcommerceEmitter`), NEVER synchronously on push. A blocked or
 * never-loaded GTM container must leave the order unmarked so Measurement
 * Protocol gap-fill can send.
 *
 * Always structured-logs (`tracking.browser_seen`). When
 * `HEADKIT_COMMERCE_URL` is set, also POSTs the same JSON to commerce
 * `/tracking/browser-seen` with `x-headkit-key` so the outbox can mark
 * `browser_seen` (tagsSettled only — commerce enforces that gate too).
 *
 * No auth on the storefront hop: same-origin beacon from the thank-you page.
 * Payload is capped and shape-validated.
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

async function forwardToCommerce(
  payload: BrowserSeenPayload,
): Promise<{ forwarded: boolean; status?: number; error?: string }> {
  const commerceURL = env.HEADKIT_COMMERCE_URL;
  const publicKey = env.NEXT_PUBLIC_HEADKIT_PUBLIC_KEY;
  if (!commerceURL || !publicKey) {
    return { forwarded: false };
  }

  const target = new URL("/tracking/browser-seen", commerceURL).toString();
  try {
    const res = await fetch(target, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-headkit-key": publicKey,
      },
      body: JSON.stringify({
        transactionId: payload.transactionId,
        ...(payload.orderId ? { orderId: payload.orderId } : {}),
        gtmLoaded: payload.gtmLoaded,
        tagsSettled: payload.tagsSettled,
        ...(payload.timedOut !== undefined
          ? { timedOut: payload.timedOut }
          : {}),
      }),
      // Beacon path must not hang the thank-you response.
      signal: AbortSignal.timeout(3_000),
      cache: "no-store",
    });
    if (!res.ok) {
      return {
        forwarded: true,
        status: res.status,
        error: `commerce responded ${res.status}`,
      };
    }
    return { forwarded: true, status: res.status };
  } catch (err) {
    return {
      forwarded: true,
      error: err instanceof Error ? err.message : "forward failed",
    };
  }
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

  const forward = await forwardToCommerce(payload);

  logger.info(EVENT, {
    transaction_id: payload.transactionId,
    ...(payload.orderId ? { order_id: payload.orderId } : {}),
    gtm_loaded: payload.gtmLoaded,
    tags_settled: payload.tagsSettled,
    ...(payload.timedOut !== undefined ? { timed_out: payload.timedOut } : {}),
    commerce_forwarded: forward.forwarded,
    ...(forward.status !== undefined
      ? { commerce_status: forward.status }
      : {}),
    ...(forward.error ? { commerce_error: forward.error } : {}),
  });

  return new NextResponse(null, { status: 204 });
}

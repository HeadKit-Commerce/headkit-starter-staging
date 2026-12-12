"use client";

import { useEffect } from "react";
import {
  GA4_ECOMMERCE_EVENTS,
  pushGa4Ecommerce,
  pushGa4EcommerceOnce,
  type Ga4EcommerceEvent,
} from "@/lib/ga4-ecommerce";
import {
  BROWSER_SEEN_BEACON_PATH,
  PURCHASE_EVENT_TIMEOUT_MS,
  type BrowserSeenPayload,
} from "@/lib/purchase-tracking";

interface Props {
  /**
   * The finished event, built on the SERVER by one of the domain builders in
   * `lib/ga4-ecommerce.ts`. Passing a built payload rather than the cart/order
   * keeps every mapping decision in that one module — this component only
   * pushes. `null` renders nothing, which is how an empty cart or an
   * unreadable order opts out.
   */
  event: Ga4EcommerceEvent | null;
  /**
   * When set, the event is pushed at most once per tab session under this key.
   * Required for `purchase`: the confirmation route renders more than once per
   * order (a session-processing pass redirects to a clean URL, and the shopper
   * can reload or return to the page), and each render is another mount.
   */
  dedupeKey?: string;
  /**
   * Woo database order id for the browser-seen beacon (P0). Optional; the
   * transaction_id on the purchase payload is the primary key.
   */
  orderId?: string;
}

/**
 * First-party "tags settled" beacon. Must only run from a purchase
 * dataLayer `eventCallback` — never synchronously on push (ENG-925 / plan P0).
 * `sendBeacon` preferred; `fetch({ keepalive })` as fallback. Failures are
 * swallowed: a missing beacon leaves the order eligible for P2 gap-fill.
 */
function fireBrowserSeenBeacon(payload: BrowserSeenPayload): void {
  try {
    const body = JSON.stringify(payload);
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function"
    ) {
      // text/plain keeps sendBeacon from forcing a CORS preflight; the route
      // accepts both text/plain and application/json bodies.
      const blob = new Blob([body], { type: "text/plain" });
      navigator.sendBeacon(BROWSER_SEEN_BEACON_PATH, blob);
      return;
    }
    void fetch(BROWSER_SEEN_BEACON_PATH, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
      keepalive: true,
    });
  } catch {
    /* never block confirmation */
  }
}

function gtmIsLoaded(): boolean {
  if (typeof window === "undefined") return false;
  return (
    typeof (window as Window & { google_tag_manager?: unknown })
      .google_tag_manager !== "undefined"
  );
}

/**
 * Pushes one prepared GA4 ecommerce event into `dataLayer` on mount.
 *
 * For `purchase`, the push carries GTM `eventCallback` + `eventTimeout`. The
 * first-party browser-seen beacon fires ONLY from that callback — so a blocked
 * or never-loaded GTM container leaves the order unmarked for P2 gap-fill.
 *
 * Client-only by construction — the push helper returns before touching
 * `window` during SSR, and the effect never runs on the server.
 */
export function Ga4EcommerceEmitter({
  event,
  dedupeKey,
  orderId,
}: Props): null {
  // Depend on the serialized payload, not the object: a server component hands
  // this a structurally-identical but referentially-new object on every render,
  // which would re-fire the effect on each one.
  const payload = event ? JSON.stringify(event) : null;
  const orderIdKey = orderId ?? "";

  useEffect(() => {
    if (!payload) return;
    const parsed = JSON.parse(payload) as Ga4EcommerceEvent;
    const isPurchase = parsed.event === GA4_ECOMMERCE_EVENTS.PURCHASE;
    const transactionId = parsed.ecommerce.transaction_id?.trim() ?? "";

    if (isPurchase && transactionId) {
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
      }, PURCHASE_EVENT_TIMEOUT_MS);

      const options = {
        eventTimeout: PURCHASE_EVENT_TIMEOUT_MS,
        eventCallback: () => {
          window.clearTimeout(timeoutId);
          fireBrowserSeenBeacon({
            transactionId,
            ...(orderIdKey ? { orderId: orderIdKey } : {}),
            gtmLoaded: gtmIsLoaded(),
            tagsSettled: true,
            ...(timedOut ? { timedOut: true } : {}),
          });
        },
      };

      if (dedupeKey) {
        const pushed = pushGa4EcommerceOnce(dedupeKey, parsed, options);
        if (!pushed) window.clearTimeout(timeoutId);
        return () => window.clearTimeout(timeoutId);
      }
      pushGa4Ecommerce(parsed, options);
      return () => window.clearTimeout(timeoutId);
    }

    if (dedupeKey) {
      pushGa4EcommerceOnce(dedupeKey, parsed);
      return;
    }
    pushGa4Ecommerce(parsed);
  }, [payload, dedupeKey, orderIdKey]);

  return null;
}

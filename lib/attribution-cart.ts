"use server";

import { headers } from "next/headers";
import {
  ATTRIBUTION_COOKIE,
  attributionFromRequest,
  parseAttributionCookie,
  shopifyAttributionAttributes,
  shopperRequestContext,
  type AttributionState,
} from "@/lib/attribution";
import { getCartAction, updateCartAttributesAction } from "@/lib/cart-actions";
import { hasHostedCheckout } from "@/lib/hosted-checkout";

/**
 * Stamp attribution + request context onto the Shopify cart as hidden
 * `_hk_*` attributes. Safe to call repeatedly — Shopify merges by key.
 *
 * WooCommerce stores do not accept cart attributes; the cookie + beacon
 * path covers them. Calling this on Woo is a no-op that returns success.
 *
 * The AfterPaid / Meta CAPI consumers land in P2; this only ensures the
 * attributes exist on the cart before `checkoutUrl` is followed.
 */
export async function stampTrackingAttributesAction(input?: {
  /** Optional override when the browser already merged cookies client-side. */
  attribution?: AttributionState | null;
}): Promise<{ success: boolean; error?: string }> {
  const cart = await getCartAction();
  if (!hasHostedCheckout(cart)) {
    return { success: true };
  }

  const headerList = await headers();
  const shopper = shopperRequestContext(headerList);

  let attribution = input?.attribution ?? null;
  if (!attribution) {
    const cookie = headerList.get("cookie") ?? "";
    const match = cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${ATTRIBUTION_COOKIE}=`));
    const raw = match
      ? decodeURIComponent(match.slice(ATTRIBUTION_COOKIE.length + 1))
      : null;
    attribution =
      parseAttributionCookie(raw) ??
      attributionFromRequest({
        url: new URL("https://local.invalid/"),
        cookieHeader: cookie,
      });
  }

  const attributes = shopifyAttributionAttributes(attribution, shopper);
  if (attributes.length === 0) {
    return { success: true };
  }

  return updateCartAttributesAction(attributes);
}

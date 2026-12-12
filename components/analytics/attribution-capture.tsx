"use client";

import { useEffect } from "react";
import {
  ATTRIBUTION_COOKIE,
  ATTRIBUTION_MAX_AGE_SEC,
  clientIdFromGaCookie,
  firstGaSessionCookie,
  mergeAttributionState,
  parseAttributionCookie,
  serializeAttributionCookie,
  sessionIdFromGaSessionCookie,
} from "@/lib/attribution";

function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!match) return undefined;
  return decodeURIComponent(match.slice(name.length + 1));
}

function writeAttributionCookie(value: string): void {
  const secure =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${ATTRIBUTION_COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${ATTRIBUTION_MAX_AGE_SEC}; SameSite=Lax${secure}`;
}

/**
 * Keeps the first-/last-touch attribution cookie fresh after hydration.
 *
 * The proxy already captures query-string clicks before Shopify's
 * server-side redirect can drop them. This component fills the half the
 * proxy cannot see — `_ga` / `_fbp` / `_fbc` are browser-set after GTM
 * loads — and re-merges any late client navigations that carry UTMs.
 *
 * Mount once from the root layout as a sibling of `{children}` so it
 * never wraps a route (see AGENTS.md on root-layout Suspense).
 */
export function AttributionCapture() {
  useEffect(() => {
    const params = Object.fromEntries(
      new URLSearchParams(window.location.search).entries(),
    );
    const existing = parseAttributionCookie(readCookie(ATTRIBUTION_COOKIE));
    const next = mergeAttributionState(existing, {
      now: Date.now(),
      searchParams: params,
      landing: `${window.location.pathname}${window.location.search}`,
      // GA / Meta cookies may arrive after GTM's idle schedule. Re-read
      // them on every mount so a late tag still stamps the cart.
      clientId: clientIdFromGaCookie(readCookie("_ga")),
      sessionId: sessionIdFromGaSessionCookie(
        firstGaSessionCookie(document.cookie),
      ),
      fbp: readCookie("_fbp"),
      fbc: readCookie("_fbc"),
    });

    writeAttributionCookie(serializeAttributionCookie(next));
  }, []);

  return null;
}

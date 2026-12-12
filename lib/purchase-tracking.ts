/**
 * Success-page purchase observability (P0 / ENG-925).
 *
 * Logs every confirmation branch with whether a GA4 `purchase` was (or will
 * be) emitted and why. Vercel Runtime Logs for `/checkout/success/*` are the
 * 7-day reconcile input against Woo paid orders — never-rendered vs blocked
 * tags vs deliberate no-emit (quote / full refund).
 *
 * The browser-seen beacon (`/api/tracking/browser-seen`) is the OTHER half:
 * it records that GTM tags settled (or timed out) for a transaction. That
 * signal must fire from dataLayer `eventCallback`, never synchronously on
 * push — otherwise a blocked tag still marks the order "seen" and server
 * gap-fill (P2) never runs.
 */

import { logger, type LogFields } from "@/lib/logger";

/** Stable branch ids for the confirmation route family. */
export type PurchaseBranch =
  | "purchase_emitted"
  | "purchase_builder_null"
  | "quote_no_emit"
  | "fully_refunded_no_emit"
  | "draft_unreadable_pending"
  | "order_refused"
  | "order_validation"
  | "payment_processing"
  | "unexpected_finalize_pending";

export interface PurchaseBranchLog {
  branch: PurchaseBranch;
  /** URL / session order id (Woo database id as string). */
  orderId?: string | null;
  /** Shopper-facing order number when known. */
  orderNumber?: string | null;
  sessionId?: string | null;
  walletType?: string | null;
  paymentMethod?: string | null;
  /** Whether the page mounted Ga4EcommerceEmitter with a non-null purchase. */
  purchaseEmitted: boolean;
  /** Short machine reason when purchaseEmitted is false. */
  reason?: string | null;
}

const EVENT = "checkout.purchase_branch";

/**
 * One structured line per confirmation disposition. Safe fields only — no
 * addresses, emails, or payment payloads.
 */
export function logPurchaseBranch(entry: PurchaseBranchLog): void {
  const fields: LogFields = {
    branch: entry.branch,
    purchase_emitted: entry.purchaseEmitted,
  };
  if (entry.orderId) fields["order_id"] = entry.orderId;
  if (entry.orderNumber) fields["order_number"] = entry.orderNumber;
  if (entry.sessionId) fields["session_id"] = entry.sessionId;
  if (entry.walletType) fields["wallet_type"] = entry.walletType;
  if (entry.paymentMethod) fields["payment_method"] = entry.paymentMethod;
  if (entry.reason) fields["reason"] = entry.reason;
  logger.info(EVENT, fields);
}

/** Default GTM settle window for purchase `eventTimeout` (ms). */
export const PURCHASE_EVENT_TIMEOUT_MS = 2000;

/**
 * First-party beacon path. Same-origin POST from the purchase
 * `eventCallback`; P2 will persist this as the outbox "browser seen" flag.
 */
export const BROWSER_SEEN_BEACON_PATH = "/api/tracking/browser-seen";

export interface BrowserSeenPayload {
  transactionId: string;
  orderId?: string;
  /** Whether `window.google_tag_manager` existed when the purchase was pushed. */
  gtmLoaded: boolean;
  /** True when GTM invoked eventCallback (tags settled or eventTimeout). */
  tagsSettled: boolean;
  /** True when the callback ran because of eventTimeout rather than tag completion. */
  timedOut?: boolean;
}

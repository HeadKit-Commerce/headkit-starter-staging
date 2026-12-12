/**
 * The storefront's GA4 ecommerce data layer — the ONE definition of what this
 * app pushes into `window.dataLayer`.
 *
 * ---------------------------------------------------------------------------
 * Why this module exists at all
 * ---------------------------------------------------------------------------
 * Stores built from this starter load a Google Tag Manager container that was
 * written against the GA4 recommended ecommerce events. Bike Society's
 * container (`GTM-TFBM7QP`, audited 2026-09-22) holds 18 GA4 event tags and 12
 * Google Ads conversion labels, every one of them triggered by an event NAME
 * and reading an `ecommerce` object by FIELD name. Until this module existed
 * the storefront pushed nothing but GTM's own `gtm.js` bootstrap, so all 30 of
 * those tags were dead: no GA4 ecommerce, and no Google Ads conversion.
 *
 * The contract is therefore shared with a system that lives outside this
 * repository and cannot be type-checked against it. A rename on either side
 * silently kills a conversion — which is why every event name and payload key
 * is fixed here, in one module, and asserted against an explicit fixture in
 * `ga4-ecommerce.test.ts`.
 *
 * ---------------------------------------------------------------------------
 * How the pushes reach GTM
 * ---------------------------------------------------------------------------
 * `components/headkit-ui/deferred-third-party-scripts.tsx` loads gtm.js on
 * idle (a `requestIdleCallback` with a 4 s cap, plus a first-gesture
 * fallback) — a deliberate Core Web Vitals decision. Pushes made BEFORE
 * gtm.js arrives are not lost: `dataLayer` is a plain array until GTM replaces
 * `push`, and GTM replays everything already queued when it loads. So nothing
 * here may reorder or eagerly load GTM, and nothing here may assume GTM is
 * present.
 *
 * ---------------------------------------------------------------------------
 * Money (ENG-926)
 * ---------------------------------------------------------------------------
 * Item `price` and event `value` follow GA4's recommended ecommerce shape:
 * EXCLUDING tax and shipping. For a WooCommerce Store API line that means
 * `lineSubtotal` / quantity (tax lives in the sibling `*_tax` field — see
 * `lib/cart-prices.ts`). For a hosted-checkout (Shopify) cart the provider's
 * totals already follow its own convention, so `lineDisplayTotal` remains the
 * source. Purchase `value` is always `ga4ItemsValue(items)` — never the
 * tax-inclusive order `totalPrice` — with `tax` and `shipping` reported
 * alongside. Visible price rows on the storefront stay tax-inclusive via
 * `lib/cart-prices.ts`; only this module is the GA4 wire format.
 *
 * Brand / category enrichment (ENG-926) rides on `CartItem.brands`,
 * `categories`, and `categoryPath` from commerce. The same helpers map a PDP
 * product and a cart/order line so `item_id` / brand / category keys stay
 * consistent across `view_item` and `purchase`.
 */

import { lineDisplayTotal, type DisplayTotalsSource } from "@/lib/cart-prices";
import { hasHostedCheckout } from "@/lib/hosted-checkout";
import { decodeHtmlEntities, getFloatVal } from "@/lib/utils";
import {
  shortfallNetTax,
  splitOrderLines,
  type StockShortfall,
} from "@/lib/stock-shortfall";

declare global {
  interface Window {
    // Same type `@next/third-parties` declares (`Object[]` in
    // dist/types/google.d.ts). A second declaration has to match exactly or
    // tsc rejects the merge (TS2717), so this cannot be the primitive
    // `object` the lint rule wants.
    // eslint-disable-next-line @typescript-eslint/no-wrapper-object-types -- must match @next/third-parties Window.dataLayer
    dataLayer?: Object[];
  }
}

/**
 * The event names the GTM container triggers on. These strings are the
 * contract: they are GA4's recommended-event names and are matched verbatim by
 * tag triggers in a container this repository does not control.
 */
export const GA4_ECOMMERCE_EVENTS = {
  VIEW_ITEM: "view_item",
  VIEW_ITEM_LIST: "view_item_list",
  SELECT_ITEM: "select_item",
  ADD_TO_CART: "add_to_cart",
  REMOVE_FROM_CART: "remove_from_cart",
  VIEW_CART: "view_cart",
  BEGIN_CHECKOUT: "begin_checkout",
  PURCHASE: "purchase",
  ADD_TO_WISHLIST: "add_to_wishlist",
} as const;

export type Ga4EcommerceEventName =
  (typeof GA4_ECOMMERCE_EVENTS)[keyof typeof GA4_ECOMMERCE_EVENTS];

/**
 * One entry of the `ecommerce.items` array, in GA4's recommended shape.
 *
 * `item_id` / `item_name` / `price` / `quantity` are emitted on every surface.
 * Brand / category / path keys are emitted only where the surface genuinely
 * has them (ENG-926). Omitting a field the surface does not know is correct;
 * inventing one is not.
 */
export interface Ga4Item {
  item_id: string;
  item_name: string;
  price: number;
  quantity: number;
  item_brand?: string;
  item_variant?: string;
  item_category?: string;
  item_category2?: string;
  item_category3?: string;
  item_category4?: string;
  item_category5?: string;
  index?: number;
  item_list_name?: string;
}

/** The `ecommerce` object GTM's variables read. */
export interface Ga4Ecommerce {
  currency?: string;
  value?: number;
  transaction_id?: string;
  tax?: number;
  shipping?: number;
  coupon?: string;
  item_list_name?: string;
  items: Ga4Item[];
}

/** One `dataLayer` entry: the event name plus its `ecommerce` payload. */
export interface Ga4EcommerceEvent {
  event: Ga4EcommerceEventName;
  ecommerce: Ga4Ecommerce;
}

/**
 * Optional GTM settle hooks for a push.
 *
 * `eventCallback` / `eventTimeout` are GTM's own fields on a dataLayer event.
 * GTM invokes the callback when every tag that fired on the event has
 * finished, or when `eventTimeout` elapses — whichever comes first. Until GTM
 * loads (or if it is blocked forever), a plain-array `push` never runs the
 * callback, which is the property P0's browser-seen beacon relies on: a
 * blocked container must leave the order unmarked so Measurement Protocol
 * gap-fill (P2) still runs. Never treat "we pushed" as "tags settled".
 */
export interface PushGa4Options {
  eventCallback?: () => void;
  eventTimeout?: number;
}

/** Round to cents. Guards against float noise like `59.949999999999996`. */
function money(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Push one ecommerce event.
 *
 * The `{ ecommerce: null }` reset immediately before it is Google's own
 * guidance: `dataLayer` entries merge, so without it the `items` of a previous
 * event bleed into the next one whenever the later event omits a key the
 * earlier one set.
 *
 * SSR-safe by construction — a server render returns before touching `window`.
 */
export function pushGa4Ecommerce(
  event: Ga4EcommerceEvent,
  options?: PushGa4Options,
): void {
  if (typeof window === "undefined") return;
  const dataLayer = (window.dataLayer = window.dataLayer ?? []);
  dataLayer.push({ ecommerce: null });
  if (options?.eventCallback) {
    const entry: Record<string, unknown> = {
      event: event.event,
      ecommerce: event.ecommerce,
      eventCallback: options.eventCallback,
    };
    if (options.eventTimeout !== undefined) {
      entry.eventTimeout = options.eventTimeout;
    }
    dataLayer.push(entry);
    return;
  }
  dataLayer.push(event);
}

const DEDUPE_PREFIX = "hk_ga4_";

/**
 * Push an event at most once per browser, keyed by `dedupeKey`.
 *
 * `purchase` needs this: the confirmation route renders more than once for a
 * single order (the session-processing pass redirects to a clean URL, and the
 * shopper can reload or come back to a bookmarked confirmation), and each of
 * those is a separate mount of the same React tree. A second `purchase` with
 * the same `transaction_id` is a duplicated Google Ads conversion.
 *
 * `localStorage` is the store (ENG-926): it survives the redirect, a reload,
 * and a later session on the same browser — so a returning shopper cannot
 * re-fire a conversion for an order they already saw. Access is wrapped
 * because a browser with site data blocked throws on the accessor itself — in
 * that case the event still fires, which is the safe failure direction (a
 * missing conversion is worse than a duplicate).
 *
 * @returns whether the event was pushed.
 */
export function pushGa4EcommerceOnce(
  dedupeKey: string,
  event: Ga4EcommerceEvent,
  options?: PushGa4Options,
): boolean {
  if (typeof window === "undefined") return false;
  const storageKey = `${DEDUPE_PREFIX}${dedupeKey}`;
  try {
    if (window.localStorage.getItem(storageKey) !== null) return false;
    window.localStorage.setItem(storageKey, "1");
  } catch {
    /* storage unavailable — fall through and emit */
  }
  pushGa4Ecommerce(event, options);
  return true;
}

// ---------------------------------------------------------------------------
// Mapping — SDK shapes to `Ga4Item`
// ---------------------------------------------------------------------------

type NamedTerm = { name: string };

/**
 * A catalog product, as these mappers need it.
 *
 * Deliberately structural and all-optional beyond id/name: the PDP passes a
 * `ProductFieldsFragment` (brands, categories, sku, variations), a PLP card
 * passes a `ProductSummaryFieldsFragment` (none of those), and both must map
 * through one function.
 */
export interface Ga4ProductLike {
  id: string;
  name: string;
  sku?: string | null;
  price?: string | null;
  brands?: ReadonlyArray<NamedTerm> | null;
  categories?: ReadonlyArray<NamedTerm> | null;
  /** Root-first ancestry when commerce supplies it (ENG-926). */
  categoryPath?: ReadonlyArray<NamedTerm> | null;
}

/** Optional per-surface detail for {@link productToGa4Item}. */
export interface Ga4ProductItemOptions {
  /** Unit price. Defaults to the product's own `price`. */
  price?: number;
  quantity?: number;
  /** Human-readable variant, e.g. `"Carbon Black / 54"`. */
  variant?: string | null;
  /** Zero-based position, for list surfaces. */
  index?: number;
  itemListName?: string;
  /** Overrides `sku ?? id` — use when a VARIATION is the thing being reported. */
  itemId?: string;
}

/** Apply GA4 item_category / item_category2–5 from a root-first path. */
function applyCategoryFields(
  item: Ga4Item,
  path: ReadonlyArray<NamedTerm> | null | undefined,
  fallbackLeaf?: NamedTerm | null,
): void {
  const names = (path ?? [])
    .map((term) => decodeHtmlEntities(term.name).trim())
    .filter((name) => name.length > 0);
  if (names.length === 0) {
    const leaf = fallbackLeaf?.name
      ? decodeHtmlEntities(fallbackLeaf.name).trim()
      : "";
    if (leaf) item.item_category = leaf;
    return;
  }
  // noUncheckedIndexedAccess — names[0] is string | undefined until narrowed.
  const root = names[0];
  if (root) item.item_category = root;
  if (names[1]) item.item_category2 = names[1];
  if (names[2]) item.item_category3 = names[2];
  if (names[3]) item.item_category4 = names[3];
  if (names[4]) item.item_category5 = names[4];
}

/**
 * `item_id` prefers the SKU: it is the identifier a merchant recognises and the
 * one a Google Merchant Center feed is keyed on, so a Shopping/Performance Max
 * conversion can be attributed to the right product. The numeric id is the
 * fallback for a product with no SKU.
 */
export function productToGa4Item(
  product: Ga4ProductLike,
  options: Ga4ProductItemOptions = {},
): Ga4Item {
  const brand = product.brands?.[0]?.name;
  const variant = options.variant ?? undefined;
  const item: Ga4Item = {
    item_id: options.itemId ?? (product.sku?.trim() || String(product.id)),
    item_name: decodeHtmlEntities(product.name),
    price: money(options.price ?? getFloatVal(product.price)),
    quantity: options.quantity ?? 1,
  };
  if (brand) item.item_brand = decodeHtmlEntities(brand);
  if (variant) item.item_variant = decodeHtmlEntities(variant);
  applyCategoryFields(
    item,
    product.categoryPath,
    product.categories?.[0] ?? null,
  );
  if (options.index !== undefined) item.index = options.index;
  if (options.itemListName) item.item_list_name = options.itemListName;
  return item;
}

/**
 * A cart or order line, as these mappers need it. The cart and order GraphQL
 * selections agree on every field read here, so one mapper serves both.
 */
export interface Ga4LineLike {
  id: string;
  name: string;
  quantity: number;
  sku?: string | null;
  prices?: { price?: string | null } | null;
  totals?: {
    lineSubtotal?: string | null;
    lineSubtotalTax?: string | null;
    lineTotal?: string | null;
    lineTotalTax?: string | null;
  } | null;
  variation?: ReadonlyArray<{ attribute: string; value: string }> | null;
  brands?: ReadonlyArray<NamedTerm> | null;
  categories?: ReadonlyArray<NamedTerm> | null;
  categoryPath?: ReadonlyArray<NamedTerm> | null;
}

/** `"Carbon Black / 54"` from a line's variation pairs; `undefined` when none. */
export function ga4LineVariant(
  variation:
    | ReadonlyArray<{ attribute: string; value: string }>
    | null
    | undefined,
): string | undefined {
  const parts = (variation ?? [])
    .map((pair) => decodeHtmlEntities(pair.value))
    .filter((value) => value.trim().length > 0);
  return parts.length > 0 ? parts.join(" / ") : undefined;
}

/**
 * Per-unit line price for a GA4 item.
 *
 * WooCommerce: EX-TAX (`lineSubtotal` preferred, else `lineTotal`) ÷ quantity.
 * Hosted checkout (Shopify): the provider's own convention via
 * `lineDisplayTotal`.
 */
function ga4LineUnitPrice(
  line: Ga4LineLike,
  source: DisplayTotalsSource | null,
): number {
  const quantity = line.quantity > 0 ? line.quantity : 1;
  if (hasHostedCheckout(source)) {
    return lineDisplayTotal(line.totals, line.prices?.price, source) / quantity;
  }
  if (line.totals?.lineSubtotal != null) {
    return getFloatVal(line.totals.lineSubtotal) / quantity;
  }
  if (line.totals?.lineTotal != null) {
    return getFloatVal(line.totals.lineTotal) / quantity;
  }
  return getFloatVal(line.prices?.price);
}

/**
 * Map one cart/order line.
 *
 * `price` is the per-unit figure GA4 recommends (ex tax/shipping on Woo).
 * `price × quantity` summed across items is what has to reconcile with the
 * event's `value`. Brand / category / path come from commerce enrichment
 * (ENG-926) when present.
 */
export function lineToGa4Item(
  line: Ga4LineLike,
  source: DisplayTotalsSource | null,
  index?: number,
): Ga4Item {
  const variant = ga4LineVariant(line.variation);
  const brand = line.brands?.[0]?.name;
  const item: Ga4Item = {
    item_id: line.sku?.trim() || String(line.id),
    item_name: decodeHtmlEntities(line.name),
    price: money(ga4LineUnitPrice(line, source)),
    quantity: line.quantity,
  };
  if (brand) item.item_brand = decodeHtmlEntities(brand);
  if (variant) item.item_variant = variant;
  applyCategoryFields(item, line.categoryPath, line.categories?.[0] ?? null);
  if (index !== undefined) item.index = index;
  return item;
}

/** Sum of `price × quantity` across items — the `value` of a multi-item event. */
export function ga4ItemsValue(items: readonly Ga4Item[]): number {
  return money(
    items.reduce((total, item) => total + item.price * item.quantity, 0),
  );
}

// ---------------------------------------------------------------------------
// Event builders — pure, so the payload shape is testable without a DOM
// ---------------------------------------------------------------------------

export function buildViewItem(
  currency: string,
  item: Ga4Item,
): Ga4EcommerceEvent {
  return {
    event: GA4_ECOMMERCE_EVENTS.VIEW_ITEM,
    ecommerce: {
      currency,
      value: money(item.price * item.quantity),
      items: [item],
    },
  };
}

export function buildAddToCart(
  currency: string,
  items: Ga4Item[],
): Ga4EcommerceEvent {
  return {
    event: GA4_ECOMMERCE_EVENTS.ADD_TO_CART,
    ecommerce: { currency, value: ga4ItemsValue(items), items },
  };
}

export function buildRemoveFromCart(
  currency: string,
  items: Ga4Item[],
): Ga4EcommerceEvent {
  return {
    event: GA4_ECOMMERCE_EVENTS.REMOVE_FROM_CART,
    ecommerce: { currency, value: ga4ItemsValue(items), items },
  };
}

export function buildAddToWishlist(
  currency: string,
  item: Ga4Item,
): Ga4EcommerceEvent {
  return {
    event: GA4_ECOMMERCE_EVENTS.ADD_TO_WISHLIST,
    ecommerce: {
      currency,
      value: money(item.price * item.quantity),
      items: [item],
    },
  };
}

export function buildViewItemList(
  itemListName: string,
  items: Ga4Item[],
): Ga4EcommerceEvent {
  return {
    event: GA4_ECOMMERCE_EVENTS.VIEW_ITEM_LIST,
    ecommerce: { item_list_name: itemListName, items },
  };
}

export function buildSelectItem(
  itemListName: string,
  item: Ga4Item,
): Ga4EcommerceEvent {
  return {
    event: GA4_ECOMMERCE_EVENTS.SELECT_ITEM,
    ecommerce: { item_list_name: itemListName, items: [item] },
  };
}

export function buildViewCart(
  currency: string,
  items: Ga4Item[],
  value: number,
): Ga4EcommerceEvent {
  return {
    event: GA4_ECOMMERCE_EVENTS.VIEW_CART,
    ecommerce: { currency, value: money(value), items },
  };
}

export function buildBeginCheckout(
  currency: string,
  items: Ga4Item[],
  value: number,
  coupon?: string | undefined,
): Ga4EcommerceEvent {
  const ecommerce: Ga4Ecommerce = { currency, value: money(value), items };
  if (coupon) ecommerce.coupon = coupon;
  return { event: GA4_ECOMMERCE_EVENTS.BEGIN_CHECKOUT, ecommerce };
}

/** The fields a `purchase` carries. `transaction_id` is what Google Ads dedupes on. */
export interface Ga4PurchaseInput {
  transactionId: string;
  currency: string;
  value: number;
  tax: number;
  shipping: number;
  items: Ga4Item[];
  coupon?: string | undefined;
}

export function buildPurchase(input: Ga4PurchaseInput): Ga4EcommerceEvent {
  const ecommerce: Ga4Ecommerce = {
    transaction_id: input.transactionId,
    currency: input.currency,
    value: money(input.value),
    tax: money(input.tax),
    shipping: money(input.shipping),
    items: input.items,
  };
  if (input.coupon) ecommerce.coupon = input.coupon;
  return { event: GA4_ECOMMERCE_EVENTS.PURCHASE, ecommerce };
}

// ---------------------------------------------------------------------------
// Domain builders — one cart / one order in, one finished event out
// ---------------------------------------------------------------------------

/** A cart or order, as the two domain builders below read it. */
export interface Ga4CartLike extends DisplayTotalsSource {
  currency?: { code?: string | null } | null;
  items?: readonly Ga4LineLike[] | null;
  coupons?: ReadonlyArray<{ code?: string | null }> | null;
}

/** A placed order. `orderNumber` is what the shopper and the merchant both see. */
export interface Ga4OrderLike extends Ga4CartLike {
  orderNumber?: string | null;
  databaseId?: string | null;
  totals?:
    | (DisplayTotalsSource["totals"] & {
        totalPrice?: string | null;
        totalTax?: string | null;
      })
    | null;
}

function cartCurrency(source: Ga4CartLike, fallback: string): string {
  return source.currency?.code?.trim() || fallback;
}

/**
 * `begin_checkout` for a cart.
 *
 * `value` is `ga4ItemsValue` — the GA4 items sum (ex tax/shipping on Woo),
 * deliberately NOT the cart's `totalPrice`. At the moment checkout opens no
 * shipping rate has been chosen, so the items sum is the only figure that is
 * both stable and equal to the bag the shopper was just looking at. Shipping
 * is reported once, on `purchase`.
 */
export function buildBeginCheckoutFromCart(
  cart: Ga4CartLike,
  fallbackCurrency: string,
): Ga4EcommerceEvent | null {
  const lines = cart.items ?? [];
  if (lines.length === 0) return null;
  const items = lines.map((line, index) => lineToGa4Item(line, cart, index));
  const coupon = cart.coupons?.[0]?.code?.trim();
  return buildBeginCheckout(
    cartCurrency(cart, fallbackCurrency),
    items,
    ga4ItemsValue(items),
    coupon || undefined,
  );
}

/** `view_cart` for a cart. Same items and value basis as `begin_checkout`. */
export function buildViewCartFromCart(
  cart: Ga4CartLike,
  fallbackCurrency: string,
): Ga4EcommerceEvent | null {
  const lines = cart.items ?? [];
  if (lines.length === 0) return null;
  const items = lines.map((line, index) => lineToGa4Item(line, cart, index));
  return buildViewCart(
    cartCurrency(cart, fallbackCurrency),
    items,
    ga4ItemsValue(items),
  );
}

/**
 * `purchase` for a placed order — the event that restores the Google Ads
 * conversion labels.
 *
 * `value` is `ga4ItemsValue(items)` (ENG-926): the sum of per-unit item prices
 * excluding tax and shipping — GA4's recommended ecommerce shape. `tax` and
 * `shipping` are reported alongside. The confirmation page's Total row still
 * prints the tax-inclusive grand total; only this wire format changed.
 *
 * Returns `null` when the order carries no id to deduplicate on: a `purchase`
 * without `transaction_id` is worse than none, because Google Ads cannot
 * collapse repeats of it. Also `null` for an order whose items ALL sold out
 * during payment and were refunded (`shortfall.fullyRefunded`).
 *
 * `shortfall` changes WHEN the event fires and with what numbers, never its
 * name or fields: a partly refunded order reports what was KEPT (value =
 * `ga4ItemsValue` of kept items).
 */
export function buildPurchaseFromOrder(
  order: Ga4OrderLike,
  shippingTotal: number,
  fallbackCurrency: string,
  shortfall?: StockShortfall | null,
): Ga4EcommerceEvent | null {
  const transactionId =
    order.orderNumber?.trim() ||
    (order.databaseId ? String(order.databaseId) : "");
  if (!transactionId) return null;
  const coupon = order.coupons?.[0]?.code?.trim();
  const currency = cartCurrency(order, fallbackCurrency);
  const total = getFloatVal(order.totals?.totalPrice);
  const tax = getFloatVal(order.totals?.totalTax);

  if (shortfall && shortfall.lines.length > 0) {
    // Items sold out while the payment was processing and the theme refunded
    // them (`lib/stock-shortfall.ts`). A fully refunded order is not a sale,
    // so it reports none — a `purchase` here would book a Google Ads
    // conversion for money that went straight back. A partly refunded one
    // reports what was KEPT: the kept units of each line, and
    // `ga4ItemsValue` of those units. Tax is `shortfallNetTax` because the
    // record does not split the refund's tax out; shipping is refunded only
    // with a full refund, so it is reported as charged less `shippingRefund`.
    if (shortfall.fullyRefunded) return null;
    const lines = order.items ?? [];
    const splits = splitOrderLines(
      lines.map((line) => ({
        id: line.id,
        name: line.name,
        quantity: line.quantity,
        // Split arithmetic still needs a comparable line total; use the same
        // unit basis × quantity the GA4 item will report.
        lineTotal: money(ga4LineUnitPrice(line, order) * line.quantity),
      })),
      shortfall,
    );
    const keptItems = lines.flatMap((line, index) => {
      const kept = splits[index]?.keptQuantity ?? line.quantity;
      if (kept <= 0) return [];
      return [{ ...lineToGa4Item(line, order, index), quantity: kept }];
    });
    if (keptItems.length === 0) return null;
    return buildPurchase({
      transactionId,
      currency,
      value: ga4ItemsValue(keptItems),
      tax: shortfallNetTax(shortfall, total, tax),
      shipping: Math.max(
        shippingTotal - getFloatVal(shortfall.shippingRefund),
        0,
      ),
      items: keptItems,
      ...(coupon ? { coupon } : {}),
    });
  }

  const items = (order.items ?? []).map((line, index) =>
    lineToGa4Item(line, order, index),
  );
  return buildPurchase({
    transactionId,
    currency,
    value: ga4ItemsValue(items),
    tax,
    shipping: shippingTotal,
    items,
    ...(coupon ? { coupon } : {}),
  });
}

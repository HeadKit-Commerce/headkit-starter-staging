/**
 * Stage 5a — Mongo `catalog_inventory_locations` for Click & Collect /
 * store-availability rows.
 *
 * Platform starter has no per-shop UI. This module is the consume contract for
 * Bike Society (and any store that wants the same surface):
 *
 *   1. Call `listProductInventoryLocations({ productId, variationId? })` from a
 *      server action / RSC. `productId` / `variationId` are the **provider**
 *      (Woo) ids from `products.get` — the same `Product.id` /
 *      `ProductVariation.id` the PDP already holds.
 *   2. Render one row per returned location. Prefer `name` when non-empty;
 *      otherwise map `shopId` with `labelForShopId` / `BIKE_SOCIETY_SHOP_LABELS`
 *      (BS: `"1"` → Adelaide City, `"2"` → Brighton).
 *   3. Empty list → hide the rows (or show the existing "unavailable" copy).
 *      Never invent zero-QOH shops. Never treat this as ATC / buyability —
 *      Woo `stockStatus` / `stockQuantity` still gate Add to Bag.
 *
 * BS fork cutover: replace `getStoreAvailabilityAction` /
 * `lib/lightspeed/*` with this helper; drop `LIGHTSPEED_*` from the
 * storefront env after a sample SKU parity check.
 *
 * Fail-open: transport / GraphQL / empty Mongo → `[]`, never throws.
 */

import type { ProductInventoryLocation } from "@headkit/sdk";
import { headkit } from "@/lib/sdk";

export type ProductInventoryLocationRow = {
  shopId: string;
  /** Human label when commerce/connection supplies one; else "". */
  name: string;
  qoh: number;
  /** RFC3339 UTC from the last ItemShop poll observation. */
  qohObservedAt: string;
};

export type ListProductInventoryLocationsArgs = {
  /** Provider (Woo) product id — `Product.id` from `products.get`. */
  productId: string;
  /** Provider variation id when the PDP is on a variation; omit for simple. */
  variationId?: string | null | undefined;
};

/**
 * Bike Society R-Series shop labels. Commerce currently leaves `name` empty
 * until connection InventoryShopNames lands; the fork mapped these constants
 * against live Lightspeed `shopID`. Keep them here so the BS switch does not
 * reintroduce Lightspeed credentials for labels alone.
 */
export const BIKE_SOCIETY_SHOP_LABELS: Readonly<Record<string, string>> = {
  "1": "Adelaide City",
  "2": "Brighton",
};

/** Resolve a display label: commerce `name` wins, then the supplied map. */
export function labelForShopId(
  shopId: string,
  name: string | null | undefined,
  labels: Readonly<Record<string, string>> = BIKE_SOCIETY_SHOP_LABELS,
): string {
  const fromCommerce = (name ?? "").trim();
  if (fromCommerce !== "") {
    return fromCommerce;
  }
  const mapped = labels[shopId.trim()];
  return mapped ?? "";
}

function toRow(loc: ProductInventoryLocation): ProductInventoryLocationRow {
  return {
    shopId: loc.shopId,
    name: loc.name ?? "",
    qoh: loc.qoh,
    qohObservedAt: loc.qohObservedAt,
  };
}

/**
 * Fail-open list of per-shop QOH for one product (optional variation).
 * Empty when the store has no Lightspeed link, the catalogue row is
 * unmatched, Mongo has no rows, or the gateway/SDK call fails.
 */
export async function listProductInventoryLocations(
  args: ListProductInventoryLocationsArgs,
): Promise<ProductInventoryLocationRow[]> {
  const productId = args.productId.trim();
  if (productId === "") {
    return [];
  }
  const variationRaw = args.variationId;
  const variationId =
    variationRaw === null || variationRaw === undefined
      ? undefined
      : variationRaw.trim() || undefined;

  try {
    const rows = await headkit.productInventoryLocations.list({
      productId,
      ...(variationId !== undefined ? { variationId } : {}),
    });
    return rows.map(toRow);
  } catch {
    return [];
  }
}

/**
 * Per-store logo + icon resolution — the precedence rule only.
 *
 * Deliberately dependency-free (no `next`, no `@/lib`, no SDK) so it is
 * unit-testable without a backend or the Next cache runtime. Its caller,
 * {@link import("./branding").getBrandingAssets}, carries `"use cache: remote"`
 * and cannot be imported into a unit test at all — which is precisely why this
 * ordering went untested, and could therefore be wrong in production without a
 * single test failing.
 *
 * ## Shell-fill poison path (favicon / logo → HeadKit default)
 *
 * HTML shells bake whatever `getBrandingAssets` returned at fill time into
 * `<link rel="icon">` / nav markup. When that fill stores a blank `iconUrl`
 * (or empty-string that used to win over commerce via `??`),
 * {@link import("./make-metadata").brandingIcons} falls through to
 * `/icon-default.svg` (HeadKit pink). Soft tag revalidation (`headkit:branding`
 * SWR) does **not** rewrite already-served prerendered shells — only a hard
 * force-new redeploy (or a later fill that returns a real URL) heals HTML.
 *
 * Durable guards here:
 * 1. Blank / whitespace dashboard URLs are treated as **miss**, not configured
 *    empty, so commerce (and last-good GCS) can still fill.
 * 2. When both transports miss, probe the conventional GCS upload object for
 *    this store id before callers bake the HeadKit default — fail-open to the
 *    last merchant file that still exists in storage.
 */

/** Per-store logo + icon URLs resolved for the storefront head + nav. */
export interface BrandingAssets {
  /** Nav/site logo URL, or null → render the default `<Logo/>`. */
  logoUrl: string | null;
  /** Favicon / OG-share icon URL, or null → keep the file-convention default. */
  iconUrl: string | null;
}

/** The two transports a store's assets can arrive on. */
export interface BrandingAssetSources {
  /** `store.branding.iconUrl` — what the dashboard's Store Icon control writes. */
  dashboardIcon: string | null;
  /** `store.branding.logoUrl` — what the dashboard's Store Logo control writes. */
  dashboardLogo: string | null;
  /** `commerce.branding.iconUrl` — WordPress `siteIcon`, falling back to the WP logo. */
  commerceIcon: string | null;
}

const GCS_HOST = "storage.googleapis.com";
const BRANDING_PREFIX = "/headkit-storage/branding/";
/** Mongo ObjectId hex — dashboard upload filenames are `{id}_branding_icon.{ext}`. */
const STORE_ID_RE = /^[a-f0-9]{24}$/i;
/**
 * Extensions dashboard-api preserves from the upload filename
 * (`store_branding.go`). SVG first — square icons are usually SVG.
 */
const ICON_EXTS = ["svg", "png", "webp", "jpg", "jpeg", "ico"] as const;

const PROBE_TIMEOUT_MS = 2_500;

/**
 * Treat null, undefined, and blank/whitespace strings as “not configured”.
 *
 * GraphQL / WP sometimes emit `""` for an unset icon. `??` does not replace
 * empty string, so a blank dashboard value would block the commerce fallback
 * and bake the HeadKit default. Callers must use this before merge.
 */
export function blankAssetUrl(url: string | null | undefined): string | null {
  if (url == null) return null;
  const trimmed = url.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Merge the two branding transports.
 *
 * `iconUrl` prefers the DASHBOARD value. The dashboard's Store Icon control
 * states "Upload your icon and we will convert for favicon, webclip and Apple
 * touch", and that upload writes `store.branding.iconUrl`. While the favicon
 * read the commerce value first — WordPress's `siteIcon`, which falls back to
 * the WordPress *logo* when unset — a store with no WP site icon would upload a
 * square icon, get a success toast, and still be served a wide wordmark as its
 * tab icon, with no way to correct it from the dashboard. Observed on the Dishee
 * migration rehearsal (plan 15.1-18, FINDING 3).
 *
 * Commerce remains the fallback, which preserves the original reason it came
 * first: on the local stack `DASHBOARD_API_URL` is unset, so the dashboard
 * branch resolves to `null` and the commerce value is used exactly as before.
 *
 * `logoUrl` prefers the dashboard logo — the only real logo field — and falls
 * back to the commerce icon so a store that set only an icon still renders a
 * branded mark rather than the HeadKit default.
 *
 * Blank strings on any source are misses (see {@link blankAssetUrl}).
 */
export function resolveBrandingAssets(
  sources: BrandingAssetSources,
): BrandingAssets {
  const dashboardIcon = blankAssetUrl(sources.dashboardIcon);
  const dashboardLogo = blankAssetUrl(sources.dashboardLogo);
  const commerceIcon = blankAssetUrl(sources.commerceIcon);
  return {
    iconUrl: dashboardIcon ?? commerceIcon,
    logoUrl: dashboardLogo ?? commerceIcon,
  };
}

/**
 * Conventional public GCS URLs for a store's uploaded branding icon.
 *
 * Dashboard uploads write `headkit-storage/branding/{storeId}_branding_icon{ext}`.
 * Returns [] when `storeId` is not a 24-char hex ObjectId.
 */
export function conventionalBrandingIconUrls(storeId: string): string[] {
  const id = storeId.trim();
  if (!STORE_ID_RE.test(id)) return [];
  return ICON_EXTS.map(
    (ext) => `https://${GCS_HOST}${BRANDING_PREFIX}${id}_branding_icon.${ext}`,
  );
}

/** True when a branding object URL answers as present (HEAD, then ranged GET). */
export async function brandingObjectExists(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const head = await fetchImpl(url, {
      method: "HEAD",
      signal: controller.signal,
      cache: "no-store",
    });
    if (head.ok) return true;
    if (head.status !== 403 && head.status !== 405) return false;

    const get = await fetchImpl(url, {
      method: "GET",
      headers: { Range: "bytes=0-0" },
      signal: controller.signal,
      cache: "no-store",
    });
    return get.ok || get.status === 206;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * When dashboard + commerce both miss `iconUrl`, fail-open to a prior GCS
 * upload for this store if the object still exists.
 *
 * Soft SWR is insufficient to heal HTML shells that already baked
 * `/icon-default.svg`; probing durable storage avoids baking HeadKit when the
 * merchant file is still there (Bike Society 2026-12-18: WP `siteIcon` empty,
 * Mongo/GCS icon present).
 */
export async function resolveIconUrlWithLastGood(
  assets: BrandingAssets,
  storeId: string | null | undefined,
  exists: (url: string) => Promise<boolean> = brandingObjectExists,
): Promise<BrandingAssets> {
  if (assets.iconUrl) return assets;
  if (storeId == null || storeId.trim() === "") return assets;

  for (const url of conventionalBrandingIconUrls(storeId)) {
    if (await exists(url)) {
      return { ...assets, iconUrl: url };
    }
  }
  return assets;
}

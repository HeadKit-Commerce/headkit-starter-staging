/**
 * What a failed dashboard branding read is allowed to persist.
 *
 * A return value inside `"use cache"` is a successful fill. Next stores it,
 * and a later revalidation that returns the empty default replaces a good
 * logo with the HeadKit Demo wordmark. A throw is not saved, so the previous
 * logo entry stays.
 *
 * A throw during `next build` is different: Next records it in the prerender
 * error map and fails the build even when the caller catches it. The build
 * path still returns the empty default. That copy is cached for the
 * deployment; a runtime revalidation that then throws does not overwrite it.
 *
 * ## Soft SWR is not enough for HTML shells
 *
 * Tag revalidation on `headkit:branding` (soft SWR) refreshes the cache entry
 * for *later* requests. It does **not** rewrite already-served prerendered
 * HTML that baked a blank `logoUrl` / `iconUrl` into `<link rel="icon">` or
 * the nav. Observed 2026-12-14 (logo → Demo wordmark) and 2026-12-18 (favicon
 * → `/icon-default.svg` HeadKit pink): healing those shells required a hard
 * force-new redeploy after Mongo already held the correct GCS URLs.
 * Icon hrefs are now same-origin routes, so a blank HTML fill no longer
 * pins HeadKit; the routes themselves still need a real branding read.
 *
 * Prefer fail-open to last-good: throw on a failed dashboard read at runtime
 * ({@link brandingCacheOnDashboardMiss}), treat blank asset strings as miss
 * (see `blankAssetUrl`), and probe conventional GCS icon objects before
 * serving HeadKit defaults (`resolveIconUrlWithLastGood`).
 */

export class BrandingUnavailableError extends Error {
  constructor() {
    super("dashboard branding unavailable");
    this.name = "BrandingUnavailableError";
  }
}

/** What to persist when dashboard branding cannot be read (env IS set). */
export function brandingCacheOnDashboardMiss(
  phase: string | undefined,
): "default" | "throw" {
  if (phase === "phase-production-build") return "default";
  return "throw";
}

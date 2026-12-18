import { ImageResponse } from "next/og";
import { Logo } from "@/components/icon/logo";
import type { NextRequest } from "next/server";
import { getBrandingAssets } from "@/lib/branding";

/**
 * GET /api/icon?size=192|512
 *
 * Dynamic PWA / share icon. Resolves the merchant mark through
 * {@link getBrandingAssets} — dashboard Mongo `iconUrl` first, commerce WP
 * `siteIcon` fallback, then last-good GCS `{storeId}_branding_icon.*` probe —
 * and only then falls back to the HeadKit `<Logo/>`.
 *
 * ## Why not commerce-only
 *
 * An earlier revision read `GetBrandingDocument` alone. Stores that keep the
 * favicon in dashboard/GCS (Bike Society: empty WP `branding.siteIcon`) always
 * rendered HeadKit pink here while HTML `<link rel="icon">` (also from
 * `getBrandingAssets`) showed the correct GCS SVG. Org JSON-LD and PWA
 * consumers that hit this route therefore poisoned independently of the tab
 * icon after a hard redeploy healed shells.
 *
 * ## Shell-fill poison path (do not reintroduce)
 *
 * Blank `iconUrl` at a `"use cache"` fill → `/icon-default.svg` in HTML.
 * Soft `headkit:branding` SWR does not rewrite those shells; prefer fail-open
 * to last-good (throw on dashboard miss; blank-as-miss; GCS probe) and hard
 * redeploy when HTML already baked HeadKit. See `lib/branding-assets.ts` and
 * `lib/branding-cache-policy.ts`.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const sizeParam = searchParams.get("size");
  const size = sizeParam === "512" ? 512 : 192;

  let iconUrl: string | null = null;
  try {
    const assets = await getBrandingAssets();
    iconUrl = assets.iconUrl;
  } catch {
    // BrandingUnavailableError / transport blip — fall through to Logo for
    // this dynamic response only. Do not catch inside getBrandingAssets; that
    // would cache an empty fill over last-good.
  }

  if (iconUrl) {
    return new ImageResponse(
      // eslint-disable-next-line @next/next/no-img-element
      <img src={iconUrl} width={size} height={size} alt="icon" />,
      { width: size, height: size },
    );
  }

  return new ImageResponse(<Logo width={size} height={size} />, {
    width: size,
    height: size,
  });
}

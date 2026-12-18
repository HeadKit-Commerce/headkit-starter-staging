import { describe, expect, it, vi } from "vitest";

import {
  blankAssetUrl,
  conventionalBrandingIconUrls,
  resolveBrandingAssets,
  resolveIconUrlWithLastGood,
} from "./branding-assets";

/**
 * The favicon precedence rule (plan 15.1-18, FINDING 3).
 *
 * The dashboard's Store Icon control promises the uploaded file becomes the
 * favicon. Before this rule was corrected, `iconUrl` preferred the COMMERCE
 * value — WordPress's `siteIcon`, which falls back to the WordPress *logo* when
 * unset — so an operator could upload a square icon, see a success toast, and
 * still be served a wide wordmark as the tab icon.
 *
 * The first case below is the regression guard: it fails on the old ordering.
 *
 * Blank-as-miss + GCS last-good guard Bike Society 2026-12-18: empty WP
 * `siteIcon` / blank dashboard string must not bake HeadKit when GCS still
 * holds `{storeId}_branding_icon.svg`.
 */
describe("blankAssetUrl", () => {
  it("treats null, undefined, and whitespace as miss", () => {
    expect(blankAssetUrl(null)).toBeNull();
    expect(blankAssetUrl(undefined)).toBeNull();
    expect(blankAssetUrl("")).toBeNull();
    expect(blankAssetUrl("   ")).toBeNull();
  });

  it("keeps a real URL (trimmed)", () => {
    expect(blankAssetUrl(" https://cdn.example/icon.svg ")).toBe(
      "https://cdn.example/icon.svg",
    );
  });
});

describe("resolveBrandingAssets", () => {
  it("prefers the dashboard icon over the commerce icon (the regression)", () => {
    expect(
      resolveBrandingAssets({
        dashboardIcon: "https://cdn.example/uploaded-icon.svg",
        dashboardLogo: null,
        commerceIcon: "https://wp.example/wp-content/uploads/wordmark.svg",
      }).iconUrl,
    ).toBe("https://cdn.example/uploaded-icon.svg");
  });

  it("falls back to the commerce icon when the dashboard has none — the local-stack path, where DASHBOARD_API_URL is unset", () => {
    expect(
      resolveBrandingAssets({
        dashboardIcon: null,
        dashboardLogo: null,
        commerceIcon: "https://wp.example/site-icon.png",
      }).iconUrl,
    ).toBe("https://wp.example/site-icon.png");
  });

  it("treats a blank dashboard icon as miss so commerce can still fill (empty-string poison)", () => {
    expect(
      resolveBrandingAssets({
        dashboardIcon: "",
        dashboardLogo: null,
        commerceIcon: "https://wp.example/site-icon.png",
      }).iconUrl,
    ).toBe("https://wp.example/site-icon.png");
  });

  it("treats a blank commerce icon as miss rather than a configured empty URL", () => {
    expect(
      resolveBrandingAssets({
        dashboardIcon: null,
        dashboardLogo: null,
        commerceIcon: "  ",
      }).iconUrl,
    ).toBeNull();
  });

  it("prefers the dashboard logo for the nav, and falls back to the commerce icon so an icon-only store still gets a mark", () => {
    expect(
      resolveBrandingAssets({
        dashboardIcon: null,
        dashboardLogo: "https://cdn.example/logo.svg",
        commerceIcon: "https://wp.example/site-icon.png",
      }).logoUrl,
    ).toBe("https://cdn.example/logo.svg");

    expect(
      resolveBrandingAssets({
        dashboardIcon: null,
        dashboardLogo: null,
        commerceIcon: "https://wp.example/site-icon.png",
      }).logoUrl,
    ).toBe("https://wp.example/site-icon.png");
  });

  it("returns null for both when nothing is configured, so the built-in defaults apply", () => {
    expect(
      resolveBrandingAssets({
        dashboardIcon: null,
        dashboardLogo: null,
        commerceIcon: null,
      }),
    ).toEqual({ iconUrl: null, logoUrl: null });
  });
});

describe("conventionalBrandingIconUrls", () => {
  it("builds GCS candidates for a Mongo ObjectId store id", () => {
    const urls = conventionalBrandingIconUrls("6ac905698546e1dab0c496d9");
    expect(urls[0]).toBe(
      "https://storage.googleapis.com/headkit-storage/branding/6ac905698546e1dab0c496d9_branding_icon.svg",
    );
    expect(urls).toContain(
      "https://storage.googleapis.com/headkit-storage/branding/6ac905698546e1dab0c496d9_branding_icon.png",
    );
  });

  it("returns nothing for a non-ObjectId id (local demo / missing)", () => {
    expect(conventionalBrandingIconUrls("s1")).toEqual([]);
    expect(conventionalBrandingIconUrls("")).toEqual([]);
  });
});

describe("resolveIconUrlWithLastGood", () => {
  it("keeps an already-resolved icon without probing", async () => {
    const exists = vi.fn(async () => true);
    const assets = await resolveIconUrlWithLastGood(
      {
        iconUrl: "https://cdn.example/icon.svg",
        logoUrl: null,
      },
      "6ac905698546e1dab0c496d9",
      exists,
    );
    expect(assets.iconUrl).toBe("https://cdn.example/icon.svg");
    expect(exists).not.toHaveBeenCalled();
  });

  it("fail-opens to the first existing GCS branding_icon when transports miss", async () => {
    const exists = vi.fn(async (url: string) => url.endsWith(".svg"));
    const assets = await resolveIconUrlWithLastGood(
      { iconUrl: null, logoUrl: null },
      "6ac905698546e1dab0c496d9",
      exists,
    );
    expect(assets.iconUrl).toBe(
      "https://storage.googleapis.com/headkit-storage/branding/6ac905698546e1dab0c496d9_branding_icon.svg",
    );
    expect(exists).toHaveBeenCalled();
  });

  it("leaves icon null when no GCS object exists — HeadKit default is then correct", async () => {
    const exists = vi.fn(async () => false);
    const assets = await resolveIconUrlWithLastGood(
      { iconUrl: null, logoUrl: null },
      "6ac905698546e1dab0c496d9",
      exists,
    );
    expect(assets.iconUrl).toBeNull();
  });

  it("skips the probe when store id is missing", async () => {
    const exists = vi.fn(async () => true);
    const assets = await resolveIconUrlWithLastGood(
      { iconUrl: null, logoUrl: null },
      null,
      exists,
    );
    expect(assets.iconUrl).toBeNull();
    expect(exists).not.toHaveBeenCalled();
  });
});

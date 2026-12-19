import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { getBranding } from "@/lib/branding";
import { resolveStoreName } from "@/lib/make-metadata";

/**
 * Per-store web app manifest.
 *
 * The previous static `app/manifest.json` named HeadKit and pointed at
 * HeadKit PNGs on every storefront. Name and icons now come from this
 * store; the PNG URLs are the same-origin routes that rasterize the
 * store branding icon.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  await connection();
  let name = "Store";
  try {
    const branding = await getBranding();
    name = resolveStoreName(branding.storeSettings.name);
  } catch {
    name = "Store";
  }

  return {
    name,
    short_name: name,
    icons: [
      {
        src: "/web-app-manifest-192x192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/web-app-manifest-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
    theme_color: "#ffffff",
    background_color: "#ffffff",
    display: "standalone",
  };
}

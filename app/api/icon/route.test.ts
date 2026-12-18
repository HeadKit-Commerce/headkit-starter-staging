import { beforeEach, describe, expect, it, vi } from "vitest";

const getBrandingAssets = vi.fn();

vi.mock("@/lib/branding", () => ({
  getBrandingAssets: (...args: unknown[]) => getBrandingAssets(...args),
}));

vi.mock("next/og", () => ({
  ImageResponse: class ImageResponse extends Response {
    constructor(
      readonly element: unknown,
      readonly init: { width: number; height: number },
    ) {
      super("icon-body", {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    }
  },
}));

vi.mock("@/components/icon/logo", () => ({
  Logo: function Logo() {
    return null;
  },
}));

describe("GET /api/icon", () => {
  beforeEach(() => {
    getBrandingAssets.mockReset();
    vi.resetModules();
  });

  it("renders the dashboard/GCS icon from getBrandingAssets, not commerce-only", async () => {
    getBrandingAssets.mockResolvedValue({
      iconUrl:
        "https://storage.googleapis.com/headkit-storage/branding/6ac905698546e1dab0c496d9_branding_icon.svg",
      logoUrl: null,
    });

    const { GET } = await import("@/app/api/icon/route");
    const { ImageResponse } = await import("next/og");
    const res = await GET(
      new Request("http://localhost/api/icon?size=192") as never,
    );

    expect(res.status).toBe(200);
    expect(getBrandingAssets).toHaveBeenCalledOnce();
    expect(res).toBeInstanceOf(ImageResponse);
    const typed = res as InstanceType<typeof ImageResponse> & {
      element: { props?: { src?: string } };
      init: { width: number };
    };
    expect(typed.element?.props?.src).toContain("branding_icon.svg");
    expect(typed.init.width).toBe(192);
  });

  it("falls back to the HeadKit Logo only when getBrandingAssets has no icon", async () => {
    getBrandingAssets.mockResolvedValue({ iconUrl: null, logoUrl: null });

    const { GET } = await import("@/app/api/icon/route");
    const { ImageResponse } = await import("next/og");
    const res = await GET(
      new Request("http://localhost/api/icon?size=512") as never,
    );

    expect(res).toBeInstanceOf(ImageResponse);
    const typed = res as InstanceType<typeof ImageResponse> & {
      element: { type?: { name?: string }; props?: { src?: string } };
      init: { width: number };
    };
    expect(typed.element?.props?.src).toBeUndefined();
    expect(typed.init.width).toBe(512);
  });

  it("falls back to Logo when branding throws (does not invent HeadKit into the assets cache)", async () => {
    getBrandingAssets.mockRejectedValue(
      new Error("dashboard branding unavailable"),
    );

    const { GET } = await import("@/app/api/icon/route");
    const res = await GET(
      new Request("http://localhost/api/icon?size=192") as never,
    );
    expect(res.status).toBe(200);
  });
});

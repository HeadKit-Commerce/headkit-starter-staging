import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pngToIco, storeIconResponse } from "./store-icon";

const getBrandingAssets = vi.fn();

vi.mock("@/lib/branding", () => ({
  getBrandingAssets: (...args: unknown[]) => getBrandingAssets(...args),
}));

const STORE_SVG = `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><title>Bike Society - Round</title><circle cx="16" cy="16" r="16" fill="#111"/></svg>`;

function pngSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

describe("pngToIco", () => {
  it("wraps a PNG in an ICO container", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ico = pngToIco(png, 32);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(1);
    expect(ico.subarray(22, 26)).toEqual(png.subarray(0, 4));
  });
});

describe("storeIconResponse", () => {
  beforeEach(() => {
    getBrandingAssets.mockReset();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rasterizes the store branding icon for /favicon.ico", async () => {
    getBrandingAssets.mockResolvedValue({
      iconUrl:
        "https://storage.googleapis.com/headkit-storage/branding/store_branding_icon.svg",
      logoUrl: null,
    });
    vi.mocked(fetch).mockResolvedValue(
      new Response(STORE_SVG, {
        status: 200,
        headers: { "Content-Type": "image/svg+xml" },
      }),
    );

    const res = await storeIconResponse("favicon");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/x-icon");
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.readUInt16LE(2)).toBe(1);
    expect(pngSignature(body.subarray(22))).toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rasterizes the store branding icon for apple-touch and manifest PNGs", async () => {
    getBrandingAssets.mockResolvedValue({
      iconUrl: "https://cdn.example/store-icon.svg",
      logoUrl: null,
    });
    vi.mocked(fetch).mockImplementation(
      async () =>
        new Response(STORE_SVG, {
          status: 200,
          headers: { "Content-Type": "image/svg+xml" },
        }),
    );

    for (const format of ["apple", "png192", "png512"] as const) {
      const res = await storeIconResponse(format);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/png");
      expect(pngSignature(new Uint8Array(await res.arrayBuffer()))).toBe(true);
    }
  });

  it("serves the store SVG at /icon-default.svg when the store has an icon", async () => {
    getBrandingAssets.mockResolvedValue({
      iconUrl: "https://cdn.example/store-icon.svg",
      logoUrl: null,
    });
    vi.mocked(fetch).mockResolvedValue(
      new Response(STORE_SVG, {
        status: 200,
        headers: { "Content-Type": "image/svg+xml" },
      }),
    );

    const res = await storeIconResponse("svg");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await res.text()).toContain("Bike Society - Round");
  });

  it("serves HeadKit artwork only when the store has no icon", async () => {
    getBrandingAssets.mockResolvedValue({ iconUrl: null, logoUrl: null });

    const apple = await storeIconResponse("apple");
    expect(apple.status).toBe(200);
    expect(apple.headers.get("Content-Type")).toBe("image/png");
    expect(pngSignature(new Uint8Array(await apple.arrayBuffer()))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();

    const svg = await storeIconResponse("svg");
    expect(svg.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await svg.text()).toContain("svg");
  });

  it("does not substitute HeadKit when a configured store icon cannot be fetched", async () => {
    getBrandingAssets.mockResolvedValue({
      iconUrl: "https://cdn.example/missing.svg",
      logoUrl: null,
    });
    vi.mocked(fetch).mockResolvedValue(new Response("nope", { status: 404 }));

    const res = await storeIconResponse("png192");
    expect(res.status).toBe(502);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("falls back to HeadKit with no-store when branding cannot be read", async () => {
    getBrandingAssets.mockRejectedValue(new Error("dashboard unavailable"));

    const res = await storeIconResponse("png512");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(pngSignature(new Uint8Array(await res.arrayBuffer()))).toBe(true);
  });
});

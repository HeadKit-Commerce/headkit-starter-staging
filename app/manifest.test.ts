import { beforeEach, describe, expect, it, vi } from "vitest";

const getBranding = vi.fn();

vi.mock("next/server", () => ({
  connection: async (): Promise<void> => {},
}));

vi.mock("@/lib/branding", () => ({
  getBranding: (...args: unknown[]) => getBranding(...args),
}));

describe("manifest", () => {
  beforeEach(() => {
    getBranding.mockReset();
    vi.resetModules();
  });

  it("names the store and points at same-origin manifest icons", async () => {
    getBranding.mockResolvedValue({
      storeSettings: { name: "Bike Society" },
    });
    const { default: manifest } = await import("@/app/manifest");
    const body = await manifest();
    expect(body.name).toBe("Bike Society");
    expect(body.short_name).toBe("Bike Society");
    expect(body.icons?.map((icon) => icon.src)).toEqual([
      "/web-app-manifest-192x192.png",
      "/web-app-manifest-512x512.png",
    ]);
    expect(JSON.stringify(body)).not.toContain("HeadKit");
  });

  it("falls back to Store when branding cannot be read", async () => {
    getBranding.mockRejectedValue(new Error("unavailable"));
    const { default: manifest } = await import("@/app/manifest");
    const body = await manifest();
    expect(body.name).toBe("Store");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const storeIconResponse = vi.fn();

vi.mock("next/server", () => ({
  connection: async (): Promise<void> => {},
}));

vi.mock("@/lib/store-icon", () => ({
  storeIconResponse: (...args: unknown[]) => storeIconResponse(...args),
}));

describe("GET /api/icon", () => {
  beforeEach(() => {
    storeIconResponse.mockReset();
    storeIconResponse.mockResolvedValue(
      new Response("png", {
        status: 200,
        headers: { "Content-Type": "image/png" },
      }),
    );
    vi.resetModules();
  });

  it("asks the shared resolver for a 192 PNG by default", async () => {
    const { GET } = await import("@/app/api/icon/route");
    const res = await GET(new Request("http://localhost/api/icon") as never);
    expect(res.status).toBe(200);
    expect(storeIconResponse).toHaveBeenCalledWith("png192");
  });

  it("asks the shared resolver for a 512 PNG when size=512", async () => {
    const { GET } = await import("@/app/api/icon/route");
    await GET(new Request("http://localhost/api/icon?size=512") as never);
    expect(storeIconResponse).toHaveBeenCalledWith("png512");
  });
});

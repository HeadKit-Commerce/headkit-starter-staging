import { beforeEach, describe, expect, it, vi } from "vitest";

const listMock = vi.fn();

vi.mock("@/lib/sdk", () => ({
  headkit: {
    productInventoryLocations: {
      list: (...args: unknown[]) => listMock(...args),
    },
  },
}));

import {
  BIKE_SOCIETY_SHOP_LABELS,
  labelForShopId,
  listProductInventoryLocations,
} from "./product-inventory-locations";

describe("labelForShopId", () => {
  it("prefers a non-empty commerce name over the local map", () => {
    expect(labelForShopId("1", "Custom Store")).toBe("Custom Store");
  });

  it("falls back to Bike Society shop labels when name is empty", () => {
    expect(labelForShopId("1", null)).toBe("Adelaide City");
    expect(labelForShopId("2", "")).toBe("Brighton");
    expect(BIKE_SOCIETY_SHOP_LABELS["1"]).toBe("Adelaide City");
  });

  it("returns empty when neither commerce nor the map knows the shop", () => {
    expect(labelForShopId("99", undefined)).toBe("");
  });
});

describe("listProductInventoryLocations", () => {
  beforeEach(() => {
    listMock.mockReset();
  });

  it("returns [] for a blank product id without calling the SDK", async () => {
    await expect(
      listProductInventoryLocations({ productId: "  " }),
    ).resolves.toEqual([]);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("maps SDK rows and passes provider ids through", async () => {
    listMock.mockResolvedValue([
      {
        shopId: "1",
        name: null,
        qoh: 3,
        qohObservedAt: "2026-11-27T00:00:00Z",
      },
      {
        shopId: "2",
        name: "Brighton",
        qoh: 0,
        qohObservedAt: "2026-11-27T00:00:00Z",
      },
    ]);

    const rows = await listProductInventoryLocations({
      productId: "123",
      variationId: "456",
    });

    expect(listMock).toHaveBeenCalledWith({
      productId: "123",
      variationId: "456",
    });
    expect(rows).toEqual([
      {
        shopId: "1",
        name: "",
        qoh: 3,
        qohObservedAt: "2026-11-27T00:00:00Z",
      },
      {
        shopId: "2",
        name: "Brighton",
        qoh: 0,
        qohObservedAt: "2026-11-27T00:00:00Z",
      },
    ]);
    expect(labelForShopId(rows[0]!.shopId, rows[0]!.name)).toBe(
      "Adelaide City",
    );
    expect(labelForShopId(rows[1]!.shopId, rows[1]!.name)).toBe("Brighton");
  });

  it("omits variationId when null/undefined/blank", async () => {
    listMock.mockResolvedValue([]);
    await listProductInventoryLocations({
      productId: "123",
      variationId: null,
    });
    expect(listMock).toHaveBeenCalledWith({ productId: "123" });

    listMock.mockClear();
    await listProductInventoryLocations({
      productId: "123",
      variationId: "  ",
    });
    expect(listMock).toHaveBeenCalledWith({ productId: "123" });
  });

  it("fail-opens to [] when the SDK throws", async () => {
    listMock.mockRejectedValue(new Error("gateway down"));
    await expect(
      listProductInventoryLocations({ productId: "123" }),
    ).resolves.toEqual([]);
  });
});

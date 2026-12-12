import { afterEach, describe, expect, it, vi } from "vitest";
import { logPurchaseBranch } from "@/lib/purchase-tracking";

vi.mock("@/lib/logger", () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
  },
}));

import { logger } from "@/lib/logger";

describe("logPurchaseBranch", () => {
  afterEach(() => {
    vi.mocked(logger.info).mockClear();
  });

  it("logs purchase_emitted with safe fields only", () => {
    logPurchaseBranch({
      branch: "purchase_emitted",
      orderId: "4281",
      sessionId: "cs_test_x",
      purchaseEmitted: true,
      reason: "confirmation_render",
    });
    expect(logger.info).toHaveBeenCalledWith("checkout.purchase_branch", {
      branch: "purchase_emitted",
      purchase_emitted: true,
      order_id: "4281",
      session_id: "cs_test_x",
      reason: "confirmation_render",
    });
  });

  it("logs draft_unreadable_pending without inventing fields", () => {
    logPurchaseBranch({
      branch: "draft_unreadable_pending",
      orderId: "99",
      purchaseEmitted: false,
      reason: "draft_unreadable_no_session",
    });
    expect(logger.info).toHaveBeenCalledWith("checkout.purchase_branch", {
      branch: "draft_unreadable_pending",
      purchase_emitted: false,
      order_id: "99",
      reason: "draft_unreadable_no_session",
    });
  });
});

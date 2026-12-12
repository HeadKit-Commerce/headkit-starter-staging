import { afterEach, describe, expect, it, vi } from "vitest";

// env parses process.env at import — mock before loading the route so vitest
// does not need the full storefront server schema.
vi.mock("@/lib/env", () => ({
  env: {
    HEADKIT_COMMERCE_URL: undefined,
    NEXT_PUBLIC_HEADKIT_PUBLIC_KEY: "pk_test",
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
  },
}));

import { logger } from "@/lib/logger";
import { POST } from "./route";

function request(body: string, contentType = "application/json"): Request {
  return new Request("http://localhost/api/tracking/browser-seen", {
    method: "POST",
    headers: {
      "content-type": contentType,
      "content-length": String(body.length),
    },
    body,
  });
}

describe("POST /api/tracking/browser-seen", () => {
  afterEach(() => {
    vi.mocked(logger.info).mockClear();
  });

  it("accepts a valid payload and logs tracking.browser_seen", async () => {
    const res = await POST(
      request(
        JSON.stringify({
          transactionId: "10421",
          orderId: "4281",
          gtmLoaded: true,
          tagsSettled: true,
          timedOut: false,
        }),
      ),
    );
    expect(res.status).toBe(204);
    expect(logger.info).toHaveBeenCalledWith("tracking.browser_seen", {
      transaction_id: "10421",
      order_id: "4281",
      gtm_loaded: true,
      tags_settled: true,
      commerce_forwarded: false,
    });
  });

  it("accepts text/plain bodies from sendBeacon", async () => {
    const res = await POST(
      request(
        JSON.stringify({
          transactionId: "tx1",
          gtmLoaded: false,
          tagsSettled: true,
          timedOut: true,
        }),
        "text/plain",
      ),
    );
    expect(res.status).toBe(204);
    expect(logger.info).toHaveBeenCalledWith(
      "tracking.browser_seen",
      expect.objectContaining({
        transaction_id: "tx1",
        gtm_loaded: false,
        tags_settled: true,
        timed_out: true,
        commerce_forwarded: false,
      }),
    );
  });

  it("rejects a missing transactionId", async () => {
    const res = await POST(
      request(JSON.stringify({ gtmLoaded: true, tagsSettled: true })),
    );
    expect(res.status).toBe(400);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("rejects oversized bodies", async () => {
    const huge = "x".repeat(5_000);
    const res = await POST(request(huge));
    expect(res.status).toBe(413);
  });
});

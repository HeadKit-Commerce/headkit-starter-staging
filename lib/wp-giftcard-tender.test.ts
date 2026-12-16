import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Regression guard for Lightspeed gift-card tender stamping.
 *
 * Commerce AfterPaid splits SalePayments from `_headkit_giftcard_tender_amount`.
 * Theme `headkit_giftcard_tender_amount_major()` used to read Modern Retail
 * `giftcard` items and WooCommerce Gift Cards helpers/meta, but never
 * `$order->get_items('gift_card')`. Bike Society order 286038 paid $232.85
 * entirely with WC Gift Cards item type `gift_card`; the live function
 * returned 0, the stamp stayed empty, and Lightspeed Sale 152212 failed
 * OutOfBalance with balance 232.85.
 *
 * The theme ships no PHP test runner. This suite executes
 * `integrations/wordpress/theme/tests/giftcard-tender-harness.php`, which
 * loads the real tender file. `php` is preinstalled on `ubuntu-latest`; the
 * suite SKIPS locally without it and FAILS in CI so a missing runtime cannot
 * silently drop the guard.
 */

const HARNESS = resolve(
  __dirname,
  "../../../integrations/wordpress/theme/tests/giftcard-tender-harness.php",
);

interface HarnessResult {
  case: string;
  amount: number;
  stamped: string | null;
  saved: boolean;
  giftCardItems: number;
  mrItems: number;
}

function hasPhp(): boolean {
  try {
    execFileSync("php", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const PHP_AVAILABLE = hasPhp();
const IS_CI = Boolean(process.env.CI);

const SUITE = "WordPress gift-card tender amount";
const SKIPPING = !PHP_AVAILABLE && !IS_CI;
const SUITE_TITLE = SKIPPING
  ? `${SUITE} [skipped: requires \`php\` on PATH]`
  : SUITE;

function runHarness(config: { case: string; stamp?: boolean }): HarnessResult {
  const stdout = execFileSync("php", [HARNESS, JSON.stringify(config)], {
    encoding: "utf8",
  });
  return JSON.parse(stdout) as HarnessResult;
}

describe.skipIf(SKIPPING)(SUITE_TITLE, () => {
  beforeAll(() => {
    if (!PHP_AVAILABLE) {
      throw new Error(
        "`php` is not on PATH. CI is expected to provide it — `ubuntu-latest` " +
          "ships PHP preinstalled — so this suite fails rather than skipping. " +
          "Install php on the runner, or run locally where it skips instead.",
      );
    }
  });

  it("reads a full WooCommerce Gift Cards tender from gift_card items (order 286038)", () => {
    const result = runHarness({ case: "full_wc_gc" });
    expect(result.giftCardItems).toBe(1);
    expect(result.amount).toBe(232.85);
  });

  it("reads a partial WooCommerce Gift Cards amount from gift_card item meta", () => {
    const result = runHarness({ case: "partial_wc_gc" });
    expect(result.amount).toBe(50);
  });

  it("still reads Modern Retail giftcard items via get_discount", () => {
    const result = runHarness({ case: "mr_giftcard" });
    expect(result.mrItems).toBe(1);
    expect(result.amount).toBe(50);
  });

  it("falls back to _wc_gc_giftcards meta when no gift_card items exist", () => {
    const result = runHarness({ case: "wc_gc_meta" });
    expect(result.amount).toBe(12.5);
  });

  it("returns 0 when the order has no gift-card tender", () => {
    const result = runHarness({ case: "no_tender" });
    expect(result.amount).toBe(0);
  });

  it("does not double-count the same card as an item and as _wc_gc_giftcards meta", () => {
    const result = runHarness({ case: "no_double_count" });
    expect(result.amount).toBe(232.85);
  });

  it("sums multiple gift_card items", () => {
    const result = runHarness({ case: "two_wc_cards" });
    expect(result.amount).toBe(15.25);
  });

  it("stamps _headkit_giftcard_tender_amount for a full gift_card tender", () => {
    const result = runHarness({ case: "full_wc_gc", stamp: true });
    expect(result.stamped).toBe("232.85");
    expect(result.saved).toBe(true);
  });
});

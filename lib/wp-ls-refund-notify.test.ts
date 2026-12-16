import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Regression guard for Woo-admin refund → Lightspeed ingress.
 *
 * Theme 0.4.103 removed Completed/Shipped Sale notify on purpose: paid Sale
 * sync is commerce-driven. Woo-admin refunds still never call commerce
 * SetOrderStatus, and production status-poll has had zero hits since
 * 2026-12-09, so a refunded order must POST the existing
 * `/connections/lightspeed/sale-sync` handler. Commerce then runs
 * HandleOrderRefund. LIGHTSPEED_REFUND_WRITE stays the write gate.
 *
 * The theme ships no PHP test runner. This suite executes
 * `integrations/wordpress/theme/tests/ls-refund-notify-harness.php`, which
 * loads the REAL notify file. `php` is preinstalled on `ubuntu-latest`; the
 * suite SKIPS locally without it and FAILS in CI so a missing runtime cannot
 * silently drop the guard.
 */

const HARNESS = resolve(
  __dirname,
  "../../../integrations/wordpress/theme/tests/ls-refund-notify-harness.php",
);

interface HarnessResult {
  ok: boolean;
  posts: number;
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

const SUITE = "WordPress theme: Woo refunded notify to commerce sale-sync";
const SKIPPING = !PHP_AVAILABLE && !IS_CI;
const SUITE_TITLE = SKIPPING
  ? `${SUITE} [skipped: requires \`php\` on PATH]`
  : SUITE;

function runHarness(): HarnessResult {
  const stdout = execFileSync("php", [HARNESS], { encoding: "utf8" });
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

  it("POSTs sale-sync when a Woo order becomes refunded", () => {
    const result = runHarness();
    expect(result.ok).toBe(true);
    expect(result.posts).toBe(1);
  });
});

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Regression guard for the live Bike Society 0.4.109 AVIF / HEIC upload block.
 *
 * AVIF masters are passthrough on Vercel Image Optimization, so an unblocked
 * upload breaks storefront LCP resizing. This suite executes
 * `integrations/wordpress/theme/tests/upload-mime-policy-harness.php`, which
 * loads the REAL policy file. `php` is preinstalled on `ubuntu-latest`; the
 * suite SKIPS locally without it and FAILS in CI.
 */

const HARNESS = resolve(
  __dirname,
  "../../../integrations/wordpress/theme/tests/upload-mime-policy-harness.php",
);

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

const SUITE = "WordPress theme: AVIF / HEIC upload mime policy";
const SKIPPING = !PHP_AVAILABLE && !IS_CI;
const SUITE_TITLE = SKIPPING
  ? `${SUITE} [skipped: requires \`php\` on PATH]`
  : SUITE;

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

  it("rejects AVIF and still allows WebP", () => {
    const stdout = execFileSync("php", [HARNESS], { encoding: "utf8" });
    expect(stdout).toContain("OK upload-mime-policy-harness");
  });
});

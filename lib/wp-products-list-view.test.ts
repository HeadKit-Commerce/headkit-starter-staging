import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * Regression guard for `headkit/v2/products` list, by-slug, and SKU lookup.
 *
 * Default list and by-slug stay publish-only so the storefront never sees a
 * draft. `status=matchable` is Bearer-gated and returns unpublished rows
 * Modern Retail create-skip already treated as present: draft, pending,
 * private, and trash. Matching a draft must not publish it.
 *
 * The theme ships no PHP test runner, so this guard runs the REAL endpoint
 * out of the vitest suite that already gates every PR. `php` is preinstalled
 * on `ubuntu-latest`. A missing runtime SKIPS locally and FAILS in CI.
 */

const HARNESS = resolve(
  __dirname,
  "../../../integrations/wordpress/theme/tests/products-list-view-harness.php",
);

interface HarnessResult {
  defaultStatus: string | null;
  defaultQueryStatus: string | string[] | null;
  summaryTotal: number;
  unauthIsError: boolean;
  unauthStatus: number | null;
  badTokenIsError: boolean;
  badTokenStatus: number | null;
  matchableStatus: string | null;
  matchableTotal: number | null;
  matchableSlugs: string[];
  defaultDraftIsError: boolean;
  matchDraftStatus: string | null;
  matchTrashStatus: string | null;
  skuUnauthIsError: boolean;
  skuDraftFound: boolean;
  skuDraftStatus: string | null;
  skuTrashFound: boolean;
  skuTrashStatus: string | null;
  skuMissingFound: boolean;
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
const SUITE = "WordPress products endpoint: matchable unpublished SKUs";
const SKIPPING = !PHP_AVAILABLE && !IS_CI;
const SUITE_TITLE = SKIPPING
  ? `${SUITE} [skipped: requires \`php\` on PATH]`
  : SUITE;

function run(): HarnessResult {
  const stdout = execFileSync("php", [HARNESS], { encoding: "utf8" });
  return JSON.parse(stdout) as HarnessResult;
}

describe.skipIf(SKIPPING)(SUITE_TITLE, () => {
  let result: HarnessResult;

  beforeAll(() => {
    if (!PHP_AVAILABLE) {
      throw new Error(
        "`php` is not on PATH. CI is expected to provide it — `ubuntu-latest` " +
          "ships PHP preinstalled — so this suite fails rather than skipping. " +
          "Install php on the runner, or run locally where it skips instead.",
      );
    }
    result = run();
  });

  it("keeps the default list publish-only", () => {
    expect(result.defaultStatus).toBe("publish");
    expect(result.summaryTotal).toBe(7);
    expect(result.defaultDraftIsError).toBe(true);
  });

  it("refuses matchable reads without the store token", () => {
    expect(result.unauthIsError).toBe(true);
    expect(result.unauthStatus).toBe(401);
    expect(result.badTokenIsError).toBe(true);
    expect(result.badTokenStatus).toBe(403);
    expect(result.skuUnauthIsError).toBe(true);
  });

  it("lists draft, pending, private, and trash without publishing them", () => {
    expect(result.matchableStatus).toBe("matchable");
    expect(result.matchableTotal).toBe(4);
    expect(result.matchableSlugs).toEqual(
      expect.arrayContaining([
        "draft-sku",
        "trash-sku__trashed",
        "pending-sku",
        "private-sku",
      ]),
    );
    expect(result.matchableSlugs).not.toContain("harness-product-1");
    expect(result.matchDraftStatus).toBe("draft");
    expect(result.matchTrashStatus).toBe("trash");
  });

  it("finds an existing draft or trash SKU so create can skip a second row", () => {
    expect(result.skuDraftFound).toBe(true);
    expect(result.skuDraftStatus).toBe("draft");
    expect(result.skuTrashFound).toBe(true);
    expect(result.skuTrashStatus).toBe("trash");
    expect(result.skuMissingFound).toBe(false);
  });
});

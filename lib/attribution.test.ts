import { describe, expect, it } from "vitest";
import {
  ATTRIBUTION_COOKIE,
  attributionFromRequest,
  buildMetaUserData,
  clientIdFromGaCookie,
  mergeAttributionState,
  parseAttributionCookie,
  requestHasAttributionQuery,
  sessionIdFromGaSessionCookie,
  shopifyAttributionAttributes,
  shopperRequestContext,
} from "@/lib/attribution";

describe("GA cookie parsers", () => {
  it("reads client_id from _ga", () => {
    expect(clientIdFromGaCookie("GA1.1.1234567890.0987654321")).toBe(
      "1234567890.0987654321",
    );
    expect(clientIdFromGaCookie("")).toBeUndefined();
    expect(clientIdFromGaCookie("GA1.1")).toBeUndefined();
  });

  it("reads session_id from GS2 and legacy GS1 forms", () => {
    expect(
      sessionIdFromGaSessionCookie(
        "GS2.1.s1712345678$o1$g1$t1712345678$j60$l0$h0",
      ),
    ).toBe("1712345678");
    expect(sessionIdFromGaSessionCookie("GS1.1.1712345678.1.1.1.1")).toBe(
      "1712345678",
    );
  });
});

describe("mergeAttributionState", () => {
  it("keeps first touch sticky and updates last on a new signal", () => {
    const first = mergeAttributionState(null, {
      now: 1000,
      searchParams: { utm_source: "google", gclid: "abc" },
      landing: "/sale?gclid=abc",
    });
    expect(first.first.utm_source).toBe("google");
    expect(first.first.gclid).toBe("abc");
    expect(first.last.gclid).toBe("abc");

    const second = mergeAttributionState(first, {
      now: 2000,
      searchParams: { utm_source: "newsletter" },
      landing: "/news",
      clientId: "1.2",
      fbp: "fb.1.x",
    });
    expect(second.first.utm_source).toBe("google");
    expect(second.first.gclid).toBe("abc");
    expect(second.last.utm_source).toBe("newsletter");
    expect(second.client_id).toBe("1.2");
    expect(second.fbp).toBe("fb.1.x");
  });

  it("does not advance last touch when the request has no signal", () => {
    const first = mergeAttributionState(null, {
      now: 1000,
      searchParams: { gclid: "abc" },
    });
    const second = mergeAttributionState(first, {
      now: 2000,
      searchParams: {},
      clientId: "9.9",
    });
    expect(second.last.gclid).toBe("abc");
    expect(second.last.ts).toBe(1000);
    expect(second.client_id).toBe("9.9");
  });
});

describe("attributionFromRequest", () => {
  it("merges query params with browser cookies", () => {
    const url = new URL("https://shop.example/bike?gclid=G&utm_medium=cpc");
    const state = attributionFromRequest({
      url,
      cookieHeader: `${ATTRIBUTION_COOKIE}=; _ga=GA1.1.111.222; _fbp=fb.1.x; _ga_ABC123=GS2.1.s333$o1$g0$t0$j0$l0$h0`,
      now: 50,
    });
    expect(state.last.gclid).toBe("G");
    expect(state.last.utm_medium).toBe("cpc");
    expect(state.client_id).toBe("111.222");
    expect(state.session_id).toBe("333");
    expect(state.fbp).toBe("fb.1.x");
  });
});

describe("shopifyAttributionAttributes", () => {
  it("emits _hk_* keys so the drawer never shows them", () => {
    const attrs = shopifyAttributionAttributes(
      {
        first: { ts: 1, landing: "/a", gclid: "g" },
        last: { ts: 2, utm_source: "google" },
        client_id: "1.2",
        session_id: "9",
        fbp: "fb.1",
      },
      { ip: "1.2.3.4", userAgent: "TestAgent" },
    );
    expect(attrs.every((a) => a.key.startsWith("_hk_"))).toBe(true);
    expect(attrs).toEqual(
      expect.arrayContaining([
        { key: "_hk_client_id", value: "1.2" },
        { key: "_hk_session_id", value: "9" },
        { key: "_hk_gclid", value: "g" },
        { key: "_hk_utm_source", value: "google" },
        { key: "_hk_ip", value: "1.2.3.4" },
        { key: "_hk_ua", value: "TestAgent" },
      ]),
    );
  });
});

describe("buildMetaUserData + shopperRequestContext", () => {
  it("prefers the left-most x-forwarded-for hop", () => {
    const headers = new Headers({
      "x-forwarded-for": " 203.0.113.9, 10.0.0.1 ",
      "user-agent": "Mozilla/5.0",
    });
    expect(shopperRequestContext(headers)).toEqual({
      ip: "203.0.113.9",
      userAgent: "Mozilla/5.0",
    });
  });

  it("fills Meta user_data without inventing hashes", () => {
    expect(
      buildMetaUserData({
        attribution: {
          first: { ts: 1 },
          last: { ts: 1 },
          fbp: "fb.1",
          fbc: "fb.1.c",
        },
        shopper: { ip: "1.1.1.1", userAgent: "UA" },
        email: "Ada@Example.com",
        firstName: "Ada",
      }),
    ).toEqual({
      client_ip_address: "1.1.1.1",
      client_user_agent: "UA",
      fbp: "fb.1",
      fbc: "fb.1.c",
      em: "ada@example.com",
      fn: "ada",
    });
  });
});

describe("requestHasAttributionQuery", () => {
  it("detects click and utm keys only", () => {
    expect(requestHasAttributionQuery(new URL("https://x.test/?gclid=1"))).toBe(
      true,
    );
    expect(
      requestHasAttributionQuery(new URL("https://x.test/?utm_source=a")),
    ).toBe(true);
    expect(requestHasAttributionQuery(new URL("https://x.test/?q=bike"))).toBe(
      false,
    );
  });
});

describe("parseAttributionCookie", () => {
  it("rejects malformed payloads", () => {
    expect(parseAttributionCookie("{")).toBeNull();
    expect(parseAttributionCookie('{"first":{}}')).toBeNull();
  });
});

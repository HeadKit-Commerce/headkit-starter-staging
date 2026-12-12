/**
 * Checkout attribution — first/last touch, GA4 ids, Meta click ids.
 *
 * Persisted in the `hk_attribution` cookie (90 days). The proxy merges query
 * params (gclid / fbclid / UTMs) so a server-side Shopify redirect still has
 * them; the client capture merges `_ga` / `_fbp` / `_fbc` after pixels run.
 * Cart attributes stamped from this state must use the `_hk_*` prefix so
 * `shopperCartAttributes` keeps them out of the drawer UI.
 */

export const ATTRIBUTION_COOKIE = "hk_attribution";

/** 90 days — Meta and Ads click windows both fit inside this. */
export const ATTRIBUTION_MAX_AGE_SEC = 90 * 24 * 60 * 60;

const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;

const CLICK_KEYS = ["gclid", "fbclid"] as const;

export type UtmKey = (typeof UTM_KEYS)[number];
export type ClickKey = (typeof CLICK_KEYS)[number];

export interface AttributionTouch {
  ts: number;
  landing?: string | undefined;
  utm_source?: string | undefined;
  utm_medium?: string | undefined;
  utm_campaign?: string | undefined;
  utm_term?: string | undefined;
  utm_content?: string | undefined;
  gclid?: string | undefined;
  fbclid?: string | undefined;
}

export interface AttributionState {
  first: AttributionTouch;
  last: AttributionTouch;
  /** GA4 client_id from `_ga` (e.g. `1234567890.1234567890`). */
  client_id?: string | undefined;
  /** GA4 session_id from `_ga_<MEASUREMENT_ID>`. */
  session_id?: string | undefined;
  fbp?: string | undefined;
  fbc?: string | undefined;
}

export interface ShopperRequestContext {
  ip?: string;
  userAgent?: string;
}

/** Meta CAPI / Enhanced Conversions user_data shape (hashes applied by P2). */
export interface MetaUserData {
  client_ip_address?: string;
  client_user_agent?: string;
  fbp?: string;
  fbc?: string;
  external_id?: string;
  em?: string;
  ph?: string;
  fn?: string;
  ln?: string;
}

export interface CartAttributePair {
  key: string;
  value: string;
}

function trimOrUndefined(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function pickTouchFields(
  params: URLSearchParams | Record<string, string | undefined>,
  landing?: string,
): Omit<AttributionTouch, "ts"> {
  const get =
    params instanceof URLSearchParams
      ? (key: string) => params.get(key)
      : (key: string) => params[key] ?? null;

  const touch: Omit<AttributionTouch, "ts"> = {};
  for (const key of UTM_KEYS) {
    const value = trimOrUndefined(get(key));
    if (value) touch[key] = value;
  }
  for (const key of CLICK_KEYS) {
    const value = trimOrUndefined(get(key));
    if (value) touch[key] = value;
  }
  const land = trimOrUndefined(landing);
  if (land) touch.landing = land;
  return touch;
}

/** A real click/UTM signal — landing alone must not advance last touch. */
function touchHasSignal(touch: Omit<AttributionTouch, "ts">): boolean {
  for (const key of UTM_KEYS) {
    if (touch[key]) return true;
  }
  for (const key of CLICK_KEYS) {
    if (touch[key]) return true;
  }
  return false;
}

/**
 * Parse `_ga` → `client_id`.
 * Cookie form: `GA1.1.<client_id>` or `GA1.2.<client_id>` where client_id is
 * `<random>.<timestamp>`.
 */
export function clientIdFromGaCookie(
  ga: string | null | undefined,
): string | undefined {
  const raw = trimOrUndefined(ga);
  if (!raw) return undefined;
  const parts = raw.split(".");
  if (parts.length < 4) return undefined;
  return `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
}

/**
 * Parse `_ga_<MEASUREMENT_ID>` → session_id.
 * Cookie form: `GS2.1.s<session_id>$o…` (GA4) or legacy `GS1.1.<session_id>.…`.
 */
export function sessionIdFromGaSessionCookie(
  value: string | null | undefined,
): string | undefined {
  const raw = trimOrUndefined(value);
  if (!raw) return undefined;
  const gs2 = /^GS2\.\d+\.s(\d+)/.exec(raw);
  if (gs2?.[1]) return gs2[1];
  const parts = raw.split(".");
  if (parts.length >= 3 && /^\d+$/.test(parts[2] ?? "")) return parts[2];
  return undefined;
}

/** First `_ga_<…>` cookie value from a cookie jar string. */
export function firstGaSessionCookie(
  cookieHeader: string | null | undefined,
): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name && /^_ga_[A-Z0-9]+$/i.test(name) && rest.length > 0) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return undefined;
}

export function readCookieValue(
  cookieHeader: string | null | undefined,
  name: string,
): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name && rest.length > 0) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return undefined;
}

export function parseAttributionCookie(
  raw: string | null | undefined,
): AttributionState | null {
  const text = trimOrUndefined(raw);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as AttributionState;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !parsed.first ||
      !parsed.last ||
      typeof parsed.first.ts !== "number" ||
      typeof parsed.last.ts !== "number"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function serializeAttributionCookie(state: AttributionState): string {
  return JSON.stringify(state);
}

/**
 * Merge a new touch + browser ids into existing state.
 * First touch is sticky; last touch updates whenever the new touch has a signal.
 */
export function mergeAttributionState(
  existing: AttributionState | null,
  input: {
    now?: number | undefined;
    searchParams?:
      | URLSearchParams
      | Record<string, string | undefined>
      | undefined;
    landing?: string | undefined;
    clientId?: string | undefined;
    sessionId?: string | undefined;
    fbp?: string | undefined;
    fbc?: string | undefined;
  },
): AttributionState {
  const now = input.now ?? Date.now();
  const fields = pickTouchFields(input.searchParams ?? {}, input.landing);
  const touch: AttributionTouch = { ts: now, ...fields };

  if (!existing) {
    return {
      first: touch,
      last: touch,
      ...(trimOrUndefined(input.clientId)
        ? { client_id: trimOrUndefined(input.clientId) }
        : {}),
      ...(trimOrUndefined(input.sessionId)
        ? { session_id: trimOrUndefined(input.sessionId) }
        : {}),
      ...(trimOrUndefined(input.fbp)
        ? { fbp: trimOrUndefined(input.fbp) }
        : {}),
      ...(trimOrUndefined(input.fbc)
        ? { fbc: trimOrUndefined(input.fbc) }
        : {}),
    };
  }

  const next: AttributionState = {
    first: existing.first,
    last: touchHasSignal(fields) ? touch : existing.last,
  };
  const clientId = trimOrUndefined(input.clientId) ?? existing.client_id;
  const sessionId = trimOrUndefined(input.sessionId) ?? existing.session_id;
  const fbp = trimOrUndefined(input.fbp) ?? existing.fbp;
  const fbc = trimOrUndefined(input.fbc) ?? existing.fbc;
  if (clientId) next.client_id = clientId;
  if (sessionId) next.session_id = sessionId;
  if (fbp) next.fbp = fbp;
  if (fbc) next.fbc = fbc;
  return next;
}

/** Build `hk_attribution` merge input from a request URL + Cookie header. */
export function attributionFromRequest(input: {
  url: URL;
  cookieHeader?: string | null;
  now?: number;
}): AttributionState {
  const existing = parseAttributionCookie(
    readCookieValue(input.cookieHeader, ATTRIBUTION_COOKIE),
  );
  const ga = readCookieValue(input.cookieHeader, "_ga");
  const fbp = readCookieValue(input.cookieHeader, "_fbp");
  const fbc = readCookieValue(input.cookieHeader, "_fbc");
  const sessionCookie = firstGaSessionCookie(input.cookieHeader);
  return mergeAttributionState(existing, {
    now: input.now,
    searchParams: input.url.searchParams,
    landing: `${input.url.pathname}${input.url.search}`,
    clientId: clientIdFromGaCookie(ga),
    sessionId: sessionIdFromGaSessionCookie(sessionCookie),
    fbp,
    fbc,
  });
}

/**
 * Real shopper IP + UA for CAPI / MP.
 * Prefer the left-most `x-forwarded-for` hop (Vercel / Cloudflare).
 */
export function shopperRequestContext(
  headersList: Headers | { get(name: string): string | null },
): ShopperRequestContext {
  const forwarded = headersList.get("x-forwarded-for");
  const realIp = headersList.get("x-real-ip");
  const ip =
    trimOrUndefined(forwarded?.split(",")[0]) ?? trimOrUndefined(realIp);
  const userAgent = trimOrUndefined(headersList.get("user-agent"));
  return {
    ...(ip ? { ip } : {}),
    ...(userAgent ? { userAgent } : {}),
  };
}

/** Meta-ready user_data — P2 hashes em/ph/fn/ln; P1 only fills clear fields. */
export function buildMetaUserData(input: {
  attribution?: AttributionState | null;
  shopper?: ShopperRequestContext | null;
  email?: string | null;
  phone?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  externalId?: string | null;
}): MetaUserData {
  const data: MetaUserData = {};
  const ip = trimOrUndefined(input.shopper?.ip);
  const ua = trimOrUndefined(input.shopper?.userAgent);
  const fbp = trimOrUndefined(input.attribution?.fbp);
  const fbc = trimOrUndefined(input.attribution?.fbc);
  const em = trimOrUndefined(input.email)?.toLowerCase();
  const ph = trimOrUndefined(input.phone);
  const fn = trimOrUndefined(input.firstName)?.toLowerCase();
  const ln = trimOrUndefined(input.lastName)?.toLowerCase();
  const externalId = trimOrUndefined(input.externalId);
  if (ip) data.client_ip_address = ip;
  if (ua) data.client_user_agent = ua;
  if (fbp) data.fbp = fbp;
  if (fbc) data.fbc = fbc;
  if (em) data.em = em;
  if (ph) data.ph = ph;
  if (fn) data.fn = fn;
  if (ln) data.ln = ln;
  if (externalId) data.external_id = externalId;
  return data;
}

const ATTR_PREFIX = "_hk_";

/**
 * Cart note attributes for Shopify (and Woo meta writeback in P2).
 * Keys are `_hk_*` so they never appear in the shopper-facing attribute list.
 */
export function shopifyAttributionAttributes(
  state: AttributionState | null | undefined,
  shopper?: ShopperRequestContext | null,
): CartAttributePair[] {
  if (!state && !shopper) return [];
  const attrs: CartAttributePair[] = [];
  const push = (key: string, value: string | undefined) => {
    const v = trimOrUndefined(value);
    if (v) attrs.push({ key: `${ATTR_PREFIX}${key}`, value: v });
  };

  if (state) {
    push("client_id", state.client_id);
    push("session_id", state.session_id);
    push("fbp", state.fbp);
    push("fbc", state.fbc);
    push("gclid", state.last.gclid ?? state.first.gclid);
    push("fbclid", state.last.fbclid ?? state.first.fbclid);
    push("utm_source", state.last.utm_source ?? state.first.utm_source);
    push("utm_medium", state.last.utm_medium ?? state.first.utm_medium);
    push("utm_campaign", state.last.utm_campaign ?? state.first.utm_campaign);
    push("utm_term", state.last.utm_term ?? state.first.utm_term);
    push("utm_content", state.last.utm_content ?? state.first.utm_content);
    push("landing", state.first.landing);
    push("first_ts", String(state.first.ts));
    push("last_ts", String(state.last.ts));
  }
  push("ip", shopper?.ip);
  push("ua", shopper?.userAgent);
  return attrs;
}

/** True when the request URL carries a tracking query this module cares about. */
export function requestHasAttributionQuery(url: URL): boolean {
  for (const key of [...UTM_KEYS, ...CLICK_KEYS]) {
    if (url.searchParams.has(key)) return true;
  }
  return false;
}

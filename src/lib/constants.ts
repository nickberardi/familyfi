export const RECOVERY_USERNAME = "admin";
export const SESSION_COOKIE = "familyfi_session";
export const CSRF_COOKIE = "familyfi_csrf";
export const CSRF_HEADER = "x-csrf-token";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;
/** Stamped by the phone-only gateway on every request it forwards from a tunnel. */
export const TUNNEL_HEADER = "x-familyfi-via";
/**
 * Stamped by the phone-only gateway beside `TUNNEL_HEADER` on a request that came in at the assistant
 * address behind Cloudflare Access, where Cloudflare Access signs the caller in (src/server/mcp-cloudflare-access.ts).
 */
export const ASSISTANT_HEADER = "x-familyfi-assistant";
/**
 * Stamped by the phone-only gateway beside `TUNNEL_HEADER` on a request that came in at the home port
 * (src/server/tunnel/home-route.ts), from a device on the home network. The gateway then puts that
 * device's own address in X-Forwarded-For, so FamilyFi can tell which device on the network it is.
 */
export const HOME_HEADER = "x-familyfi-home";
/** Marks FamilyFi's own check of a route, which is not a phone coming in through it. */
export const ROUTE_CHECK_HEADER = "x-familyfi-route-check";
/** A paired device's bearer; it renews with its refresh token. Browser cookies use `SESSION_TTL_MS`. */
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
/** A refresh token lives this long from its last use. */
export const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/**
 * A just-replaced refresh token is honoured until the device uses the pair that replaced it (it may
 * have lost the response), then once more within this, for a retry already on its way.
 */
export const REFRESH_REUSE_GRACE_MS = 10 * 1000;

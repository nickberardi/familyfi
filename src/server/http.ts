import { BlockList, isIP } from "node:net";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { messageText, say, type Message } from "@/i18n/message";
import type { Words } from "@/i18n/words";
import type { ErrorLink } from "@/lib/api-client";
import { ConfigurationError } from "./env";
import { answersInEnglish, wordsForRequest } from "./language";
import { MessageError, errorText } from "./message-error";

/** What an error may carry beside its message: where to go next, or the UniFi sites to choose from. */
export type ApiErrorExtras = {
  link?: { label: Message | string; url: string };
  sites?: { id: string; name: string }[];
};

export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    link?: ErrorLink;
    sites?: { id: string; name: string }[];
  };
};

/** The largest JSON or form body the API reads; its largest is a child's Screen Time profile, a few hundred kilobytes. */
export const MAX_BODY_BYTES = 1024 * 1024;

/** A request's body as text, or null once it passes `MAX_BODY_BYTES`: the rest is never read. */
export async function readText(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(Buffer.concat(chunks));
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
}

/** What a body past `MAX_BODY_BYTES` is answered with. */
export function bodyTooLarge(request: Request) {
  return jsonError(request, 400, "invalid_request", say("errors.bodyTooLarge"));
}

/**
 * The headers of an answer whose text follows the request: the language it is written in, and that
 * a cache must not give it to a request for another. None for assistants, who always read English.
 */
function languageHeaders(request: Request, words: Words, vary: string[] = []): Record<string, string> {
  if (answersInEnglish(request)) return vary.length ? { vary: vary.join(", ") } : {};
  return { "content-language": words.locale, vary: [...vary, "Accept-Language"].join(", ") }; // not shown: an HTTP header
}

/** A success whose body holds text written with `wordsForRequest(request)`. `jsonWithETag` is this for a read clients poll. */
export function jsonText(request: Request, body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(body, { status: init.status, headers: { ...init.headers, ...languageHeaders(request, wordsForRequest(request)) } });
}

/**
 * A read that clients poll, answered with a weak ETag hashed from its body: a request whose
 * `If-None-Match` names it gets an empty 304. The hash is of the body itself, never of
 * `Household.revision`, which the reconcile pass, the clock and several writes outrun (issue 643).
 * Text in the body is already in the request's language, so each language has its own tag.
 * `private` always, as each caller's body can differ; `no-cache` makes every reuse ask again,
 * unless `maxAge` (seconds) says how long a body that is the same for every caller stays fresh.
 */
export function jsonWithETag(request: Request, body: unknown, options: { maxAge?: number } = {}): Response {
  const json = JSON.stringify(body);
  const etag = `W/"${createHash("sha256").update(json).digest("base64url").slice(0, 32)}"`; // not shown: an HTTP header
  const headers: Record<string, string> = {
    etag,
    "cache-control": options.maxAge ? `private, max-age=${options.maxAge}` : "private, no-cache", // not shown: an HTTP header
    ...languageHeaders(request, wordsForRequest(request), ["Authorization", "Cookie"]), // not shown: an HTTP header
  };
  if (etagMatches(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  return new Response(json, { status: 200, headers: { ...headers, "content-type": "application/json" } });
}

/** `If-None-Match` by weak comparison (RFC 9110 §13.1.2): `*`, or any listed tag with the same opaque value. */
export function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  const opaque = (tag: string) => tag.trim().replace(/^W\//, "");
  return header.split(",").some((tag) => opaque(tag) === opaque(etag));
}

/**
 * An error, in the request's language. A string is UniFi's or the system's own words, sent as they are.
 * `extras.link`: somewhere the person can go next, shown as a link under the message.
 */
export function jsonError(request: Request, status: number, code: string, message: Message | string, { link, ...extras }: ApiErrorExtras = {}): NextResponse<ApiErrorBody> {
  const words = wordsForRequest(request);
  const error = { code, message: messageText(message, words), ...(link ? { link: { ...link, label: messageText(link.label, words) } } : {}), ...extras };
  return NextResponse.json({ error }, { status, headers: languageHeaders(request, words) });
}

/**
 * A refusal a `src/server` function throws for its caller to read: the status, code and message
 * the API answers with. A guard turns it into that response, in the request's language, so a route
 * only calls the function. `message` is English; `text` is what the answer is written from.
 */
export class ApiError extends MessageError {
  constructor(
    readonly status: number,
    readonly code: string,
    text: Message | string,
    readonly extras?: ApiErrorExtras,
  ) {
    super(text);
  }
}

export function jsonCaughtError(request: Request, error: unknown): NextResponse<ApiErrorBody> {
  if (error instanceof ApiError) return jsonError(request, error.status, error.code, error.text, error.extras);
  console.error(error);
  // The setting and what is wrong with it stay as the server's log has them.
  if (error instanceof ConfigurationError) return jsonError(request, 503, "misconfigured", say("errors.misconfigured", { problem: error.message }));
  const name = error && typeof error === "object" && "name" in error ? error.name : undefined;
  if (name === "SchemaMismatchError") return jsonError(request, 500, "schema_mismatch", error instanceof Error ? errorText(error) : say("errors.oldDatabaseClient"));
  if (name === "PrismaClientValidationError") return jsonError(request, 500, "schema_mismatch", say("errors.oldDatabaseClient"));
  return jsonError(request, 500, "internal", say("errors.internal"));
}

const LOOPBACK = ["127.0.0.0/8", "::1/128"];

let trustedCache: { value: string; list: BlockList } | undefined;

/**
 * Loopback, and the proxies named in `FAMILYFI_TRUSTED_PROXIES` (addresses or CIDRs, separated by
 * commas or spaces). An entry that is neither is left out, so a typo trusts less, never more.
 */
export function trustedProxies(value = process.env.FAMILYFI_TRUSTED_PROXIES ?? ""): BlockList {
  if (trustedCache?.value === value) return trustedCache.list;
  const list = new BlockList();
  const ignored: string[] = [];
  for (const entry of [...LOOPBACK, ...value.split(/[\s,]+/).filter(Boolean)]) {
    const range = subnet(entry);
    if (range) list.addSubnet(...range);
    else ignored.push(entry);
  }
  if (ignored.length) console.warn(`FAMILYFI_TRUSTED_PROXIES: ignoring ${ignored.join(", ")}; each entry is an address or a CIDR.`);
  trustedCache = { value, list };
  return list;
}

function subnet(entry: string): [string, number, "ipv4" | "ipv6"] | undefined {
  const match = /^([^/]+)(?:\/(\d{1,3}))?$/.exec(entry);
  const address = match && plainAddress(match[1]);
  if (!address) return undefined;
  const type = addressType(address);
  const max = type === "ipv6" ? 128 : 32;
  const bits = match[2] === undefined ? max : Number(match[2]);
  return bits <= max ? [address, bits, type] : undefined;
}

function addressType(address: string): "ipv4" | "ipv6" {
  return isIP(address) === 6 ? "ipv6" : "ipv4";
}

/** An IP address as written in X-Forwarded-For, IPv4-mapped IPv6 as plain IPv4; anything else is undefined. */
function plainAddress(value: string): string | undefined {
  let address = value.trim().replace(/^\[(.*)\]$/, "$1");
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(address)) address = address.slice(7);
  return isIP(address) ? address : undefined;
}

/**
 * The address a request came from, for the sign-in throttle. FamilyFi's server appends the address
 * that connected to X-Forwarded-For (scripts/runtime/forwarded-for.mjs), so the last entry is one
 * nobody can forge. Walking from the right, each entry is believed only while the hop that added it
 * is trusted (`trustedProxies`); the first address from an untrusted hop is the client. A malformed
 * entry stops the walk at the last trusted hop.
 */
export function clientIp(request: Request, trusted: BlockList = trustedProxies()): string {
  const hops = (request.headers.get("x-forwarded-for") ?? "").split(",");
  let client = "unknown";
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const address = plainAddress(hops[i]);
    if (!address) break;
    client = address;
    if (!trusted.check(address, addressType(address))) break;
  }
  return client;
}

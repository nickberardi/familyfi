import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";

import { base64UrlDecode, base64UrlEncode } from "./base64url";

/**
 * Pairing a TV (FamilyFi Me on Apple TV or Android TV, client type `me-tv`). A TV can't scan a
 * pairing code, and typing a long one with a remote is unworkable, so it pairs through a short code:
 *
 * 1. The TV makes an X25519 key pair and leaves its public key with FamilyFi's lookup service
 *    (`POST /v1/tv`), which answers a 6-letter code. The TV shows the code and a QR code of it.
 * 2. A parent enters the code in FamilyFi (Pair FamilyFi Me, Pair a TV). FamilyFi reads the TV's key
 *    by the code, makes the TV's invite, seals its pairing code to the key and leaves it there.
 * 3. The TV takes the sealed box once with its poll token, opens it, and pairs with the pairing code
 *    inside as FamilyFi Me pairs a phone (`companion-pairing.ts`), over the home route.
 *
 * The lookup service only carries the box: it can't open it. The same code runs on the server, which
 * seals, and on the TV, which opens, so neither needs the other's crypto library.
 */

/** No 0, O, 1 or I, so a code read off a TV is never mistyped; the lookup service draws from these. */
export const TV_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const TV_CODE_LENGTH = 6;
/** How often the TV asks whether its pairing code has arrived. */
export const TV_POLL_MS = 3_000;

const SEALED_VERSION = 1;
const INFO = new TextEncoder().encode("familyfi-tv-pairing-v1");
const KEY_BYTES = 32;
const NONCE_BYTES = 24;

export class TvCodeError extends Error {}

export const TV_CODE_INVALID = "Enter the 6 letters and numbers the TV shows.";

/**
 * A code as a person typed or scanned it, normalized to what the lookup service holds: six of
 * `TV_CODE_ALPHABET`, upper case, without the dash, spaces or the link its QR code carries. Throws
 * `TvCodeError` for anything else, before anything touches the network.
 */
export function normalizeTvCode(text: string): string {
  let value = text.trim();
  const link = /^https:\/\/getfamilyfi\.com\/tv\/?#([^&?]+)$/i.exec(value);
  if (link) value = decodeURIComponent(link[1]!);
  value = value.replace(/[\s-]/g, "").toUpperCase();
  if (value.length !== TV_CODE_LENGTH || ![...value].every((char) => TV_CODE_ALPHABET.includes(char))) throw new TvCodeError(TV_CODE_INVALID);
  return value;
}

/** How a TV shows its code: two groups of three, `ABC-DEF`. */
export function formatTvCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/**
 * What the TV's QR code carries: getfamilyfi.com's TV page with the code after `#`, so the code never
 * reaches the site. The FamilyFi app's scanner reads it on Pair a TV.
 */
export function tvCodeLink(code: string): string {
  return `https://getfamilyfi.com/tv#${code}`;
}

/** A TV's key pair. Its secret key never leaves the TV. */
export function tvKeyPair(): { secretKey: Uint8Array; publicKey: string } {
  const secretKey = x25519.utils.randomSecretKey();
  return { secretKey, publicKey: base64UrlEncode(x25519.getPublicKey(secretKey)) };
}

function boxKey(shared: Uint8Array, senderPublic: Uint8Array, tvPublic: Uint8Array): Uint8Array {
  const salt = new Uint8Array(senderPublic.length + tvPublic.length);
  salt.set(senderPublic);
  salt.set(tvPublic, senderPublic.length);
  return hkdf(sha256, shared, salt, INFO, KEY_BYTES);
}

/**
 * Seals text to a TV's public key (base64url X25519), as FamilyFi leaves a pairing code for it.
 * Wire form: base64url of `0x01 || sender's one-time public key (32) || nonce (24) || XChaCha20-Poly1305
 * ciphertext and tag`, with the key from HKDF-SHA256 over the X25519 secret, salted with both public keys.
 */
export function sealForTv(tvPublicKey: string, text: string): string {
  const tvPublic = base64UrlDecode(tvPublicKey);
  if (!tvPublic || tvPublic.length !== 32) throw new TvCodeError("That isn't a TV's key.");
  const senderSecret = x25519.utils.randomSecretKey();
  const senderPublic = x25519.getPublicKey(senderSecret);
  const key = boxKey(x25519.getSharedSecret(senderSecret, tvPublic), senderPublic, tvPublic);
  const nonce = randomBytes(NONCE_BYTES);
  const body = xchacha20poly1305(key, nonce).encrypt(new TextEncoder().encode(text));
  const frame = new Uint8Array(1 + senderPublic.length + nonce.length + body.length);
  frame[0] = SEALED_VERSION;
  frame.set(senderPublic, 1);
  frame.set(nonce, 1 + senderPublic.length);
  frame.set(body, 1 + senderPublic.length + nonce.length);
  return base64UrlEncode(frame);
}

/** Opens what `sealForTv` sealed to this TV. Throws when it was not sealed to this TV's key, or was changed. */
export function openOnTv(secretKey: Uint8Array, sealed: string): string {
  const frame = base64UrlDecode(sealed);
  if (!frame || frame.length < 1 + 32 + NONCE_BYTES + 16 || frame[0] !== SEALED_VERSION) throw new TvCodeError("That isn't a pairing code for this TV.");
  const senderPublic = frame.subarray(1, 33);
  const nonce = frame.subarray(33, 33 + NONCE_BYTES);
  const key = boxKey(x25519.getSharedSecret(secretKey, senderPublic), senderPublic, x25519.getPublicKey(secretKey));
  return new TextDecoder().decode(xchacha20poly1305(key, nonce).decrypt(frame.subarray(33 + NONCE_BYTES)));
}

/** The lookup service a TV leaves its key with: the one FamilyFi reads it from (`src/server/lookup-address.ts`). */
export const TV_LOOKUP_URL = "https://tunnel.getfamilyfi.com";

/** What the lookup service hands a TV for its key: the code to show, the token to poll with, and when the code ends. */
export type TvCode = { code: string; pollToken: string; expiresAt: string };

/** The TV's side failed to reach the lookup service, or it answered something else. */
export class TvLookupError extends Error {}

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;

/** Step 1 on the TV: leaves its public key and gets a code to show (`POST /v1/tv`). */
export async function requestTvCode(fetchImpl: Fetch, publicKey: string, base = TV_LOOKUP_URL): Promise<TvCode> {
  const response = await fetchImpl(`${base}/v1/tv`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ publicKey }) }).catch(() => null);
  const body = response?.ok ? ((await response.json().catch(() => null)) as Partial<TvCode> | null) : null;
  if (typeof body?.code !== "string" || typeof body.pollToken !== "string" || typeof body.expiresAt !== "string") throw new TvLookupError("No code from the lookup service.");
  return { code: body.code, pollToken: body.pollToken, expiresAt: body.expiresAt };
}

/**
 * Step 3 on the TV: asks once whether its sealed pairing code has arrived (`GET /v1/tv/poll`). The
 * sealed text once it has, `null` while it waits, and `"expired"` once the code is gone (expired, or
 * already taken), when the TV asks for a new one.
 */
export async function pollTvCode(fetchImpl: Fetch, pollToken: string, base = TV_LOOKUP_URL): Promise<string | null | "expired"> {
  const response = await fetchImpl(`${base}/v1/tv/poll`, { headers: { authorization: `Bearer ${pollToken}` } }).catch(() => null);
  if (!response) return null;
  if (response.status === 204) return null;
  if (response.status === 404 || response.status === 401) return "expired";
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { sealed?: unknown } | null;
  return typeof body?.sealed === "string" ? body.sealed : null;
}

import { ENGLISH } from "@/i18n/english";
import type { PlainKey } from "@/i18n/words";

/**
 * The short code a TV shows to pair FamilyFi Me (client type `me-tv`), as a parent scans or types it.
 * The pairing itself, with its keys, is `tv-pairing.ts`; this file has no crypto, so the apps that only
 * read a code import this alone.
 */

/** No 0, O, 1 or I, so a code read off a TV is never mistyped; the lookup service draws from these. */
export const TV_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const TV_CODE_LENGTH = 6;

export class TvCodeError extends Error {}

/** What a sheet says about a code that isn't one. The error itself says it in English, as the server answers it. */
export const TV_CODE_INVALID: PlainKey = "connect.tvCodeInvalid";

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
  if (
    value.length !== TV_CODE_LENGTH ||
    ![...value].every((char) => TV_CODE_ALPHABET.includes(char))
  )
    throw new TvCodeError(ENGLISH.t(TV_CODE_INVALID));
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

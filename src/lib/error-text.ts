import type { PlainKey } from "@/i18n/words";

/**
 * The English an error carries as its own `message`, for a log, a test, or a server's answer. A screen
 * writes the error's `reason` in its own language instead. Written out here because the browser and the
 * apps load this file, and `ENGLISH` would bring them every English sentence;
 * `tests/unit/error-text.test.ts` holds it to the language files.
 */
export const ERROR_TEXT = {
  "connect.codeInvalid": "This isn't a FamilyFi pairing code.", // not shown: an error's own message
  "connect.codeNewer": "This pairing code is from a newer FamilyFi. Update the app, or make a new code.", // not shown: an error's own message
  "connect.codeIncomplete": "This pairing code is incomplete. Make a new code and copy all of it.", // not shown: an error's own message
  "connect.codeOtherApp": "This code isn't for this app. In FamilyFi, open Pair Device and choose Pair a device.", // not shown: an error's own message
  "connect.codeOtherMe": "This code isn't for FamilyFi Me. In FamilyFi, open Pair FamilyFi Me and pair it there.", // not shown: an error's own message
  "connect.codeOtherTv": "This code isn't for a TV. In FamilyFi, open Pair FamilyFi Me and choose Pair a TV.", // not shown: an error's own message
  "connect.tvCodeInvalid": "Enter the 6 letters and numbers the TV shows.", // not shown: an error's own message
  "connect.trustFingerprint": "The server signing-key fingerprint is invalid.", // not shown: an error's own message
  "connect.trustMismatch": "The server signing key does not match the pairing code.", // not shown: an error's own message
  "connect.trustSignature": "FamilyFi's list of addresses isn't signed correctly. Pair this device again.", // not shown: an error's own message
  "connect.trustWrongHousehold": "This address belongs to a different FamilyFi household.", // not shown: an error's own message
  "connect.trustMissingRoute": "FamilyFi's list of addresses leaves out the one this device paired over. Pair this device again.", // not shown: an error's own message
  "connect.trustCredential": "FamilyFi returned an invalid Access credential binding.", // not shown: an error's own message
  "shell.updatePairApp": "This version of the app can't work with your FamilyFi server. Update the app, then try again.", // not shown: an error's own message
  "shell.updatePairServer": "This version of the app needs a newer FamilyFi server. Update it from FamilyFi's Settings on your computer, then try again.", // not shown: an error's own message
} as const satisfies Partial<Record<PlainKey, string>>;

/** The entry that says why something was refused. */
export type ErrorReason = keyof typeof ERROR_TEXT;

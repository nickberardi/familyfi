/**
 * The kinds of phone alert FamilyFi sends through the push relay (issue 263). This list is the
 * one place a kind is named: the server validates against it, the OpenAPI document describes it (and
 * lists it as an `x-extensible-enum`, the four added in 2.2.1 from the next minor version), and the
 * apps mirror it. Adding a kind changes nothing else on the wire: the
 * envelope, the encryption and the relay are kind-agnostic, and a phone is only ever sent the kinds
 * it registered as understanding.
 */
export const ALERT_KINDS = [
  "device.new",
  "sync.down",
  "sync.up",
  "ask.new",
  "me.protection",
  "me.quiet",
  "gateway.changed",
  "checkup.problem",
  "update.ready",
  "update.installed",
  "ask.answered",
] as const;

export type AlertKind = (typeof ALERT_KINDS)[number];

/** The kinds FamilyFi Me on a child's phone gets: only the answer to its own ask. */
export const ME_ALERT_KINDS: readonly AlertKind[] = ["ask.answered"];

/** The kinds the FamilyFi app gets: every other. */
export const APP_ALERT_KINDS: readonly AlertKind[] = ALERT_KINDS.filter((kind) => !ME_ALERT_KINDS.includes(kind));

/** The kinds a paired device of this client type may register for: FamilyFi Me's own, or the app's. */
export function alertKindsFor(clientType: string): readonly AlertKind[] {
  return clientType === "me" ? ME_ALERT_KINDS : APP_ALERT_KINDS;
}

/** The highest alert envelope version this server writes. It rises only for an incompatible envelope change. */
export const ALERT_FORMAT = 1;

export function isAlertKind(value: unknown): value is AlertKind {
  return typeof value === "string" && (ALERT_KINDS as readonly string[]).includes(value);
}

/**
 * The plaintext of one alert, before it is encrypted for a phone. Short keys keep it near 70 bytes:
 * `v` envelope version, `i` event id (a phone ignores one it has seen), `t` Unix seconds, `k` kind,
 * `d` data for that kind. Unknown keys are ignored by readers, so a new optional key never bumps `v`.
 */
export type AlertEnvelope = {
  v: number;
  i: string;
  t: number;
  k: string;
  d: Record<string, unknown>;
};

/** `device.new`: `n` new devices waiting in Unassigned; `h` is the hostname when `n` is 1 and it has one. */
export type NewDeviceData = { n: number; h?: string };

/**
 * `ask.new`: a child asked for more time in FamilyFi Me. `g` the id of the group asked about and `n`
 * the child's name; `t` the Thing's name when the ask is on a Things group shared with children
 * (then `g` is that Thing's); `a` `pause` (to be unpaused) or `rule` (more time in a rule's window),
 * with `r` the rule's name and `m` the minutes asked for. `w`, on an ask about a rule's window still
 * to start, is when it starts, in seconds since the epoch: a yes for the length asked counts from it
 * (from the answer once the window is on), so the parent's alert can say until when, and `e` when the block asked about ends (the window, or a pause with an end), past which nothing is allowed. `i` is the ask's id, so an answer from the alert answers
 * that ask and no other (older servers leave both out).
 */
export type AskData = { g: string; n: string; t?: string; a: "pause" | "rule"; r?: string; m?: number; w?: number; e?: number; i?: string };

/**
 * A child's phone (FamilyFi Me): `me.protection` when it says its Screen Time permission was taken
 * away or turned down after being on, `me.quiet` when it hasn't been heard from for a day. `p` the
 * phone's name, `g` its family member's group id and `n` their name.
 */
export type MePhoneData = { p: string; g?: string; n?: string };

/**
 * `gateway.changed`: someone changed one of FamilyFi's own rules in the UniFi console, as a sync pass
 * found it (Checkup's changed-in-UniFi note). `r` the rule's name.
 */
export type GatewayChangedData = { r?: string };

/** `checkup.problem`: Checkup found `n` new problems to fix (never a note, a newer release or a changed rule). */
export type CheckupProblemData = { n: number };

/**
 * `sync.down`: no sync pass has reached the gateway for a while. `r` why, when the gateway said
 * (`unreachable`, `not_authorised` for a refused key, `rate_limited`); `g` the groups FamilyFi can't
 * call protected now, by name, and `m` how many more. Older servers send none of them.
 */
export type SyncDownData = { r?: "unreachable" | "not_authorised" | "rate_limited"; g?: string[]; m?: number };

/** `update.ready`: a newer FamilyFi, `v`, is ready to install. `update.installed`: FamilyFi installed `v`. */
export type UpdateData = { v?: string };

/**
 * `ask.answered`, to FamilyFi Me on the phone that asked: a parent said yes (`a` `yes`) or not this
 * time (`no`). `b` the parent's name. Nothing of what was asked or for how long: a yes may lift one
 * rule of several, for more or less than was asked, and the app shows it.
 */
export type AskAnsweredData = { a: "yes" | "no"; b?: string };

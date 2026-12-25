import type { RoutinePush } from "./routine-push";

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
  "me.routine",
  "gateway.changed",
  "checkup.problem",
  "update.ready",
  "update.installed",
  "ask.answered",
  "routine.changed",
] as const;

export type AlertKind = (typeof ALERT_KINDS)[number];

/**
 * The kinds FamilyFi Me on a child's phone gets: the answer to its own ask, and its Screen Time
 * routine changing. It lists `routine.changed` only when it registers with its main house.
 */
export const ME_ALERT_KINDS: readonly AlertKind[] = ["ask.answered", "routine.changed"];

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
 * (then `g` is that Thing's), or the device's when only the device the child asked from is blocked
 * (then without `m`); `a` `pause` (to be unblocked) or `rule` (more time in a rule's window),
 * with `r` the rule's name and `m` the minutes asked for. `w`, on an ask about a rule's window still
 * to start, is when it starts, in seconds since the epoch: a yes for the length asked counts from it
 * (from the answer once the window is on), so the parent's alert can say until when, and `e` when the block asked about ends (the window, or a pause with an end), past which nothing is allowed. `i` is the ask's id, so an answer from the alert answers
 * that ask and no other (older servers leave both out).
 */
export type AskData = { g: string; n: string; t?: string; a: "pause" | "rule"; r?: string; m?: number; w?: number; e?: number; i?: string };

/**
 * A child's phone (FamilyFi Me): `me.protection` when it says its Screen Time permission was taken
 * away or turned down after being on, `me.quiet` when it hasn't been heard from for a day, and
 * `me.routine` when it reports a rule Screen Time refused to start, once for each refusal of a rule
 * the household still has. `p` the phone's name, `g` its family member's group id and `n` their name.
 */
export type MePhoneData = { p: string; g?: string; n?: string };

/**
 * `me.routine`: `MePhoneData`, and `r` the refused rule's name, as `r` means in `ask.new` and
 * `gateway.changed`. One alert a report: when it refused several, `r` is the first the child's
 * Screen Time card lists, and the card lists them all. The server names the rule, never the phone.
 */
export type MeRoutineData = MePhoneData & { r?: string };

/**
 * `gateway.changed`: someone changed one of FamilyFi's own rules in the UniFi console, as a sync pass
 * found it (Checkup's changed-in-UniFi note). `r` the rule's name.
 */
export type GatewayChangedData = { r?: string };

/** `checkup.problem`: Checkup found `n` new problems to fix (never a note, a newer release or a changed rule). */
export type CheckupProblemData = { n: number };

/** `update.ready`: a newer FamilyFi, `v`, is ready to install. `update.installed`: FamilyFi installed `v`. */
export type UpdateData = { v?: string };

/**
 * `ask.answered`, to FamilyFi Me on the phone that asked: a parent said yes (`a` `yes`) or not this
 * time (`no`). `b` the parent's name. A yes also says what it gave, which may be more or less than was
 * asked: `r` the rule it lifted (left out when the ask was to be unblocked), `t` the Thing's name when
 * the ask was on a shared one, and `u` when it ends, in seconds since the epoch, null for no end. `u`
 * is left out when the server can't tell (the group is still blocked, or the lift is over), and then
 * so is `r`; older servers leave all three out.
 */
export type AskAnsweredData = { a: "yes" | "no"; b?: string; r?: string; t?: string; u?: number | null };

/**
 * `routine.changed`, to FamilyFi Me on a child's phone that registered for it with its main house:
 * what the phone should do changed (a rule's windows, a pause, an answered ask, a profile). The data
 * is a `RoutinePush` (src/lib/routine-push.ts): `overrides`, the pauses and lifts now, `profiles`, the
 * version of the profiles and always-allowed pick (the phone re-reads them when it differs from the
 * one it holds), and `routines`, left out when the sealed push would be too large. Picks never ride
 * it; the phone reads them. Sent
 * to the relay as a passive alert collapsed as `routine`, so a newer change replaces an older one
 * waiting on the phone; the envelope's `i` stays the event's own.
 */
export type RoutineChangedData = RoutinePush;

/**
 * What FamilyFi Me on a child's phone says of its Screen Time permission, which it needs to block
 * apps (iPhone and iPad only; Android never says). `on`: allowed. `notAllowed`: never allowed, or
 * turned down when asked. `removed`: it was on and was taken away in Settings. Sent by the phone on
 * `PATCH /paired/devices/{its id}`; an `x-extensible-enum`, so a reader treats a value it doesn't
 * know as no answer.
 */
export const ME_PROTECTION = ["on", "notAllowed", "removed"] as const;

export type MeProtection = (typeof ME_PROTECTION)[number];

export function isMeProtection(value: unknown): value is MeProtection {
  return typeof value === "string" && (ME_PROTECTION as readonly string[]).includes(value);
}

/** A child's phone not heard from for this long has gone quiet: parents are told once, until it is heard from again. */
export const ME_QUIET_AFTER_MS = 24 * 60 * 60_000;

/**
 * What a child's phone says it applied of its Screen Time routine (the weekly pattern FamilyFi sends
 * it), sent on `PATCH /paired/devices/{its id}` as `routine`. `appliedAt` is the server time of the
 * pattern it applied: the push envelope's `t`, or the `Date` header of the read it was built from.
 * `refused` holds the rule ids Screen Time would not schedule, `unmatched` the profile ids whose pick
 * matched none of this phone's apps.
 */
export type MeRoutineReport = {
  appliedAt: string;
  refused: string[];
  unmatched: string[];
  authorization: "child" | "individual";
  notices: "allowed" | "denied" | "notDetermined";
};

export const ME_ROUTINE_AUTHORIZATION = ["child", "individual"] as const;
export const ME_ROUTINE_NOTICES = ["allowed", "denied", "notDetermined"] as const;
/** The most ids a report lists in `refused` or `unmatched`, and the longest one. */
export const ME_ROUTINE_MAX_IDS = 64;
export const ME_ROUTINE_MAX_ID_LENGTH = 64;

function idList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > ME_ROUTINE_MAX_IDS) return null;
  return value.every((id) => typeof id === "string" && id.length > 0 && id.length <= ME_ROUTINE_MAX_ID_LENGTH) ? (value as string[]) : null;
}

/** The report as the phone sent it, or null when a field is missing, wrong or over its cap. */
export function parseMeRoutineReport(value: unknown): MeRoutineReport | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { appliedAt, refused, unmatched, authorization, notices } = value as Record<string, unknown>;
  if (typeof appliedAt !== "string" || Number.isNaN(Date.parse(appliedAt))) return null;
  const refusedIds = idList(refused);
  const unmatchedIds = idList(unmatched);
  if (!refusedIds || !unmatchedIds) return null;
  if (!(ME_ROUTINE_AUTHORIZATION as readonly unknown[]).includes(authorization)) return null;
  if (!(ME_ROUTINE_NOTICES as readonly unknown[]).includes(notices)) return null;
  return { appliedAt: new Date(appliedAt).toISOString(), refused: refusedIds, unmatched: unmatchedIds, authorization: authorization as MeRoutineReport["authorization"], notices: notices as MeRoutineReport["notices"] };
}

/** The rules `next` reports refused that `previous` did not: each refusal tells parents once (`me.routine`). */
export function newlyRefused(previous: MeRoutineReport | null, next: MeRoutineReport): string[] {
  const before = new Set(previous?.refused ?? []);
  return [...new Set(next.refused)].filter((id) => !before.has(id));
}

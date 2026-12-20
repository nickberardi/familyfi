import {
  profilesVersion,
  routineVersion,
  withoutExpired,
  type Routine,
  type RoutineOverride,
  type RoutinePattern,
} from "./routine-pattern";

/**
 * The data of a `routine.changed` alert to a child's phone (FamilyFi Me): the overrides now, the
 * version of the profiles and always-allowed pick, and the routines when they fit. `routines` is left
 * out when the sealed push would be longer than `ALERT_CIPHERTEXT_MAX_CHARS`; the phone then keeps
 * its stored routines and fetches the rest at its next read. Picks never ride the push. When the
 * change was made is the envelope's `t` (whole seconds), and the server keeps it as `routineSentAt`.
 *
 * `profiles` is `profilesVersion` of the pattern, always present: an opaque string the phone stores
 * when it reads the profiles (`GET /groups/{id}/screen-time?include=selection`) and compares, never
 * recomputes. When a push's `profiles` differs from the one it holds, the phone treats the routine
 * as pending, as when `routines` is left out: its `appliedAt` keeps its previous value, and it
 * re-reads the profiles when it next opens or wakes, then stores the version it held pending when
 * that read began (not a newer push's that arrived meanwhile, which then still differs and reads again). A change to a
 * profile alone (its pick, mode or settings) or to `always` leaves `overrides` and `routines` as they
 * were, and this is how the phone learns of it, even when a newer push replaced an older one.
 */
export type RoutinePush = {
  overrides: RoutineOverride[];
  profiles: string;
  routines?: Routine[];
};

/**
 * Whether the phone needs the pattern `current`, having been sent `sent`. An override that has ended
 * since, or a pause's break that has ended (its `from` passed, which the phone already counts as
 * covering), is no change: the phone does the same with what it holds.
 */
export function needsPush(
  sent: RoutinePattern | null,
  current: RoutinePattern,
  now: Date,
): boolean {
  if (!sent) return true;
  return (
    routineVersion(settled(withoutExpired(sent, now), now)) !==
    routineVersion(settled(current, now))
  );
}

/** The push for `pattern`: overrides, the profiles' version, and routines when `fits` says they fit. */
export function routinePushOf(
  pattern: RoutinePattern,
  fits: (push: RoutinePush) => boolean,
): RoutinePush {
  const short: RoutinePush = {
    overrides: pattern.overrides,
    profiles: profilesVersion(pattern),
  };
  const full: RoutinePush = { ...short, routines: pattern.routines };
  return fits(full) ? full : short;
}

/** A pause whose `from` has passed covers already, as one with no `from`. */
function settled(pattern: RoutinePattern, now: Date): RoutinePattern {
  return {
    ...pattern,
    overrides: pattern.overrides.map((override) =>
      override.kind === "pause" &&
      override.from !== null &&
      Date.parse(override.from) <= now.getTime()
        ? { ...override, from: null }
        : override,
    ),
  };
}

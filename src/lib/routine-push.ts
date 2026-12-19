import {
  routineVersion,
  withoutExpired,
  type Routine,
  type RoutineOverride,
  type RoutinePattern,
} from "./routine-pattern";

/**
 * The data of a `routine.changed` alert to a child's phone (FamilyFi Me): the overrides now, and the
 * routines when they fit. `routines` is left out when the sealed push would be longer than
 * `ALERT_CIPHERTEXT_MAX_CHARS`; the phone then keeps its stored routines and fetches the rest at its
 * next read. Picks never ride the push. When the change was made is the envelope's `t` (whole
 * seconds), and the server keeps it as `routineSentAt`.
 */
export type RoutinePush = {
  overrides: RoutineOverride[];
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

/** The push for `pattern`: overrides and routines when `fits` says they fit, else the overrides alone. */
export function routinePushOf(
  pattern: RoutinePattern,
  fits: (push: RoutinePush) => boolean,
): RoutinePush {
  const full: RoutinePush = {
    overrides: pattern.overrides,
    routines: pattern.routines,
  };
  return fits(full) ? full : { overrides: pattern.overrides };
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

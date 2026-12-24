import { PHONE_VOICE, type GroupDayInput } from "./child-day";
import { groupLift, rulePaused, type Rule, type RulePause } from "./rules";
import { isWindowActive, windowEndsAt, type RuleWindowSpec } from "./rule-windows";
import { picked, type ScreenTime, type ScreenTimeProfile, type ScreenTimeProfileMode } from "./screen-time-profiles";

/*
 * Screen Time routines on a child's iPhone or iPad: the child's week as the phone keeps it, and what
 * it turns on at a moment. The server builds the **routine pattern** (`routinePatternOf`) from the
 * rules that cover the child, their overrides and their Screen Time profiles; the phone stores it and,
 * on every wake, works out the whole **routine state** for now (`routineStateAt`) on its own clock,
 * in the time zone it is in. Shared by the server, the web and FamilyFi Me; FamilyFi Me's Screen Time
 * extensions run a Swift twin of `routineStateAt`, and `routine-vectors.json` keeps the two equal, so
 * the JSON field names here are a contract.
 *
 * Windows are local wall-clock times, `days` the days a window starts on (0 = Sunday), and one whose
 * end is not after its start runs overnight, as in `rule-windows.ts`. A pattern never loosens on its
 * own: only an override's own times change what it does over time: a lift or pause ends at its `until`,
 * and a pause on a break (a yes to the child's ask for a length) starts covering again at its `from`.
 *
 * In a state, `on` lists what is on now in the pattern's order: a pause of the child's group first, as
 * `{ kind: "pause", name: "Blocked" }` with the pause's end, then each routine on and not lifted
 * (`kind: "rule"`), with the end of its window now (null for an always-on routine). A pause makes
 * `covered` true, as an internet routine with no profile does.
 */

export type RoutineWindow = { days: number[]; start: string; end: string };
export type RoutineEffect = { kind: "covered" } | { kind: "profile"; profileId: string };
export type Routine = { ruleId: string; name: string; always: boolean; windows: RoutineWindow[]; effect: RoutineEffect };
export type RoutineOverride =
  /** The child's group is paused: every app is covered from `from` (null: already) until `until` (null: until a new pattern). */
  | { kind: "pause"; from: string | null; until: string | null }
  /** A rule paused or allowed for this child or for everyone, or extra time: the rule is off. */
  | { kind: "lift"; ruleId: string; until: string | null };
export type RoutineSettings = {
  denyAppInstallation?: true;
  denyMultiplayerGaming?: true;
  denyAddingFriends?: true;
  denySiri?: true;
  webFilter?: { kind: "adult" } | { kind: "only"; domains: string[] };
};
/**
 * A profile a routine follows. One with no pick (`selection: null`) is in the pattern for its
 * settings only: whatever its mode, it shields nothing, and only its settings change on the phone.
 * `routineStateAt` itself shields nothing; the phone's Screen Time code reads `selection` and `mode`.
 */
export type RoutineProfile = { id: string; mode: ScreenTimeProfileMode; selection: string | null; settings: RoutineSettings };
export type RoutinePattern = {
  routines: Routine[];
  overrides: RoutineOverride[];
  profiles: Record<string, RoutineProfile>;
  /** The always-allowed pick. */
  always: string | null;
};
export type RoutineOn = { kind: "rule"; ruleId: string; name: string; until: string | null } | { kind: "pause"; name: string; until: string | null };
export type RoutineState = {
  covered: boolean;
  on: RoutineOn[];
  /** The ids of the profiles on, sorted. */
  profiles: string[];
  /** The on profiles' settings together, the strictest of each. */
  settings: RoutineSettings;
  /** Whether any routine has windows, so the phone keeps its clock automatic. */
  clockLock: boolean;
};

/**
 * Whether settings change anything on the phone: a setting on, or a web filter that does something.
 * "Only these" with no websites (a row from before they were required) does not count.
 */
export function anySetting(settings: RoutineSettings): boolean {
  const { webFilter, ...flags } = settings;
  return Object.values(flags).some(Boolean) || webFilter?.kind === "adult" || (webFilter?.kind === "only" && webFilter.domains.length > 0);
}

/**
 * The child's routine pattern at `now`. A routine is a rule that covers the child's group, is enabled
 * and the household's own, and either is followed by one of the child's profiles with something
 * picked (by its counts) or a setting on (`anySetting`; with no pick, its `selection` is null; read
 * without picks, as the web's card does, every `selection` is null), or blocks all internet
 * (every app covered). A rule lifted now for this group or for everyone
 * becomes a `lift` until the later end (none when either has none); a pause of the group, a `pause`,
 * and a pause on a break, a `pause` from when the break ends. A scheduled rule with no windows never
 * turns on and is left out.
 */
export function routinePatternOf(input: { group: GroupDayInput; rules: Rule[]; screenTime: ScreenTime | undefined; now: Date }): RoutinePattern {
  const { group, rules, screenTime, now } = input;
  const profileOfRule = new Map<string, string>();
  // Which profiles count is decided from what every reader has, the counts and the settings, so the
  // card (read without picks) and the server (with them) build the same routines; `selection` only
  // fills in what is sent to the phone.
  const hasPick = (profile: ScreenTimeProfile) => picked(profile.counts);
  const usable = (screenTime?.profiles ?? []).filter((profile) => hasPick(profile) || anySetting(profile.settings ?? {}));
  for (const profile of usable) for (const ruleId of profile.ruleIds) profileOfRule.set(ruleId, profile.id);

  const routines: Routine[] = rules
    .filter((rule) => rule.enabled && rule.builtIn === null && rule.scope === "group" && (rule.groupIds ?? []).includes(group.id))
    .flatMap((rule): Routine[] => {
      const profileId = profileOfRule.get(rule.id);
      const effect: RoutineEffect | null = profileId ? { kind: "profile", profileId } : rule.kind === "internet" ? { kind: "covered" } : null;
      const always = rule.mode === "always";
      const windows = always ? [] : (rule.windows ?? []).map((window) => ({ days: [...window.days].sort((a, b) => a - b), start: window.start, end: window.end }));
      if (!effect || (!always && windows.length === 0)) return [];
      return [{ ruleId: rule.id, name: rule.name, always, windows, effect }];
    })
    .sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));

  const overrides: RoutineOverride[] = [];
  const { suspension } = group;
  if (!ended(suspension.until, now)) {
    if (suspension.active) overrides.push({ kind: "pause", from: null, until: suspension.until });
    else if (suspension.resumesAt) overrides.push({ kind: "pause", from: suspension.resumesAt, until: suspension.until });
  }
  for (const routine of routines) {
    const rule = rules.find((item) => item.id === routine.ruleId)!;
    const lifts = [rulePaused(rule, now) ? rule.pause : null, groupLift(rule, group.id, now)].filter((lift): lift is RulePause => lift !== null);
    if (!lifts.length) continue;
    const until = lifts.some((lift) => lift.until === null) ? null : lifts.map((lift) => lift.until!).reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));
    overrides.push({ kind: "lift", ruleId: routine.ruleId, until });
  }

  const used = new Set(routines.flatMap((routine) => (routine.effect.kind === "profile" ? [routine.effect.profileId] : [])));
  const profiles = Object.fromEntries(
    usable
      .filter((profile) => used.has(profile.id))
      .map((profile): [string, RoutineProfile] => [profile.id, { id: profile.id, mode: profile.mode, selection: hasPick(profile) ? (profile.selection ?? null) : null, settings: profile.settings ?? {} }]),
  );
  return { routines, overrides, profiles, always: screenTime?.alwaysAllowed?.selection ?? null };
}

/** What the pattern turns on at `now`, on the phone's clock in `timeZone`. */
export function routineStateAt(pattern: RoutinePattern, now: Date, timeZone: string): RoutineState {
  const current = withoutExpired(pattern, now).overrides;
  const lifted = new Set(current.flatMap((override) => (override.kind === "lift" ? [override.ruleId] : [])));
  const pause = current.find((override) => override.kind === "pause" && (override.from === null || Date.parse(override.from) <= now.getTime()));
  const on: RoutineOn[] = pause ? [{ kind: "pause", name: PHONE_VOICE.pauseWord, until: pause.until }] : [];
  let covered = Boolean(pause);
  const profiles = new Set<string>();

  for (const routine of pattern.routines) {
    if (lifted.has(routine.ruleId)) continue;
    const until = routine.always ? null : activeEnd(routine.windows, now, timeZone);
    if (until === undefined) continue;
    on.push({ kind: "rule", ruleId: routine.ruleId, name: routine.name, until });
    if (routine.effect.kind === "covered") covered = true;
    else profiles.add(routine.effect.profileId);
  }

  const ids = [...profiles].sort();
  return {
    covered,
    on,
    profiles: ids,
    settings: strictest(ids.flatMap((id) => (pattern.profiles[id] ? [pattern.profiles[id].settings] : []))),
    clockLock: pattern.routines.some((routine) => routine.windows.length > 0),
  };
}

/** The pattern less the overrides whose end has passed. One with no end stays until a new pattern. */
export function withoutExpired(pattern: RoutinePattern, now: Date): RoutinePattern {
  return { ...pattern, overrides: pattern.overrides.filter((override) => !ended(override.until, now)) };
}

export type ScheduleSlot = { name: string; start: string; end: string };
export type ScheduleWake = { name: string; at: string };

/**
 * The daily Screen Time schedules the phone registers so its extension wakes at each routine
 * boundary: one per distinct (start, end) across every routine's windows, sorted, named
 * `familyfi.slot.HHMM-HHMM`. An always-on routine has no windows and needs none.
 */
export function scheduleSlots(pattern: RoutinePattern): ScheduleSlot[] {
  const slots = new Map<string, ScheduleSlot>();
  for (const routine of pattern.routines) {
    for (const window of routine.windows) {
      const name = `familyfi.slot.${window.start.replace(":", "")}-${window.end.replace(":", "")}`;
      slots.set(name, { name, start: window.start, end: window.end });
    }
  }
  return [...slots.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const MAX_WAKES = 8;

/**
 * One-time wakes for the moments an override changes things, which no daily slot covers: a pause on a
 * break coming back at its `from`, a lift (extra time or an allowance) running out at its `until`, and
 * a pause ending at its `until`. Each instant is rounded up to the next whole minute, never down, so a
 * wake never fires before its instant. Distinct instants strictly after `now`, at most 8, named
 * `familyfi.once.<YYYYMMDDTHHMMZ>`. The wakes that tighten come first, soonest first, then a pause's
 * end. The phone asks Screen Time for them in this order, so whether our cap or Apple's limit cuts the
 * list, a pause's end goes first: missing it leaves the phone blocked until its next wake, never open.
 */
export function scheduleWakes(pattern: RoutinePattern, now: number): ScheduleWake[] {
  const tightens = wakeTimes(pattern.overrides.map((override) => (override.kind === "pause" ? override.from : override.until)), now);
  const loosens = wakeTimes(pattern.overrides.map((override) => (override.kind === "pause" ? override.until : null)), now);
  return [...new Set([...tightens, ...loosens])]
    .slice(0, MAX_WAKES)
    .map((time) => {
      const at = new Date(time).toISOString();
      return { name: `familyfi.once.${at.slice(0, 16).replace(/[-:]/g, "")}Z`, at };
    });
}

/** The instants after `now`, each rounded up to its whole minute, soonest first. */
function wakeTimes(instants: (string | null)[], now: number): number[] {
  return instants
    .map((at) => (at === null ? NaN : Date.parse(at)))
    .filter((time) => time > now)
    .map((time) => Math.ceil(time / 60_000) * 60_000)
    .sort((a, b) => a - b);
}

/**
 * A short checksum (FNV-1a) of the pattern as canonical JSON, keys sorted: `<length>.<hash>`, as
 * `picksOf`'s stamp. Only the server and the JavaScript side compute it; the Swift side stores the
 * version it is sent and compares it as an opaque string, and never recomputes it.
 */
export function routineVersion(pattern: RoutinePattern): string {
  return versionOf(pattern);
}

/**
 * The version, as `routineVersion`'s, of what the phone applies from the pattern's `profiles` and
 * `always`: each profile's id, mode, pick and settings, and the always-allowed pick. A
 * `routine.changed` push carries it so the phone knows to re-read them.
 */
export function profilesVersion(pattern: RoutinePattern): string {
  return versionOf({ profiles: pattern.profiles, always: pattern.always });
}

function versionOf(value: unknown): string {
  const json = JSON.stringify(canonical(value));
  let hash = 0x811c9dc5;
  for (let index = 0; index < json.length; index++) hash = Math.imul(hash ^ json.charCodeAt(index), 0x01000193) >>> 0;
  return `${json.length}.${hash.toString(36)}`;
}

function ended(until: string | null, now: Date): boolean {
  return until !== null && Date.parse(until) <= now.getTime();
}

/**
 * When the routine's windows on at `now` have all ended, as an instant; undefined when none is on.
 * Overlapping windows keep the routine on until the last of them ends.
 */
function activeEnd(windows: RoutineWindow[], now: Date, timeZone: string): string | undefined {
  const ends = windows
    .map((window): RuleWindowSpec => ({ name: "", ...window }))
    .filter((window) => isWindowActive(window, now, timeZone))
    .map((window) => windowEndsAt(window, now, timeZone)!.getTime());
  return ends.length ? new Date(Math.max(...ends)).toISOString() : undefined;
}

/** Settings together: a deny any of them sets, and the strictest web filter (only chosen websites, those all allow, over adult sites). */
function strictest(all: RoutineSettings[]): RoutineSettings {
  const settings: RoutineSettings = {};
  for (const key of ["denyAppInstallation", "denyMultiplayerGaming", "denyAddingFriends", "denySiri"] as const) {
    if (all.some((item) => item[key])) settings[key] = true;
  }
  const filters = all.flatMap((item) => (item.webFilter ? [item.webFilter] : []));
  const only = filters.flatMap((filter) => (filter.kind === "only" ? [filter.domains] : []));
  if (only.length) settings.webFilter = { kind: "only", domains: [...new Set(only[0])].filter((domain) => only.every((list) => list.includes(domain))).sort() };
  else if (filters.length) settings.webFilter = { kind: "adult" };
  return settings;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

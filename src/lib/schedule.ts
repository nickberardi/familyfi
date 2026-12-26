export type Schedule = {
  enabled: boolean;
  days: number[];
  start: string;
  end: string;
};

export type Suspension = {
  active: boolean;
  until: Date | null;
};

/** A time or schedule that can't be used. Its message is the server log's; the API answers `problem` in the reader's language. */
export class ScheduleError extends Error {
  constructor(
    readonly problem: "time" | "sameTime" | "noDay" | "unknownDay",
    message: string,
  ) {
    super(message);
  }
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseHm(value: string): { hour: number; minute: number } {
  const match = TIME.exec(value);
  if (!match) throw new ScheduleError("time", "Times must be HH:MM in 24-hour form."); // not shown: the API's answer; the editor checks first
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function assertSchedule(schedule: Schedule): void {
  parseHm(schedule.start);
  parseHm(schedule.end);
  if (schedule.start === schedule.end) {
    throw new ScheduleError("sameTime", "Schedule start and end cannot be the same time."); // not shown: the API's answer; the editor checks first
  }
  if (schedule.enabled && schedule.days.length === 0) {
    throw new ScheduleError("noDay", "An enabled schedule needs at least one day."); // not shown: the API's answer; the editor checks first
  }
  if (schedule.days.some((day) => day < 0 || day > 6 || !Number.isInteger(day))) {
    throw new ScheduleError("unknownDay", "Schedule days must be integers 0 (Sunday) through 6 (Saturday)."); // not shown: the API's answer; the editor checks first
  }
}

export function isSuspended(suspension: Suspension, now: Date): boolean {
  return suspension.active && (suspension.until === null || now < suspension.until);
}

export function extendSuspensionUntil(
  existingUntil: Date | null,
  now: Date,
  addMs: number,
): Date {
  const base = existingUntil && existingUntil.getTime() > now.getTime() ? existingUntil : now;
  return new Date(base.getTime() + addMs);
}

import { say, type Message } from "@/i18n/message";
import { ScheduleError } from "@/lib/schedule";
import { errorText } from "./message-error";

const PROBLEMS = {
  time: "errors.scheduleTime",
  sameTime: "errors.scheduleSameTime",
  noDay: "errors.scheduleNeedsDay",
  unknownDay: "errors.scheduleDays",
} as const;

/** What `parseHm` or `assertSchedule` refused, as the API answers it. */
export function scheduleErrorText(error: unknown): Message | string {
  return error instanceof ScheduleError ? say(PROBLEMS[error.problem]) : errorText(error);
}

import { ENGLISH, type Words } from "@/i18n/words";
import type { Group } from "./types";

/**
 * The notice a device shows shortly before a timed block or unblock it made ends, so the person can
 * give it more time. Each client schedules it locally; nothing is sent from the server.
 */

/** How long before the end the notice shows. */
export const PAUSE_ENDING_LEAD_MS = 5 * 60_000;

export type PauseEndingNotice = {
  /** When to show it, in milliseconds since the epoch. */
  at: number;
  title: string;
  body: string;
};

/** The notice for a block ending at `until`, or null when it ends too soon for one. */
export function pauseEndingNotice(group: Pick<Group, "name">, until: number, now: number, { t }: Words = ENGLISH): PauseEndingNotice | null {
  const at = until - PAUSE_ENDING_LEAD_MS;
  if (at <= now) return null;
  return {
    at,
    title: t("groups.endingBlockTitle", { name: group.name, count: PAUSE_ENDING_LEAD_MS / 60_000 }),
    body: t("groups.endingBlockBody"),
  };
}

/** The notice for an unblock (the group's `groupUnblock`) ending at `until`, or null when it ends too soon for one. */
export function allowanceEndingNotice(group: Pick<Group, "name">, until: number, now: number, { t }: Words = ENGLISH): PauseEndingNotice | null {
  const at = until - PAUSE_ENDING_LEAD_MS;
  if (at <= now) return null;
  return {
    at,
    title: t("groups.endingUnblockTitle", { name: group.name, count: PAUSE_ENDING_LEAD_MS / 60_000 }),
    body: t("groups.endingUnblockBody"),
  };
}

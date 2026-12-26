import { ENGLISH } from "@/i18n/english";
import { groupCardStatus } from "@/lib/group-card-status";
import type { Group } from "@/lib/types";
import { loadHousehold } from "./household";
import { listRules } from "./rules";

/** `GET /groups?include=status` and `GET /groups/{id}?include=status`: each group with its card's status, read at one instant. */
export async function withCardStatus<T extends Group>(groups: T[], now = new Date()) {
  const [household, rules] = await Promise.all([loadHousehold(), listRules()]);
  return groups.map((group) => ({ ...group, status: groupCardStatus(group, rules, household.timezone, now, ENGLISH) }));
}

/** Whether the request asks for each group's card status. */
export function wantsCardStatus(request: Request): boolean {
  return new URL(request.url).searchParams.getAll("include").includes("status");
}

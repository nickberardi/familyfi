import { GroupKind, type AppleScreenTimeProfile } from "@prisma/client";
import { z } from "zod";
import {
  MAX_PICK_COUNT,
  MAX_PROFILE_NAME,
  MAX_PROFILES_PER_GROUP,
  MAX_SELECTION_CHARS,
  type ScreenTime,
  type ScreenTimeCounts,
} from "@/lib/screen-time-profiles";
import { prisma } from "./db";
import { builtInRule } from "./rules";
import { ApiError } from "./http";

/*
 * Screen Time profiles (Apple devices): a parent's picks for one child, the rules each follows, and
 * the apps that always stay on. Nothing here reaches the gateway, so no write queues a change; the
 * child's device reads the group's Screen Time the next time it reaches FamilyFi.
 */

const Count = z.number().int().min(0).max(MAX_PICK_COUNT);
const Counts = z.object({ apps: Count, categories: Count, websites: Count }).strict();
/** Apple's encoded pick. Longer than the cap answers 413 (`pickTooLarge`), so the schema takes any length. */
const Selection = z.string().min(1);
const Name = z.string().trim().min(1).max(MAX_PROFILE_NAME);
const Mode = z.enum(["block", "allowOnly"]);
const RuleIds = z.array(z.string().min(1)).max(100);

/** A new profile may bring its first pick, so its apps and its rules are saved together or not at all. */
export const CreateProfileBody = z
  .object({ name: Name, mode: Mode, ruleIds: RuleIds.optional(), selection: Selection.optional(), counts: Counts.optional() })
  .strict()
  .refine((body) => (body.selection === undefined) === (body.counts === undefined));

/** A pick is its value and its counts together, never one without the other. */
export const UpdateProfileBody = z
  .object({ name: Name.optional(), mode: Mode.optional(), ruleIds: RuleIds.optional(), selection: Selection.optional(), counts: Counts.optional() })
  .strict()
  .refine((body) => (body.selection === undefined) === (body.counts === undefined));

export const AlwaysAllowedBody = z.object({ selection: Selection, counts: Counts }).strict();

type Pick = { selection: string; counts: ScreenTimeCounts };

function countsOf(row: { appCount: number; categoryCount: number; websiteCount: number }): ScreenTimeCounts {
  return { apps: row.appCount, categories: row.categoryCount, websites: row.websiteCount };
}

function pickColumns({ selection, counts }: Pick) {
  if (selection.length > MAX_SELECTION_CHARS) throw new ApiError(413, "pick_too_large", "That is too many apps for one pick. Choose fewer, or choose categories.");
  return { selection, appCount: counts.apps, categoryCount: counts.categories, websiteCount: counts.websites };
}

/** Screen Time belongs to a child's family group; any other group reads as not there. */
async function requireFamilyGroup(groupId: string): Promise<void> {
  const group = await prisma().group.findUnique({ where: { id: groupId }, select: { kind: true } });
  if (group?.kind !== GroupKind.family) throw new ApiError(404, "not_found", "Group not found.");
}

async function requireProfile(groupId: string, profileId: string): Promise<AppleScreenTimeProfile> {
  const profile = await prisma().appleScreenTimeProfile.findUnique({ where: { id_groupId: { id: profileId, groupId } } });
  if (!profile) throw new ApiError(404, "not_found", "Profile not found.");
  return profile;
}

/** Every rule a profile follows must cover the child's group. */
async function requireRulesCover(groupId: string, ruleIds: string[]): Promise<string[]> {
  const unique = [...new Set(ruleIds)];
  // The household's own rules only: a built-in rule (Lock DNS, Block countries, a group's own pause) is not one a profile follows.
  const own = unique.filter((id) => builtInRule({ id }) === null);
  const covering = own.length === unique.length ? await prisma().ruleGroup.count({ where: { groupId, ruleId: { in: own }, rule: { systemGroupId: null } } }) : -1;
  if (covering !== unique.length) throw new ApiError(400, "rule_not_on_group", "A profile can only follow rules that cover this family member.");
  return unique;
}

/** A group's profiles in name order and its always-allowed apps; Apple's picks only when asked for. */
export async function readScreenTime(groupId: string, withSelection: boolean): Promise<ScreenTime> {
  await requireFamilyGroup(groupId);
  const [profiles, always] = await Promise.all([
    prisma().appleScreenTimeProfile.findMany({ where: { groupId }, include: { rules: { select: { ruleId: true }, orderBy: { ruleId: "asc" } } }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    prisma().appleScreenTimeAlwaysAllowed.findUnique({ where: { groupId } }),
  ]);
  return {
    profiles: profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      mode: profile.mode,
      counts: countsOf(profile),
      ruleIds: profile.rules.map((rule) => rule.ruleId),
      ...(withSelection ? { selection: profile.selection } : null),
    })),
    alwaysAllowed: always ? { counts: countsOf(always), ...(withSelection ? { selection: always.selection } : null) } : null,
  };
}

export async function createProfile(groupId: string, input: z.infer<typeof CreateProfileBody>): Promise<{ id: string }> {
  await requireFamilyGroup(groupId);
  if ((await prisma().appleScreenTimeProfile.count({ where: { groupId } })) >= MAX_PROFILES_PER_GROUP) {
    throw new ApiError(409, "profile_limit", `A family member can have ${MAX_PROFILES_PER_GROUP} profiles. Delete one to add another.`);
  }
  const ruleIds = await requireRulesCover(groupId, input.ruleIds ?? []);
  const pick = input.selection !== undefined && input.counts ? pickColumns({ selection: input.selection, counts: input.counts }) : undefined;
  return prisma().$transaction(async (tx) => {
    const profile = await tx.appleScreenTimeProfile.create({ data: { groupId, name: input.name, mode: input.mode, ...pick }, select: { id: true } });
    // A rule follows one profile for a child: taking it here takes it from the child's other profile.
    await tx.appleScreenTimeProfileRule.deleteMany({ where: { groupId, ruleId: { in: ruleIds } } });
    await tx.appleScreenTimeProfileRule.createMany({ data: ruleIds.map((ruleId) => ({ groupId, ruleId, profileId: profile.id })) });
    return profile;
  });
}

export async function updateProfile(groupId: string, profileId: string, input: z.infer<typeof UpdateProfileBody>): Promise<void> {
  await requireFamilyGroup(groupId);
  await requireProfile(groupId, profileId);
  const ruleIds = input.ruleIds ? await requireRulesCover(groupId, input.ruleIds) : undefined;
  const pick = input.selection !== undefined && input.counts ? pickColumns({ selection: input.selection, counts: input.counts }) : undefined;
  await prisma().$transaction(async (tx) => {
    await tx.appleScreenTimeProfile.update({ where: { id: profileId }, data: { name: input.name, mode: input.mode, ...pick } });
    if (!ruleIds) return;
    // Its own rules that are no longer ticked, and the ticked ones wherever they were.
    await tx.appleScreenTimeProfileRule.deleteMany({ where: { groupId, OR: [{ profileId }, { ruleId: { in: ruleIds } }] } });
    await tx.appleScreenTimeProfileRule.createMany({ data: ruleIds.map((ruleId) => ({ groupId, ruleId, profileId })) });
  });
}

export async function deleteProfile(groupId: string, profileId: string): Promise<void> {
  await requireFamilyGroup(groupId);
  await requireProfile(groupId, profileId);
  await prisma().appleScreenTimeProfile.delete({ where: { id: profileId } });
}

export async function setAlwaysAllowed(groupId: string, input: z.infer<typeof AlwaysAllowedBody>): Promise<void> {
  await requireFamilyGroup(groupId);
  const columns = pickColumns(input);
  await prisma().appleScreenTimeAlwaysAllowed.upsert({ where: { groupId }, create: { groupId, ...columns }, update: columns });
}

export async function clearAlwaysAllowed(groupId: string): Promise<void> {
  await requireFamilyGroup(groupId);
  await prisma().appleScreenTimeAlwaysAllowed.deleteMany({ where: { groupId } });
}

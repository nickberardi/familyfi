/**
 * Screen Time profiles (Apple devices): a parent's picks for one child, the rules each follows, and
 * the apps that always stay on. A parent writes them; the child's own phone reads them.
 */
import { GroupKind, RuleKind, RuleMode } from "@prisma/client";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { DELETE as clearAlways, PUT as setAlways } from "@/app/api/v1/groups/[id]/screen-time/always-allowed/route";
import { DELETE as removeProfile, PATCH as patchProfile } from "@/app/api/v1/groups/[id]/screen-time/profiles/[profileId]/route";
import { POST as addProfile } from "@/app/api/v1/groups/[id]/screen-time/profiles/route";
import { GET as screenTime } from "@/app/api/v1/groups/[id]/screen-time/route";
import { POST as invite } from "@/app/api/v1/paired/invites/route";
import german from "@/i18n/de/child.json";
import { LOCK_DNS_RULE_ID } from "@/lib/rules";
import { MAX_PROFILES_PER_GROUP, MAX_PROFILE_WEBSITES, MAX_SELECTION_CHARS, type ScreenTime } from "@/lib/screen-time-profiles";
import { prisma } from "@/server/db";
import { exportHousehold, importHousehold } from "@/server/household-export";
import { UNIFI_PLUGIN as FILTER_PLUGIN } from "@/server/plugins/filter/unifi";
import { saveRuleFilterValues } from "@/server/plugin-values";
import { resetDatabase } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, claimInvite, homeRoute, issuedInvite, pairingAdmin, pairingAdminAuth, type Claim } from "../helpers/pairing";

const json = { "content-type": "application/json" };
const PICK = { selection: "QXBwbGUncyBwaWNr", counts: { apps: 6, categories: 2, websites: 1 } };

const at = (id: string) => ({ params: Promise.resolve({ id }) });
const atProfile = (id: string, profileId: string) => ({ params: Promise.resolve({ id, profileId }) });

function send(auth: SessionAuth, method: string, path: string, body?: unknown) {
  return request(path, { method, auth, headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function errorCode(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

async function read(auth: SessionAuth, groupId: string, query = ""): Promise<ScreenTime> {
  const response = await screenTime(request(`/api/v1/groups/${groupId}/screen-time${query}`, { auth }), at(groupId));
  expect(response.status).toBe(200);
  return (await response.json()) as ScreenTime;
}

async function create(auth: SessionAuth, groupId: string, body: Record<string, unknown>) {
  return addProfile(send(auth, "POST", `/api/v1/groups/${groupId}/screen-time/profiles`, body), at(groupId));
}

async function created(auth: SessionAuth, groupId: string, body: Record<string, unknown>): Promise<string> {
  const response = await create(auth, groupId, body);
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

function patch(auth: SessionAuth, groupId: string, profileId: string, body: Record<string, unknown>) {
  return patchProfile(send(auth, "PATCH", `/api/v1/groups/${groupId}/screen-time/profiles/${profileId}`, body), atProfile(groupId, profileId));
}

async function rule(name: string, groupIds: string[]) {
  const made = await prisma().rule.create({ data: { name, kind: RuleKind.filter, mode: RuleMode.always, groups: { create: groupIds.map((groupId) => ({ groupId })) } } });
  await prisma().$transaction((tx) => saveRuleFilterValues(tx, FILTER_PLUGIN, made.id, { FAMILY: true }));
  return made;
}

async function pairMe(admin: SessionAuth, groupId: string, clientType = "me"): Promise<Claim> {
  const made = await invite(send(admin, "POST", "/api/v1/paired/invites", { clientType, displayName: "Their iPhone", endpointId: (await homeRoute()).id, personId: groupId }));
  expect(made.status).toBe(201);
  const claimed = await claimInvite(await issuedInvite(made), "iPhone");
  expect(claimed.status).toBe(200);
  return (await claimed.json()) as Claim;
}

describe("Screen Time profiles", () => {
  let admin: SessionAuth;
  let child: { id: string };

  beforeEach(async () => {
    await resetDatabase();
    admin = await pairingAdminAuth();
    child = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma" } });
  });

  it("starts with no profiles and no always-allowed apps", async () => {
    expect(await read(admin, child.id)).toEqual({ profiles: [], alwaysAllowed: null });
  });

  it("creates a profile, picks its apps, and lists profiles by name with counts and no pick", async () => {
    const homework = await created(admin, child.id, { name: "Homework", mode: "block" });
    await created(admin, child.id, { name: "Bedtime", mode: "allowOnly" });
    const saved = await patch(admin, child.id, homework, PICK);
    expect(saved.status).toBe(204);
    expect(await saved.text()).toBe("");
    expect(await read(admin, child.id)).toEqual({
      profiles: [
        { id: expect.any(String), name: "Bedtime", mode: "allowOnly", counts: { apps: 0, categories: 0, websites: 0 }, ruleIds: [], settings: {} },
        { id: homework, name: "Homework", mode: "block", counts: PICK.counts, ruleIds: [], settings: {} },
      ],
      alwaysAllowed: null,
    });
  });

  it("adds Apple's picks only when asked for them", async () => {
    const homework = await created(admin, child.id, { name: "Homework", mode: "block" });
    await created(admin, child.id, { name: "Bedtime", mode: "block" });
    await patch(admin, child.id, homework, PICK);
    const withPicks = await read(admin, child.id, "?include=selection");
    expect(withPicks.profiles.map((profile) => profile.selection)).toEqual([null, PICK.selection]);
  });

  it("takes a pick only as its value and counts together", async () => {
    const id = await created(admin, child.id, { name: "Homework", mode: "block" });
    expect((await patch(admin, child.id, id, { selection: PICK.selection })).status).toBe(400);
    expect((await patch(admin, child.id, id, { counts: PICK.counts })).status).toBe(400);
    const tooLarge = await patch(admin, child.id, id, { selection: "a".repeat(MAX_SELECTION_CHARS + 1), counts: PICK.counts });
    expect(tooLarge.status).toBe(413);
    expect(await errorCode(tooLarge)).toBe("pick_too_large");
  });

  it("renames a profile and changes what it does without touching its pick", async () => {
    const id = await created(admin, child.id, { name: "Homework", mode: "block" });
    await patch(admin, child.id, id, PICK);
    expect((await patch(admin, child.id, id, { name: "School night", mode: "allowOnly" })).status).toBe(204);
    expect((await read(admin, child.id, "?include=selection")).profiles).toEqual([
      { id, name: "School night", mode: "allowOnly", counts: PICK.counts, ruleIds: [], settings: {}, selection: PICK.selection },
    ]);
  });

  it("follows rules that cover the child, one profile to a rule", async () => {
    const homeworkTime = await rule("Homework time", [child.id]);
    const bedtime = await rule("Bedtime", [child.id]);
    const homework = await created(admin, child.id, { name: "Homework", mode: "block", ruleIds: [homeworkTime.id, bedtime.id] });
    // Ticking Bedtime on another profile moves it there.
    const night = await created(admin, child.id, { name: "Night", mode: "allowOnly", ruleIds: [bedtime.id] });
    const follows = async () => Object.fromEntries((await read(admin, child.id)).profiles.map((profile) => [profile.id, profile.ruleIds]));
    expect(await follows()).toEqual({ [homework]: [homeworkTime.id], [night]: [bedtime.id] });
    // The list a patch sends is the whole list: Homework takes Bedtime back and drops Homework time.
    expect((await patch(admin, child.id, homework, { ruleIds: [bedtime.id] })).status).toBe(204);
    expect(await follows()).toEqual({ [homework]: [bedtime.id], [night]: [] });
  });

  it("refuses a rule that does not cover the child", async () => {
    const other = await prisma().group.create({ data: { kind: GroupKind.family, name: "Noah" } });
    const theirs = await rule("Homework time", [other.id]);
    const refused = await create(admin, child.id, { name: "Homework", mode: "block", ruleIds: [theirs.id] });
    expect(refused.status).toBe(400);
    expect(await errorCode(refused)).toBe("rule_not_on_group");
    const id = await created(admin, child.id, { name: "Homework", mode: "block" });
    expect(await errorCode(await patch(admin, child.id, id, { ruleIds: ["no-such-rule"] }))).toBe("rule_not_on_group");
    // A built-in rule is not one a profile follows, even when it names the child.
    await prisma().rule.upsert({ where: { id: LOCK_DNS_RULE_ID }, update: { groups: { create: [{ groupId: child.id }] } }, create: { id: LOCK_DNS_RULE_ID, name: "Lock DNS", kind: RuleKind.domain, mode: RuleMode.always, groups: { create: [{ groupId: child.id }] } } });
    expect(await errorCode(await patch(admin, child.id, id, { ruleIds: [LOCK_DNS_RULE_ID] }))).toBe("rule_not_on_group");
  });

  it("drops a rule from its profile when the rule goes or stops covering the child", async () => {
    const homeworkTime = await rule("Homework time", [child.id]);
    const bedtime = await rule("Bedtime", [child.id]);
    const id = await created(admin, child.id, { name: "Homework", mode: "block", ruleIds: [homeworkTime.id, bedtime.id] });
    await prisma().rule.delete({ where: { id: homeworkTime.id } });
    await prisma().ruleGroup.delete({ where: { ruleId_groupId: { ruleId: bedtime.id, groupId: child.id } } });
    expect((await read(admin, child.id)).profiles).toMatchObject([{ id, ruleIds: [] }]);
  });

  it("deletes a profile and leaves its rules", async () => {
    const homeworkTime = await rule("Homework time", [child.id]);
    const id = await created(admin, child.id, { name: "Homework", mode: "block", ruleIds: [homeworkTime.id] });
    const gone = await removeProfile(send(admin, "DELETE", `/api/v1/groups/${child.id}/screen-time/profiles/${id}`), atProfile(child.id, id));
    expect(gone.status).toBe(204);
    expect((await read(admin, child.id)).profiles).toEqual([]);
    expect(await prisma().rule.count({ where: { id: homeworkTime.id } })).toBe(1);
    expect((await patch(admin, child.id, id, { name: "Gone" })).status).toBe(404);
  });

  it("never reaches a profile through another child's group", async () => {
    const other = await prisma().group.create({ data: { kind: GroupKind.family, name: "Noah" } });
    const id = await created(admin, child.id, { name: "Homework", mode: "block" });
    expect((await patch(admin, other.id, id, { name: "Theirs" })).status).toBe(404);
    expect((await removeProfile(send(admin, "DELETE", `/api/v1/groups/${other.id}/screen-time/profiles/${id}`), atProfile(other.id, id))).status).toBe(404);
  });

  it("creates a profile with its first pick, and a pick too large makes no profile and moves no rule", async () => {
    const homeworkTime = await rule("Homework time", [child.id]);
    const first = await created(admin, child.id, { name: "Homework", mode: "block", ruleIds: [homeworkTime.id], ...PICK });
    expect((await read(admin, child.id)).profiles).toEqual([{ id: first, name: "Homework", mode: "block", counts: PICK.counts, ruleIds: [homeworkTime.id], settings: {} }]);
    const refused = await create(admin, child.id, { name: "Bedtime", mode: "block", ruleIds: [homeworkTime.id], selection: "x".repeat(MAX_SELECTION_CHARS + 1), counts: PICK.counts });
    expect(refused.status).toBe(413);
    expect((await read(admin, child.id)).profiles).toEqual([{ id: first, name: "Homework", mode: "block", counts: PICK.counts, ruleIds: [homeworkTime.id], settings: {} }]);
    expect((await create(admin, child.id, { name: "Bedtime", mode: "block", selection: PICK.selection })).status).toBe(400);
  });

  it("stops at the most profiles one child can have", async () => {
    for (let index = 0; index < MAX_PROFILES_PER_GROUP; index += 1) await created(admin, child.id, { name: `Profile ${index}`, mode: "block" });
    const refused = await create(admin, child.id, { name: "One more", mode: "block" });
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe("profile_limit");
  });

  it("sets, replaces and removes the always-allowed apps", async () => {
    const path = `/api/v1/groups/${child.id}/screen-time/always-allowed`;
    expect((await setAlways(send(admin, "PUT", path, PICK), at(child.id))).status).toBe(204);
    expect((await read(admin, child.id)).alwaysAllowed).toEqual({ counts: PICK.counts });
    const fewer = { selection: "ZmV3ZXI=", counts: { apps: 4, categories: 0, websites: 0 } };
    await setAlways(send(admin, "PUT", path, fewer), at(child.id));
    expect((await read(admin, child.id, "?include=selection")).alwaysAllowed).toEqual(fewer);
    expect((await setAlways(send(admin, "PUT", path, { selection: fewer.selection }), at(child.id))).status).toBe(400);
    expect((await clearAlways(send(admin, "DELETE", path), at(child.id))).status).toBe(204);
    expect((await read(admin, child.id)).alwaysAllowed).toBeNull();
  });

  it("is for a family group alone", async () => {
    const things = await prisma().group.create({ data: { kind: GroupKind.things, name: "TVs" } });
    expect((await screenTime(request(`/api/v1/groups/${things.id}/screen-time`, { auth: admin }), at(things.id))).status).toBe(404);
    expect((await create(admin, things.id, { name: "Homework", mode: "block" })).status).toBe(404);
    expect((await setAlways(send(admin, "PUT", `/api/v1/groups/${things.id}/screen-time/always-allowed`, PICK), at(things.id))).status).toBe(404);
    expect((await create(admin, "no-such-group", { name: "Homework", mode: "block" })).status).toBe(404);
  });

  it("goes with the child's group", async () => {
    await created(admin, child.id, { name: "Homework", mode: "block" });
    await setAlways(send(admin, "PUT", `/api/v1/groups/${child.id}/screen-time/always-allowed`, PICK), at(child.id));
    await prisma().group.delete({ where: { id: child.id } });
    expect(await prisma().appleScreenTimeProfile.count()).toBe(0);
    expect(await prisma().appleScreenTimeAlwaysAllowed.count()).toBe(0);
  });

  it("lets the child's own phone read its group's, picks included, and nothing else", async () => {
    const other = await prisma().group.create({ data: { kind: GroupKind.family, name: "Noah" } });
    const id = await created(admin, child.id, { name: "Homework", mode: "block" });
    await patch(admin, child.id, id, PICK);
    await created(admin, other.id, { name: "Theirs", mode: "block" });
    const phone = bearer((await pairMe(admin, child.id)).token);
    expect((await read(phone, child.id, "?include=selection")).profiles).toMatchObject([{ id, selection: PICK.selection }]);
    expect((await screenTime(request(`/api/v1/groups/${other.id}/screen-time`, { auth: phone }), at(other.id))).status).toBe(404);
    // A child's phone writes none of it.
    expect((await create(phone, child.id, { name: "Mine", mode: "block" })).status).toBe(403);
    expect((await patch(phone, child.id, id, { name: "Mine" })).status).toBe(403);
    expect((await setAlways(send(phone, "PUT", `/api/v1/groups/${child.id}/screen-time/always-allowed`, PICK), at(child.id))).status).toBe(403);
  });

  describe("settings while a profile is on", () => {
    const SCHOOL = { denyAppInstallation: true, denySiri: true, webFilter: { kind: "only", domains: ["docs.google.com", "khanacademy.org"] } };
    const settingsOf = async (id: string) => (await read(admin, child.id)).profiles.find((profile) => profile.id === id)!.settings;
    const sites = (count: number) => Array.from({ length: count }, (_, index) => `site${index}.example`);

    it("a profile saves its settings", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly" });
      expect(await settingsOf(id)).toEqual({});
      expect((await patch(admin, child.id, id, { settings: SCHOOL })).status).toBe(204);
      expect(await settingsOf(id)).toEqual(SCHOOL);
      const row = await prisma().appleScreenTimeProfile.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ denyAppInstallation: true, denyMultiplayerGaming: false, denyAddingFriends: false, denySiri: true, webFilter: "only", webDomains: ["docs.google.com", "khanacademy.org"] });
    });

    it("POST creates a profile with its settings", async () => {
      const id = await created(admin, child.id, { name: "Bedtime", mode: "block", settings: { denyMultiplayerGaming: true, denyAddingFriends: true, webFilter: { kind: "adult" } } });
      expect(await settingsOf(id)).toEqual({ denyMultiplayerGaming: true, denyAddingFriends: true, webFilter: { kind: "adult" } });
    });

    it("PATCH replaces settings: an omitted flag turns it off", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly", settings: SCHOOL });
      expect((await patch(admin, child.id, id, { settings: { denySiri: true } })).status).toBe(204);
      expect(await settingsOf(id)).toEqual({ denySiri: true });
      // A patch with no settings leaves them as they are.
      expect((await patch(admin, child.id, id, { name: "School day" })).status).toBe(204);
      expect(await settingsOf(id)).toEqual({ denySiri: true });
    });

    it("webDomains over 50 is refused 400", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly" });
      const refused = await patch(admin, child.id, id, { settings: { webFilter: { kind: "only", domains: sites(MAX_PROFILE_WEBSITES + 1) } } });
      expect(refused.status).toBe(400);
      expect(await errorCode(refused)).toBe("invalid_domains");
      expect((await create(admin, child.id, { name: "Too many", mode: "block", settings: { webFilter: { kind: "only", domains: sites(MAX_PROFILE_WEBSITES + 1) } } })).status).toBe(400);
      expect((await patch(admin, child.id, id, { settings: { webFilter: { kind: "only", domains: sites(MAX_PROFILE_WEBSITES) } } })).status).toBe(204);
      expect(await settingsOf(id)).toEqual({ webFilter: { kind: "only", domains: [...sites(MAX_PROFILE_WEBSITES)].sort() } });
    });

    it("only with no domains is refused 400", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly" });
      const refused = await patch(admin, child.id, id, { settings: { webFilter: { kind: "only", domains: [] } } });
      expect(refused.status).toBe(400);
      expect(await errorCode(refused)).toBe("invalid_domains");
      expect((await patch(admin, child.id, id, { settings: { webFilter: { kind: "only" } } })).status).toBe(400);
      expect(await settingsOf(id)).toEqual({});
    });

    it("says why websites are refused in the language asked for", async () => {
      vi.stubEnv("FAMILYFI_MODE", "test"); // offers the drafts
      onTestFinished(() => void vi.unstubAllEnvs());
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly" });
      const refusal = async (domains: string[]) => {
        const asked = request(`/api/v1/groups/${child.id}/screen-time/profiles/${id}`, { method: "PATCH", auth: admin, headers: { ...json, "accept-language": "de" }, body: JSON.stringify({ settings: { webFilter: { kind: "only", domains } } }) });
        return ((await (await patchProfile(asked, atProfile(child.id, id))).json()) as { error: { message: string } }).error.message;
      };
      expect(await refusal([])).toBe(german.profileWebsitesNeeded);
      expect(await refusal(sites(MAX_PROFILE_WEBSITES + 1))).toBe(german.profileWebsitesTooMany_other.replace("{{count}}", String(MAX_PROFILE_WEBSITES)));
    });

    it("domains with a filter other than only is refused 400", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly" });
      expect((await patch(admin, child.id, id, { settings: { webFilter: { kind: "adult", domains: ["khanacademy.org"] } } })).status).toBe(400);
      expect((await patch(admin, child.id, id, { settings: { webFilter: { kind: "off" } } })).status).toBe(400);
      expect((await patch(admin, child.id, id, { settings: { denySiri: false } })).status).toBe(400);
      expect((await patch(admin, child.id, id, { settings: { webDomains: ["khanacademy.org"] } })).status).toBe(400);
      const refused = await patch(admin, child.id, id, { settings: { webFilter: { kind: "only", domains: ["not a site"] } } });
      expect(refused.status).toBe(400);
      expect(await errorCode(refused)).toBe("invalid_domains");
      expect(await settingsOf(id)).toEqual({});
    });

    it("switching away from only clears the stored domains", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly", settings: SCHOOL });
      expect((await patch(admin, child.id, id, { settings: { webFilter: { kind: "adult" } } })).status).toBe(204);
      expect((await prisma().appleScreenTimeProfile.findUniqueOrThrow({ where: { id } })).webDomains).toEqual([]);
      await patch(admin, child.id, id, { settings: SCHOOL });
      expect((await patch(admin, child.id, id, { settings: {} })).status).toBe(204);
      expect(await prisma().appleScreenTimeProfile.findUniqueOrThrow({ where: { id } })).toMatchObject({ webFilter: "off", webDomains: [] });
    });

    it("domains are normalised and de-duplicated before the cap", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly" });
      const domains = [...sites(MAX_PROFILE_WEBSITES), "https://SITE0.example/maths", "*.site1.example", "site2.example."];
      expect((await patch(admin, child.id, id, { settings: { webFilter: { kind: "only", domains } } })).status).toBe(204);
      expect(await settingsOf(id)).toEqual({ webFilter: { kind: "only", domains: [...sites(MAX_PROFILE_WEBSITES)].sort() } });
    });

    it("a settings change changes the ETag", async () => {
      const id = await created(admin, child.id, { name: "School", mode: "allowOnly" });
      const tag = async () => (await screenTime(request(`/api/v1/groups/${child.id}/screen-time`, { auth: admin }), at(child.id))).headers.get("etag");
      const before = await tag();
      await patch(admin, child.id, id, { settings: { denyAppInstallation: true } });
      expect(await tag()).not.toBe(before);
    });
  });

  it("answers 304 to a read that names the current tag", async () => {
    await created(admin, child.id, { name: "Homework", mode: "block" });
    const first = await screenTime(request(`/api/v1/groups/${child.id}/screen-time`, { auth: admin }), at(child.id));
    const etag = first.headers.get("etag")!;
    const again = await screenTime(request(`/api/v1/groups/${child.id}/screen-time`, { auth: admin, headers: { "if-none-match": etag } }), at(child.id));
    expect(again.status).toBe(304);
  });

  it("comes back from a household export, with each rule on one profile", async () => {
    const homeworkTime = await rule("Homework time", [child.id]);
    const id = await created(admin, child.id, { name: "Homework", mode: "block", ruleIds: [homeworkTime.id], settings: { denySiri: true, webFilter: { kind: "only", domains: ["khanacademy.org"] } } });
    await patch(admin, child.id, id, PICK);
    await setAlways(send(admin, "PUT", `/api/v1/groups/${child.id}/screen-time/always-allowed`, PICK), at(child.id));
    const before = await read(admin, child.id, "?include=selection");
    const archive = (await exportHousehold()).archive;
    await prisma().appleScreenTimeProfile.deleteMany();
    await prisma().appleScreenTimeAlwaysAllowed.deleteMany();
    await importHousehold("apply", archive, { accountId: (await pairingAdmin()).id });
    const after = await read(await pairingAdminAuth(), child.id, "?include=selection");
    expect(after.alwaysAllowed).toEqual(before.alwaysAllowed);
    expect(after.profiles.map(({ id: _id, ...profile }) => profile)).toEqual(before.profiles.map(({ id: _id, ...profile }) => profile));
  });
});

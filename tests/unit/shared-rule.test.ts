import { describe, expect, it } from "vitest";
import { dpiAppItem, dpiCategoryItem } from "@/lib/filter-items";
import { ruleSaveBody, validateRuleDraft } from "@/lib/rule-editor";
import { MAX_FILTER_PICKS, MAX_RULE_DOMAINS, MAX_RULE_NAME, MAX_RULE_WINDOWS, MAX_WINDOW_NAME, normalizeDomain } from "@/lib/rules";
import { readSharedRule, sharedRuleDraft, sharedRuleNotice } from "@/lib/shared-rule";
import { RuleCreateBody } from "@/server/rules";
import { CURATED_CATEGORY_CANDIDATES } from "@/server/unifi/curated-categories";
import { DRAFT_LIMITS, createServer, createTools, websiteDomain } from "../../mcp/familyfi-mcp.mjs";
import { ENGLISH } from "@/i18n/english";

const GROUPS = [
  { id: "g1", name: "Sam" },
  { id: "g2", name: "Den TV" },
  { id: "g3", name: "Tablets" },
  { id: "g4", name: "tablets" },
];
const READS: Record<string, unknown> = {
  "/api/v1/settings/household": { household: { timezone: "America/New_York" } },
  "/api/v1/groups": { groups: GROUPS },
  "/api/v1/dpi/categories": { categories: [{ id: 0, name: "Instant messengers" }, { id: 4, name: "Media streaming services" }, { id: 7, name: "Business tools" }], curated: { candidates: CURATED_CATEGORY_CANDIDATES } },
  "/api/v1/dpi/applications": { applications: [{ id: 10, name: "YouTube" }, { id: 11, name: "YouTube Kids" }, { id: 12, name: "Roblox" }] },
};

type Answer = { drafted: boolean; saved?: boolean; link: string; rule: { blocks: string[]; for: string[]; when: string | string[]; timezone: string }; request?: { method: string; path: string; body: unknown }; ask?: { field: string; asked: string; choices: { id: unknown; name: string }[] }[]; next: string };

async function draftRule(args: Record<string, unknown>, { scope = "agent:full", remote = false }: { scope?: string; remote?: boolean | "cloudflare-access" } = {}) {
  const sent: string[] = [];
  const connection = {
    describe: async () => ({ url: "http://10.0.0.2:3000", deviceId: "d", deviceName: "n", scope }),
    request: async (method: string, path: string) => (sent.push(`${method} ${path}`), READS[path]),
  };
  const server = createServer({ connection, tools: createTools(connection, { remote }) });
  const { result } = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "draft_rule", arguments: args } })) as { result: { isError?: boolean; content: { text: string }[] } };
  const text = result.content[0].text;
  return { sent, error: result.isError ? text : null, answer: (result.isError ? null : JSON.parse(text)) as Answer };
}

const encode = (body: unknown) => Buffer.from(JSON.stringify(body)).toString("base64url");
const HOMEWORK = { name: "Homework “très” tôt", groups: ["sam", "g2"], categories: ["video", "Instant messengers"], apps: ["roblox"], websites: ["https://www.Example.com/x"], windows: [{ days: ["Monday", "Sunday"], start: "21:00", end: "07:00" }] };

describe("draft_rule and the editor it opens", () => {
  it("opens the rule editor with exactly the rule the assistant described, which saves as it stands", async () => {
    const { answer, sent } = await draftRule(HOMEWORK);
    expect(answer.rule).toMatchObject({ for: ["Sam", "Den TV"], blocks: ["Video", "Messaging", "Roblox", "www.example.com"], when: ["Sunday, Monday, 21:00 to 07:00 the next day"], timezone: "America/New_York" });
    // It only reads.
    expect(sent.every((call) => call.startsWith("GET "))).toBe(true);

    const link = new URL(answer.link);
    expect(link.origin + link.pathname).toBe("http://10.0.0.2:3000/rules/new");
    const shared = readSharedRule(link.searchParams.get("draft")!)!;
    expect(shared.from).toBe("agent");
    const draft = sharedRuleDraft(shared, GROUPS);
    expect(draft).toMatchObject({
      name: HOMEWORK.name,
      kind: "filter",
      groupIds: ["g1", "g2"],
      mode: "scheduled",
      filterValues: { [dpiCategoryItem(4)]: true, [dpiCategoryItem(0)]: true, [dpiAppItem(12)]: true, BLOCKED_WEBSITES: ["www.example.com"] },
    });
    expect(draft.windows).toMatchObject([{ days: [0, 1], start: "21:00", end: "07:00" }]);
    expect(validateRuleDraft(draft, ENGLISH)).toBeNull();
    // With full access at home, the request it offers makes the same rule.
    expect(answer.request).toMatchObject({ method: "POST", path: "/api/v1/rules" });
    expect(RuleCreateBody.parse(answer.request!.body)).toEqual(RuleCreateBody.parse(JSON.parse(JSON.stringify({ ...ruleSaveBody(draft, null), useGeneratedName: undefined, enabled: undefined }))));
  });

  it("drafts all internet, always on", async () => {
    const { answer } = await draftRule({ name: "Off", groups: ["Sam"], allInternet: true });
    expect(answer.rule).toMatchObject({ blocks: ["All internet"], when: "Always" });
    expect(sharedRuleDraft(readSharedRule(new URL(answer.link).searchParams.get("draft")!)!, GROUPS)).toMatchObject({ kind: "internet", mode: "always", windows: [], filterValues: {} });
    expect(RuleCreateBody.safeParse(answer.request!.body).success).toBe(true);
  });

  it.each([true, "cloudflare-access"] as const)("gives an assistant away from home (%s) the website's page, with the draft after the #, and nothing to save with", async (remote) => {
    const { answer } = await draftRule(HOMEWORK, { scope: "agent:rulesOnly", remote });
    const link = new URL(answer.link);
    expect(link.origin + link.pathname + link.search).toBe("https://getfamilyfi.com/rule/");
    expect(readSharedRule(new URLSearchParams(link.hash.slice(1)).get("draft")!)).toMatchObject({ from: "assistant", groups: ["g1", "g2"] });
    expect(answer.request).toBeUndefined();
    expect((await draftRule(HOMEWORK, { scope: "agent:readOnly" })).answer.request).toBeUndefined();
  });

  it("asks which one when a name isn't exactly one thing, and drafts nothing", async () => {
    const { answer } = await draftRule({ name: "x", groups: ["TABLETS", "Alex"], categories: ["Movies"], apps: ["tube"] });
    expect(answer.drafted).toBe(false);
    expect(answer.link).toBeUndefined();
    expect(answer.ask).toMatchObject([
      { field: "groups", asked: "TABLETS", choices: [{ id: "g3" }, { id: "g4" }] },
      { field: "groups", asked: "Alex", choices: GROUPS.map(({ id }) => ({ id })) },
      { field: "categories", asked: "Movies", choices: [{ name: "Messaging" }, { name: "Video" }, { name: "Business tools" }] },
      { field: "apps", asked: "tube", choices: [{ id: 10, name: "YouTube" }, { id: 11, name: "YouTube Kids" }] },
    ]);
  });

  it("refuses a rule FamilyFi couldn't save", async () => {
    const window = { days: ["Monday"], start: "20:00", end: "21:00" };
    const rule = { name: "x", groups: ["Sam"], allInternet: true };
    const wrong: [Record<string, unknown>, RegExp][] = [
      [{ ...rule, name: " " }, /name must have/],
      [{ ...rule, groups: [] }, /who the rule is for/],
      [{ ...rule, apps: ["Roblox"] }, /allInternet already blocks everything/],
      [{ name: "x", groups: ["Sam"] }, /Say what the rule blocks/],
      [{ name: "x", groups: ["Sam"], websites: ["not a site"] }, /not a website domain/],
      [{ ...rule, windows: [{ ...window, days: ["weekday"] }] }, /days must be/],
      [{ ...rule, windows: [{ ...window, end: "9pm" }] }, /HH:MM/],
      [{ ...rule, windows: [{ ...window, end: "20:00" }] }, /same time/],
      [{ ...rule, windows: [{ ...window, repeat: 2 }] }, /takes no repeat/],
      [{ ...rule, windows: Array(MAX_RULE_WINDOWS + 1).fill(window) }, /at most 12 windows/],
    ];
    for (const [args, says] of wrong) expect((await draftRule(args)).error).toMatch(says);
  });

  it("holds a draft to the editor's own limits and websites", () => {
    expect(DRAFT_LIMITS).toEqual({ name: MAX_RULE_NAME, windowName: MAX_WINDOW_NAME, windows: MAX_RULE_WINDOWS, picks: MAX_FILTER_PICKS, websites: MAX_RULE_DOMAINS });
    for (const site of ["https://www.TikTok.com/foryou", "*.a.com", "a.com:8080", "a.com.", " A.org ", "localhost", "not a site", "", "a..com", "-a.com"]) expect(websiteDomain(site)).toBe(normalizeDomain(site));
  });
});

describe("a shared draft from a link", () => {
  const DRAFT = { version: 1, from: "assistant", name: "Games", kind: "filter", groups: ["g1"], categories: [8], windows: [] };

  it("reads nothing from a link that isn't whole and well formed", () => {
    expect(readSharedRule(encode(DRAFT))).toMatchObject({ name: "Games", groups: ["g1"], categories: [8], apps: [], websites: [] });
    const wrong: unknown[] = [
      null, [], 7, { ...DRAFT, version: 2 }, { ...DRAFT, name: "" }, { ...DRAFT, name: "x".repeat(61) }, { ...DRAFT, groups: [] }, { ...DRAFT, groups: [{}] }, { ...DRAFT, kind: "other" },
      { ...DRAFT, kind: "internet" }, { ...DRAFT, categories: [] }, { ...DRAFT, categories: ["8"] }, { ...DRAFT, categories: [-1] }, { ...DRAFT, apps: Array(101).fill(1) },
      { ...DRAFT, websites: ["nope"] }, { ...DRAFT, windows: [null] }, { ...DRAFT, windows: [{ days: [7], start: "20:00", end: "21:00" }] },
      { ...DRAFT, windows: [{ days: [], start: "20:00", end: "21:00" }] }, { ...DRAFT, windows: [{ days: [1], start: "25:00", end: "21:00" }] },
    ];
    for (const body of wrong) expect(readSharedRule(encode(body)), JSON.stringify(body)).toBeNull();
    for (const value of [undefined, "", "!!", encode(DRAFT).slice(0, -6), [encode(DRAFT)]]) expect(readSharedRule(value)).toBeNull();
  });

  it("names where it came from only when FamilyFi knows the source", () => {
    const body = (from: unknown) => {
      const shared = readSharedRule(encode({ ...DRAFT, from }))!;
      return sharedRuleNotice(shared, sharedRuleDraft(shared, GROUPS), GROUPS, ENGLISH);
    };
    expect(body("assistant")).toEqual({ tone: "info", title: "A draft rule was shared with you", body: "It came from your AI assistant. Look it over, change anything you like, then save it." });
    expect(body("agent").body).toMatch(/^It came from your AI agent\./);
    for (const from of ["Your bank", "constructor", undefined]) expect(body(from).body).toBe("Look it over, change anything you like, then save it.");
  });

  it("asks who it is for when it names a group this household doesn't have, until one is picked", () => {
    const shared = readSharedRule(encode({ ...DRAFT, groups: ["g1", "gone"] }))!;
    const draft = sharedRuleDraft(shared, GROUPS);
    expect(draft.groupIds).toEqual([]);
    expect(validateRuleDraft(draft, ENGLISH)).not.toBeNull();
    expect(sharedRuleNotice(shared, draft, GROUPS, ENGLISH)).toMatchObject({ tone: "warning", title: "Who is this draft rule for?" });
    expect(sharedRuleNotice(shared, { ...draft, groupIds: ["g1"] }, GROUPS, ENGLISH).tone).toBe("info");
  });
});

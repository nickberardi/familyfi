/** An answer's text follows the request's `Accept-Language`, on that language's clock; saved text stays English. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getGroup } from "@/app/api/v1/groups/[id]/route";
import { GET as listGroups } from "@/app/api/v1/groups/route";
import { GET as getHealth } from "@/app/api/v1/health/route";
import { POST as mcp } from "@/app/api/v1/mcp/route";
import { POST as createRule } from "@/app/api/v1/rules/route";
import { GET as getSync } from "@/app/api/v1/sync/route";
import { GET as listCategories } from "@/app/api/v1/upstream/categories/route";
import { GET as getResolver } from "@/app/api/v1/upstream/resolver/route";
import { prisma } from "@/server/db";
import { ensureUpstreamCategories } from "@/server/upstream-seed";
import { createFamilyGroup, resetDatabase } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { pairingAdminAuth } from "../helpers/pairing";

let auth: SessionAuth;
const ask = (path: string, language?: string, headers: Record<string, string> = {}) =>
  request(path, { auth, headers: { ...headers, ...(language ? { "accept-language": language } : {}) } });

describe("answers in the request's language", () => {
  beforeEach(async () => {
    // German is still a draft, offered outside production.
    vi.stubEnv("FAMILYFI_MODE", "test");
    // A Friday, 15:00 in New York.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T20:00:00Z") });
    await resetDatabase();
    await prisma().household.update({ where: { id: "default" }, data: { timezone: "America/New_York" } });
    auth = await pairingAdminAuth();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("writes a group's status line on the request's clock, in the list and alone", async () => {
    const group = await createFamilyGroup("Betsy");
    const body = { name: "Evening", kind: "internet", groupIds: [group.id], mode: "scheduled", windows: [{ name: "Evening", days: [0, 1, 2, 3, 4, 5, 6], start: "14:00", end: "20:00" }] };
    const created = await createRule(request("/api/v1/rules", { method: "POST", auth, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect(created.status).toBe(201);
    const line = async (language?: string) => {
      const list = (await (await listGroups(ask("/api/v1/groups?include=status", language))).json()) as { groups: { id: string; status: { line: string } }[] };
      const one = (await (await getGroup(ask(`/api/v1/groups/${group.id}?include=status`, language), { params: Promise.resolve({ id: group.id }) })).json()) as { group: { status: { line: string } } };
      const found = list.groups.find((item) => item.id === group.id)!.status.line;
      expect(one.group.status.line).toBe(found);
      return found;
    };
    const plain = await line();
    expect(plain).toContain("8:00 PM");
    expect(await line("en-US")).toBe(plain);
    expect(await line("en-GB")).toContain("20:00");
    expect(await line("de")).toContain("20:00");
  });

  it("answers two overlapping requests each in its own language", async () => {
    await ensureUpstreamCategories();
    const costs = async (language: string) => ((await (await listCategories(ask("/api/v1/upstream/categories", language))).json()) as { categories: { costNote: string }[] }).categories.map((category) => category.costNote);
    const [german, english] = [await costs("de"), await costs("en")];
    expect(german).not.toEqual(english);
    expect(await Promise.all([costs("de"), costs("en"), costs("de")])).toEqual([german, english, german]);
  });

  it("never answers 304 to a tag another language's body had", async () => {
    await createFamilyGroup("Betsy");
    const german = await listGroups(ask("/api/v1/groups?include=status", "de"));
    expect(german.headers.get("content-language")).toBe("de");
    const tag = german.headers.get("etag")!;
    // Both bodies hold a line; the tag is the written body's, so only the same text matches it.
    const same = await listGroups(ask("/api/v1/groups?include=status", "de", { "if-none-match": tag }));
    expect(same.status).toBe(304);
    expect(same.headers.get("content-language")).toBe("de");
    const group = await prisma().group.findFirstOrThrow({ where: { name: "Betsy" } });
    await prisma().rule.create({ data: { name: "Evening", kind: "internet", mode: "scheduled", groups: { create: { groupId: group.id } }, windows: { create: { name: "Evening", days: [0, 1, 2, 3, 4, 5, 6], start: "14:00", end: "20:00", position: 0 } } } });
    const evening = (await listGroups(ask("/api/v1/groups?include=status", "de"))).headers.get("etag")!;
    expect((await listGroups(ask("/api/v1/groups?include=status", "en", { "if-none-match": evening }))).status).toBe(200);
    expect((await listGroups(ask("/api/v1/groups?include=status", "de", { "if-none-match": evening }))).status).toBe(304);
  });

  it("names the language on every read whose text follows it, refusals included", async () => {
    await ensureUpstreamCategories();
    for (const [path, handler] of [["/api/v1/sync", getSync], ["/api/v1/upstream/categories", listCategories], ["/api/v1/upstream/resolver", getResolver], ["/api/v1/health?gateway=true", getHealth]] as const) {
      const response = await handler(ask(path, "de-AT"));
      expect(response.status, path).toBe(200);
      expect(response.headers.get("content-language"), path).toBe("de-AT");
      expect(response.headers.get("vary"), path).toContain("Accept-Language");
    }
    const refused = await getSync(request("/api/v1/sync", { headers: { "accept-language": "de" } }));
    expect(refused.status).toBe(401);
    expect(refused.headers.get("content-language")).toBe("de");
    // Health without the gateway holds none of that text.
    expect((await getHealth(ask("/api/v1/health", "de"))).headers.has("content-language")).toBe(false);
  });

  it("saves what it finds about the resolver in English, whoever asks", async () => {
    const resolver = async (language?: string) => ((await (await getResolver(ask("/api/v1/upstream/resolver", language))).json()) as { resolver: { reason: string } }).resolver.reason;
    expect(await resolver("de")).toBe("Die Netzwerkeinstellungen von UniFi konnten nicht gelesen werden.");
    const saved = await prisma().household.findUniqueOrThrow({ where: { id: "default" }, select: { upstreamResolverSnapshot: true } });
    expect(saved.upstreamResolverSnapshot).toEqual({ source: "unknown", url: null, networks: [], reason: "Could not read UniFi network settings." });
  });

  it("answers an assistant in English, with neither header", async () => {
    const response = await mcp(request("/api/v1/mcp", { method: "POST", auth, headers: { "accept-language": "de", "content-type": "application/json" }, body: "{}" }));
    expect(response.status).toBe(401);
    expect(response.headers.has("content-language")).toBe(false);
    expect(response.headers.get("vary") ?? "").not.toContain("Accept-Language");
  });
});

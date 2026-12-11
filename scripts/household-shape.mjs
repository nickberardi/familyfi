#!/usr/bin/env node
// Writes the shape of a household's rules, with nothing that names the household, for
// tests/fixtures/plugin-upgrade. It only reads. Run it on a copy of a database, and read the
// output before committing it:
//
//   DATABASE_URL=postgres://… node scripts/household-shape.mjs tests/fixtures/plugin-upgrade/shape-2.json
import { writeFileSync } from "node:fs";
import pg from "pg";

const [output] = process.argv.slice(2);
if (!process.env.DATABASE_URL || !output) {
  console.error("Usage: DATABASE_URL=… node scripts/household-shape.mjs <output.json>");
  process.exit(1);
}

const CURATED_SLOTS = ["video", "social", "gaming", "vpn", "messaging"];
const BUILT_IN = ["quarantine", "dns", "countries"];

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query("SET default_transaction_read_only = on");
const rows = async (sql, values = []) => (await client.query(sql, values)).rows;

/** Hands out "prefix-1", "prefix-2", … in the order ids are first seen. */
function ordinals(prefix) {
  const seen = new Map();
  return (id) => {
    if (!seen.has(id)) seen.set(id, `${prefix}-${seen.size + 1}`);
    return seen.get(id);
  };
}
const padded = (start, length) => (start.length >= length ? start : start + "x".repeat(length - start.length));
const active = (on, until) => Boolean(on) && (until === null || new Date(until) > new Date());

const groupId = ordinals("group");
const ruleId = ordinals("rule");
const windowId = ordinals("window");
const sites = new Map();
const site = (domain) => {
  if (!sites.has(domain)) sites.set(domain, `site${sites.size + 1}.example`);
  return sites.get(domain);
};

const groups = (await rows(`SELECT "id", "kind" FROM "Group" ORDER BY "createdAt", "id"`)).map((group) => ({
  id: groupId(group.id),
  kind: group.kind,
}));

const deviceRows = await rows(
  `SELECT "groupId", "zoneId" FROM "Device" WHERE "assignment" = 'assigned' AND "groupId" IS NOT NULL ORDER BY "groupId", "mac"`,
);
// The zone with the most devices is 1, and every other zone is 2.
const zoneCounts = new Map();
for (const device of deviceRows) if (device.zoneId) zoneCounts.set(device.zoneId, (zoneCounts.get(device.zoneId) ?? 0) + 1);
const mainZone = [...zoneCounts].sort((a, b) => b[1] - a[1])[0]?.[0];
const devices = deviceRows.map((device, index) => ({
  mac: `02:00:00:00:${String(Math.floor((index + 1) / 100)).padStart(2, "0")}:${String((index + 1) % 100).padStart(2, "0")}`,
  groupId: groupId(device.groupId),
  zone: device.zoneId === null ? null : device.zoneId === mainZone ? 1 : 2,
}));

const categoryWebsites = {};
for (const row of await rows(
  `SELECT c."slug", count(*)::int AS "count" FROM "UpstreamDomain" d JOIN "UpstreamCategory" c ON c."id" = d."categoryId"
   WHERE d."blocked" AND d."removedAt" IS NULL AND d."source" = 'user' AND c."source" = 'seed' AND c."slug" = ANY($1) GROUP BY c."slug" ORDER BY c."slug"`,
  [CURATED_SLOTS],
)) {
  categoryWebsites[row.slug] = row.count;
}

const rules = [];
for (const rule of await rows(
  `SELECT * FROM "Rule" WHERE "id" <> ALL($1) AND "systemGroupId" IS NULL AND "kind" <> 'filter' ORDER BY "createdAt", "id"`,
  [BUILT_IN],
)) {
  const covered = await rows(`SELECT "groupId", "pauseActive", "pauseUntil" FROM "RuleGroup" WHERE "ruleId" = $1 ORDER BY "groupId"`, [rule.id]);
  const windows = await rows(`SELECT * FROM "RuleWindow" WHERE "ruleId" = $1 ORDER BY "position"`, [rule.id]);
  const id = ruleId(rule.id);
  rules.push({
    id,
    name: padded(`Rule ${id.slice("rule-".length)}`, rule.name.length),
    useGeneratedName: rule.useGeneratedName,
    kind: rule.kind,
    scope: rule.scope,
    enabled: rule.enabled,
    paused: active(rule.pauseActive, rule.pauseUntil),
    groupIds: covered.map((row) => groupId(row.groupId)),
    liftedGroupIds: covered.filter((row) => active(row.pauseActive, row.pauseUntil)).map((row) => groupId(row.groupId)),
    networks: rule.networkIds.length > 0 ? 1 : 0,
    targetIds: rule.targetIds,
    domains: rule.domains.map(site),
    mode: rule.mode,
    windows: windows.map((window) => ({
      id: windowId(window.id),
      name: window.name === "" ? "" : padded("W", window.name.length),
      days: window.days,
      start: window.start,
      end: window.end,
    })),
  });
}

await client.end();
writeFileSync(output, JSON.stringify({ groups, devices, categoryWebsites, rules }, null, 2) + "\n");
console.log(`Wrote ${groups.length} groups, ${devices.length} devices and ${rules.length} rules to ${output}.`);

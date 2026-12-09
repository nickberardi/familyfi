/**
 * UniFi health (issue 618): what a sync pass learns about the gateway itself, as the gateway's own
 * provider words it: the content-filter tier it reads, the console changes it notices on a policy,
 * and how a gateway failure reads to the household. Checkup's wording is unchanged (issue 618,
 * decision 8); this module only moves where sync reaches it from.
 */

import type { Prisma } from "@prisma/client";
import {
  CHECK_KIND,
  checkupCopy,
  gatewayDriftFindings,
  knownCheck,
  updateFindings,
  type CheckupDetails,
  type CheckupDrift,
  type CheckupDriftChange,
  type CheckupResult,
} from "@/lib/checkup";
import { QUARANTINE_RULE_ID } from "@/lib/rules";
import type { UpdateCheck } from "@/lib/types";
import { prisma } from "@/server/db";
import { normalizeMac } from "@/server/mac";
import type { HealthFinding, HealthProvider } from "@/server/plugins/interface";
import { readGatewayTier } from "@/server/unifi/content-filter-tier";
import { gatewayDrift, type GatewayDriftChange } from "@/server/unifi/drift";
import { UnifiHttpError } from "@/server/unifi/errors";
import { appPolicyRecords, quarantineFilter, rulePolicyRecords } from "./records";
import { syncErrorText } from "@/server/unifi/explain";

export { gatewayDrift, readGatewayTier, syncErrorText };

/** The gateway answered that the object is not there. */
export function goneOnGateway(error: unknown): boolean {
  return error instanceof UnifiHttpError && error.status === 404;
}

/** The gateway refused the request, so it is known to have changed nothing. */
export function refusedByGateway(error: unknown): boolean {
  return error instanceof UnifiHttpError && error.status >= 400 && error.status < 500;
}

/** How long a changed-in-UniFi note stays after sync last found the change. */
export const DRIFT_NOTE_MS = 7 * 24 * 60 * 60_000;

/** FamilyFi's policies someone changed in the UniFi console lately, as sync recorded them. */
export async function readDrift(now = new Date()): Promise<CheckupDrift[]> {
  const where = { driftSeenAt: { gte: new Date(now.getTime() - DRIFT_NOTE_MS) } };
  const [appPolicies, rulePolicies] = await Promise.all([
    // Quarantine's policies are the only ones FamilyFi plans as app policies.
    appPolicyRecords(undefined, { ...where, ...quarantineFilter() }),
    rulePolicyRecords(undefined, where).then(async (rows) => {
      const rules = await prisma().rule.findMany({
        where: { id: { in: rows.map((row) => row.ruleId) } },
        select: { id: true, name: true, systemGroup: { select: { id: true, name: true, kind: true } } },
      });
      const byId = new Map(rules.map((rule) => [rule.id, rule]));
      return rows.flatMap((row) => (byId.has(row.ruleId) ? [{ ...row, rule: byId.get(row.ruleId)! }] : []));
    }),
  ]);
  if (!appPolicies.length && !rulePolicies.length) return [];
  const names = new Map((await prisma().device.findMany({ select: { mac: true, hostname: true, name: true } })).map((device) => [normalizeMac(device.mac), device.name?.trim() || device.hostname?.trim() || device.mac]));
  const named = (macs: string[]) => macs.map((mac) => names.get(normalizeMac(mac)) ?? mac).sort((a, b) => a.localeCompare(b));
  const drift = (row: { gatewayDrift: Prisma.JsonValue; driftSeenAt: Date | null; lastError: string | null }) => ({
    changes: (row.gatewayDrift as GatewayDriftChange[]).map((change): CheckupDriftChange =>
      change.field === "devices" ? { field: "devices", familyfi: named(change.familyfi), gateway: named(change.gateway) } : change,
    ),
    seenAt: row.driftSeenAt!.toISOString(),
    putBack: row.lastError === null,
  });
  return [
    ...appPolicies.map((row) => ({ rule: { id: QUARANTINE_RULE_ID, name: "Quarantine" }, ...drift(row) })),
    ...rulePolicies.map((row) => ({
      rule: { id: row.rule.id, name: row.rule.name },
      ...(row.rule.systemGroup ? { group: row.rule.systemGroup } : {}),
      ...drift(row),
    })),
  ];
}

/**
 * A Checkup finding as a health finding (issue 620 PR8b): `code` is the check, `text` and `fix` are
 * Checkup's own words for it, so nothing a household reads changes. `key`, `subject` and `details`
 * carry what Checkup stores, so `checkupResult` gives back exactly the finding it was made from.
 */
export function healthFinding(result: CheckupResult): HealthFinding {
  const copy = checkupCopy(result);
  return {
    code: result.check,
    severity: CHECK_KIND[result.check] === "problem" ? "warning" : "info",
    text: copy.title,
    ...(copy.fix.length ? { fix: copy.fix.join("\n") } : {}),
    key: result.key,
    subject: result.subject,
    details: result.details,
  };
}

/** The Checkup finding a health finding stands for. */
export function checkupResult(finding: HealthFinding): CheckupResult {
  if (!knownCheck(finding.code)) throw new Error(`Checkup has no check ${finding.code}.`);
  return { key: finding.key ?? finding.code, check: finding.code, details: (finding.details ?? {}) as CheckupDetails, subject: finding.subject ?? "" };
}

/**
 * A newer FamilyFi release as health findings: none when there is none, null when the update check
 * could not answer (Checkup then leaves its row as it was).
 */
export function updateHealthFindings(update: UpdateCheck | null | undefined): HealthFinding[] | null {
  return updateFindings(update)?.map(healthFinding) ?? null;
}

/** UniFi's health provider: the gateway's console changes to FamilyFi's policies, as Checkup tells them. */
export const unifiHealth: HealthProvider & { driftFindings(now?: Date): Promise<HealthFinding[]> } = {
  async status() {
    return { kind: "ok" };
  },
  async driftFindings(now = new Date()) {
    return gatewayDriftFindings(await readDrift(now)).map(healthFinding);
  },
  findings() {
    return unifiHealth.driftFindings();
  },
};

/**
 * What the household's setup can enforce (issue 618, declared limits), and which of a rule's needs it
 * can't. The server works the limits out from its providers' declarations (`src/server/plugins/limits.ts`)
 * and sends them with the catalog read; the rule editor and the server read a rule against them the
 * same way, here. A rule's status is all-or-nothing: one refusal makes the whole rule unenforceable.
 * A group rule is never widened to the network.
 */

import { WORKAROUNDS_PICK } from "./filter-rules";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID, PROTECTIONS_RULE_ID, QUARANTINE_RULE_ID } from "./rules";

/** The capabilities a rule leans on. */
export type LimitCapability = "network_blocking" | "content_filtering";

/**
 * What a rule may need: an entry kind (`entry:<kind>`, with `:block` or `:allow` for name entries), a
 * target (`target:group`, `target:network`), or DNS per group (`dns:group`).
 */
export type LimitSubject =
  | "entry:everything"
  | "entry:address"
  | "entry:country"
  | "entry:port"
  | "entry:catalog:block"
  | "entry:domain:block"
  | "entry:domain:allow"
  | "target:group"
  | "target:network"
  | "dns:group";

/** Why the setup can't do something: a code a client may act on, and the sentence a person reads. */
export type LimitRefusal = { code: string; text: string };

/** One thing one capability can or can't do: `refusal` is null when it can. */
export type SetupLimit = { capability: LimitCapability; subject: LimitSubject; refusal: LimitRefusal | null };

/** What of a rule the limits read. */
export type LimitedRule = {
  kind: string;
  scope: string;
  picks?: readonly string[];
  sitesDeny?: readonly string[];
  sitesAllow?: readonly string[];
  builtIn?: string | null;
};

type Need = { capability: LimitCapability; subject: LimitSubject };

/** What a rule needs from the setup, by what it compiles to (`src/server/entries/compile.ts`). */
export function ruleNeeds(rule: LimitedRule): Need[] {
  // Quarantine and Lock DNS are FamilyFi's own and never edited.
  if (rule.builtIn === "quarantine" || rule.builtIn === "dns") return [];
  const target: LimitSubject = rule.scope === "network" ? "target:network" : "target:group";
  const network = (subject: LimitSubject): Need[] => [
    { capability: "network_blocking", subject },
    { capability: "network_blocking", subject: target },
  ];
  const content = (subject: LimitSubject): Need[] => [
    { capability: "content_filtering", subject },
    { capability: "content_filtering", subject: target },
  ];
  if (rule.builtIn === "countries") return network("entry:country");
  if (rule.kind === "internet") return network("entry:everything");
  if (rule.kind === "filter") {
    const picks = rule.picks ?? [];
    return [
      ...(picks.includes(WORKAROUNDS_PICK) ? network("entry:port") : []),
      ...(picks.some((pick) => pick !== WORKAROUNDS_PICK) ? content("entry:catalog:block") : []),
      ...(rule.sitesDeny?.length ? content("entry:domain:block") : []),
      ...(rule.sitesAllow?.length ? content("entry:domain:allow") : []),
    ];
  }
  // Category, app and website rules (v1) are the UniFi firewall's own policies: only where they apply is asked.
  return [{ capability: "network_blocking", subject: target }];
}

/**
 * Why the setup can't enforce `rule`, once each; empty when it can. A need the limits don't name is
 * taken as supported: FamilyFi refuses only what it knows the setup can't do.
 */
export function ruleRefusals(rule: LimitedRule, limits: readonly SetupLimit[]): LimitRefusal[] {
  const refusals: LimitRefusal[] = [];
  for (const need of ruleNeeds(rule)) {
    const refusal = limits.find((limit) => limit.capability === need.capability && limit.subject === need.subject)?.refusal;
    if (refusal && !refusals.some((seen) => seen.code === refusal.code && seen.text === refusal.text)) refusals.push(refusal);
  }
  return refusals;
}

const BUILT_IN: Record<string, string> = { [QUARANTINE_RULE_ID]: "quarantine", [LOCK_DNS_RULE_ID]: "dns", [COUNTRIES_RULE_ID]: "countries", [PROTECTIONS_RULE_ID]: "protections" };

/** A stored rule's flag: `enforceable`, and when it isn't, `unenforceableReasons`. Its built-in is read from its id. */
export function ruleEnforceability(rule: Omit<LimitedRule, "builtIn"> & { id: string }, limits: readonly SetupLimit[]): { enforceable: boolean; unenforceableReasons?: LimitRefusal[] } {
  const reasons = ruleRefusals({ ...rule, builtIn: BUILT_IN[rule.id] ?? null }, limits);
  return reasons.length ? { enforceable: false, unenforceableReasons: reasons } : { enforceable: true };
}

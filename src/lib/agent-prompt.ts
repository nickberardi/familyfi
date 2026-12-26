import type { PlainKey, Words } from "@/i18n/words";
import type { AgentScope } from "./client-type";
import type { PairedScope } from "./types";

/** What the adult pastes into an agent: where the guide is, and the single-use code it connects with. */
export function agentPrompt(origin: string, pairingCode: string): string {
  return `Read ${origin}/agents.md and follow it to connect to my FamilyFi. My pairing code is ${pairingCode}`; // not shown: an agent reads it, in English
}

/**
 * What a pairing code says to an AI assistant, which connects from the internet through its connector:
 * only the code, since the guide the prompt names is on the home network, out of its reach.
 */
export function assistantMessage(pairingCode: string): string {
  return `Connect to FamilyFi with pairing code ${pairingCode}`; // not shown: an agent reads it, in English
}

/** Where an agent runs: an AI assistant in its maker's cloud, or an app on a computer at home. */
export type AgentPlace = "assistant" | "home";

export function agentPlaces({ t }: Words): readonly { value: AgentPlace; label: string; detail: string }[] {
  return [
    { value: "assistant", label: t("connect.agentPlaceAssistant"), detail: t("connect.agentPlaceAssistantDetail") },
    { value: "home", label: t("connect.agentPlaceHome"), detail: t("connect.agentPlaceHomeDetail") },
  ];
}

/** The scopes an adult may give an agent. */
const AGENT_SCOPES = [
  { value: "agent:full", label: "connect.accessFull", detail: "connect.agentFullDetail" },
  { value: "agent:rulesOnly", label: "connect.accessRulesOnly", detail: "connect.agentRulesOnlyDetail" },
  { value: "agent:readOnly", label: "connect.accessReadOnly", detail: "connect.agentReadOnlyDetail" },
] as const satisfies readonly { value: AgentScope; label: PlainKey; detail: PlainKey }[];

/** The scopes an agent may have where it runs: Full access works on the home network only. */
export function agentScopesFor(place: AgentPlace, { t }: Words): { value: AgentScope; label: string; detail: string }[] {
  return AGENT_SCOPES.filter((option) => place === "home" || option.value !== "agent:full").map(({ value, label, detail }) => ({ value, label: t(label), detail: t(detail) }));
}

/** What a scope lets a device do, the same for an app, an agent and Home Assistant. */
const SCOPE_ACCESS = new Map<string, string>([
  ["app:full", "full"],
  ["agent:full", "full"],
  ["home-assistant:full", "full"],
  ["app:rulesOnly", "rulesOnly"],
  ["agent:rulesOnly", "rulesOnly"],
  ["agent:readOnly", "readOnly"],
  ["me:askOnly", "askOnly"],
]);
const ACCESS_LABEL = new Map<string, PlainKey>([
  ["full", "connect.accessFull"],
  ["rulesOnly", "connect.accessRulesOnly"],
  ["readOnly", "connect.accessReadOnly"],
  ["askOnly", "connect.accessAsksOnly"],
]);

/** What a scope lets a device do; a scope this client does not know, from a newer server, is itself. */
export function accessOf(scope: PairedScope): string {
  return SCOPE_ACCESS.get(scope) ?? scope;
}

/** An access's name; one with none is shown as sent. */
export function accessLabel(access: string, { t }: Words): string {
  const label = ACCESS_LABEL.get(access);
  return label ? t(label) : access;
}

/** A scope's name; one this client does not know, from a newer server, is shown as sent. */
export function scopeLabel(scope: PairedScope, words: Words): string {
  return accessLabel(accessOf(scope), words);
}

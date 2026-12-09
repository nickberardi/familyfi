import type { AgentScope } from "./client-type";
import type { PairedScope } from "./types";

/** What the adult pastes into an agent: where the guide is, and the single-use code it connects with. */
export function agentPrompt(origin: string, pairingCode: string): string {
  return `Read ${origin}/agents.md and follow it to connect to my FamilyFi. My pairing code is ${pairingCode}`;
}

/**
 * What a pairing code says to an AI assistant, which connects from the internet through its connector:
 * only the code, since the guide the prompt names is on the home network, out of its reach.
 */
export function assistantMessage(pairingCode: string): string {
  return `Connect to FamilyFi with pairing code ${pairingCode}`;
}

/** Where an agent runs: an AI assistant in its maker's cloud, or an app on a computer at home. */
export type AgentPlace = "assistant" | "home";

export const AGENT_PLACES: readonly { value: AgentPlace; label: string; detail: string }[] = [
  { value: "assistant", label: "AI assistant", detail: "Claude, ChatGPT or Grok, from anywhere." },
  { value: "home", label: "Home computer", detail: "An app on a computer on your home network, such as Claude Desktop or Codex." },
];

/** The scopes an adult may give an agent. */
export const AGENT_SCOPES: readonly { value: AgentScope; label: string; detail: string }[] = [
  { value: "agent:full", label: "Full access", detail: "Read the household, and change groups, rules, pauses, allowances and device assignment." },
  { value: "agent:rulesOnly", label: "Rules only", detail: "Read the household, block, unblock and pause, and allow or switch rules. It cannot add, edit or delete groups or rules, or move devices." },
  { value: "agent:readOnly", label: "Read only", detail: "Read groups, rules, devices and sync status. It cannot change anything." },
];

/** The scopes an agent may have where it runs: Full access works on the home network only. */
export function agentScopesFor(place: AgentPlace) {
  return place === "home" ? AGENT_SCOPES : AGENT_SCOPES.filter((option) => option.value !== "agent:full");
}

const SCOPE_LABELS: Record<string, string> = { "app:full": "Full access", "agent:full": "Full access", "app:rulesOnly": "Rules only", "agent:rulesOnly": "Rules only", "agent:readOnly": "Read only", "me:askOnly": "Asks only", "home-assistant:full": "Full access" };

/** A scope's name; one this client does not know, from a newer server, is shown as sent. */
export function scopeLabel(scope: PairedScope): string {
  return SCOPE_LABELS[scope] ?? scope;
}

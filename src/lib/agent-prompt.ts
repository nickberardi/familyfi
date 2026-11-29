import type { AgentScope } from "./client-type";
import type { PairedScope } from "./types";

/** What the adult pastes into an agent: where the guide is, and the single-use code it connects with. */
export function agentPrompt(origin: string, pairingCode: string): string {
  return `Read ${origin}/agents.md and follow it to connect to my FamilyFi. My pairing code is ${pairingCode}`;
}

/** The scopes an adult may give an agent. */
export const AGENT_SCOPES: readonly { value: AgentScope; label: string; detail: string }[] = [
  { value: "agent:full", label: "Full access", detail: "Read the household, and change groups, rules, pauses, allowances and device assignment. Works on your home network only, so not for Claude, ChatGPT, Grok or Grok Bot." },
  { value: "agent:rulesOnly", label: "Rules only", detail: "Read the household, block, unblock and pause, and allow or switch rules. It cannot add, edit or delete groups or rules, or move devices. Works away from home too." },
  { value: "agent:readOnly", label: "Read only", detail: "Read groups, rules, devices and sync status. It cannot change anything. Works away from home too." },
];

const SCOPE_LABELS: Record<string, string> = { "app:full": "Full access", "agent:full": "Full access", "app:rulesOnly": "Rules only", "agent:rulesOnly": "Rules only", "agent:readOnly": "Read only", "me:askOnly": "Asks only", "home-assistant:full": "Full access" };

/** A scope's name; one this client does not know, from a newer server, is shown as sent. */
export function scopeLabel(scope: PairedScope): string {
  return SCOPE_LABELS[scope] ?? scope;
}

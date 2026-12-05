/**
 * Who is talking, and what it may do: two separate things every invite and paired device holds.
 *
 * - The **client type** says which client it is: `app` (the FamilyFi app on a phone, tablet or Mac),
 *   `app-watch` (its Watch), `app-controls` (its Siri, Shortcuts and system controls, which run
 *   outside the app), `me` (FamilyFi Me on a child's phone), `me-watch` (FamilyFi Me's own Watch, set
 *   up by that phone and signed in for the same person), `me-tv` (FamilyFi Me on a TV, signed in for
 *   the Things group it asks for), `agent` (an AI agent) or `home-assistant` (Home Assistant, through
 *   the FamilyFi integration).
 * - The **scope** is one value, `group:scope`: `app:full`, `app:rulesOnly`, `agent:full`,
 *   `agent:rulesOnly`, `agent:readOnly`, `me:askOnly` or `home-assistant:full`. It names one
 *   allowlist in `src/server/device-scope.ts`.
 *
 * The invite sets both, the claim copies them onto the device, and every signed-in call reads them
 * from the session's device. Each client type holds only the scopes `CLIENT_SCOPES` lists. The API
 * names them the same way: `clientType`, and `scope` as its whole value.
 */

export const CLIENT_TYPES = ["app", "app-watch", "app-controls", "me", "me-watch", "me-tv", "agent", "home-assistant"] as const;
export type ClientType = (typeof CLIENT_TYPES)[number];

export const CLIENT_SCOPE_VALUES = ["app:full", "app:rulesOnly", "agent:full", "agent:rulesOnly", "agent:readOnly", "me:askOnly", "home-assistant:full"] as const;
export type ClientScope = (typeof CLIENT_SCOPE_VALUES)[number];

/** The scopes each client type may hold. Its first is the one it pairs with unless the invite names another. */
export const CLIENT_SCOPES: Record<ClientType, readonly ClientScope[]> = {
  app: ["app:full"],
  "app-watch": ["app:rulesOnly"],
  "app-controls": ["app:rulesOnly"],
  me: ["me:askOnly"],
  "me-watch": ["me:askOnly"],
  "me-tv": ["me:askOnly"],
  agent: ["agent:full", "agent:rulesOnly", "agent:readOnly"],
  "home-assistant": ["home-assistant:full"],
};

/** The scopes an agent may pair with: every one it may hold. */
export const AGENT_SCOPE_VALUES = ["agent:full", "agent:rulesOnly", "agent:readOnly"] as const;
export type AgentScope = (typeof AGENT_SCOPE_VALUES)[number];

/** Why remote access refused an agent with full access. */
export const AGENT_REMOTE = "An agent with full access connects from the home network only. Away from home, connect it with Rules only or Read only.";

/**
 * Whether an agent with this scope may reach FamilyFi through remote access: a rules-only or
 * read-only agent, such as an assistant connected at the MCP address from its own cloud. An agent
 * with full access, which can create and delete groups and rules and move devices, stays on the home
 * network.
 */
export function agentMayUseRemoteAccess(scope: string | null | undefined): boolean {
  return scope === "agent:rulesOnly" || scope === "agent:readOnly";
}

export function isClientType(value: unknown): value is ClientType {
  return typeof value === "string" && (CLIENT_TYPES as readonly string[]).includes(value);
}

export function isClientScope(value: unknown): value is ClientScope {
  return typeof value === "string" && (CLIENT_SCOPE_VALUES as readonly string[]).includes(value);
}

/** Whether a client type may hold a scope. */
export function mayHoldScope(clientType: string, scope: string | null | undefined): boolean {
  return isClientType(clientType) && Boolean(scope) && CLIENT_SCOPES[clientType].includes(scope as ClientScope);
}

/**
 * Whether a client type signs in for a group rather than as an account: FamilyFi Me on a child's phone
 * (`me`) and its Watch (`me-watch`), for the child's family group, and FamilyFi Me on a TV (`me-tv`),
 * for the Things group it asks for.
 */
export function signsInForGroup(clientType: string | null | undefined): boolean {
  return clientType === "me" || clientType === "me-watch" || clientType === "me-tv";
}

/** Whether a device signs in for a group (`signsInForGroup`). */
export function isGroupDevice<T extends { clientType: string }>(device: T | null | undefined): device is T {
  return Boolean(device) && signsInForGroup(device!.clientType);
}

/**
 * Whether a client type is software acting for the adult who connected it, from a computer rather
 * than their phone: an agent or Home Assistant. Neither ever holds a Cloudflare Access token or is
 * told who asked for a change.
 */
export function actsLikeAgent(clientType: string | null | undefined): boolean {
  return clientType === "agent" || clientType === "home-assistant";
}

/** Why remote access refused Home Assistant. */
export const HOME_ASSISTANT_REMOTE = "Home Assistant connects from the home network only.";

/** Why remote access refused a TV. */
export const TV_REMOTE = "A TV connects from the home network only.";

/**
 * Whether a device connects from the home network only, never through remote access: Home
 * Assistant, a TV (`me-tv`), and an agent with full access (`agentMayUseRemoteAccess`).
 */
export function homeNetworkOnly(device: { clientType: string; scope: string | null } | null | undefined): boolean {
  if (device?.clientType === "home-assistant" || device?.clientType === "me-tv") return true;
  return device?.clientType === "agent" && !agentMayUseRemoteAccess(device.scope);
}

/**
 * Whether a `homeNetworkOnly` device is refused where this call came in: through a tunnel, but not, for
 * a TV, through the home port (In-home access), which the phone gateway marks as a tunnel too
 * (`homeHeaders`). A TV pairs and connects there and nowhere else. Home Assistant and an agent with
 * full access call the app's own port, and stay refused at the home port as through remote access.
 */
export function homeNetworkRefused(
  device: { clientType: string; scope: string | null } | null | undefined,
  via: { tunnelled: boolean; home?: boolean },
): boolean {
  if (!via.tunnelled || !homeNetworkOnly(device)) return false;
  return !(via.home && device?.clientType === "me-tv");
}

/** The code and message remote access refuses a `homeNetworkOnly` device with. */
export function homeNetworkRefusal(clientType: string): { code: "agent_remote" | "home_assistant_remote" | "tv_remote"; message: string } {
  if (clientType === "home-assistant") return { code: "home_assistant_remote", message: HOME_ASSISTANT_REMOTE };
  if (clientType === "me-tv") return { code: "tv_remote", message: TV_REMOTE };
  return { code: "agent_remote", message: AGENT_REMOTE };
}

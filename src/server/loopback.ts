/**
 * Calls FamilyFi's own API over loopback, the way the phone gateway forwards a call: the request meets
 * every guard a call from outside does. The MCP address uses it so each tool is the agent's own call.
 */
export function callOwnApi(path: string, init: RequestInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${Number(process.env.PORT || 3000)}${path}`, { ...init, redirect: "manual", signal: AbortSignal.timeout(15_000) });
}

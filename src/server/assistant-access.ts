import { AssistantMode, RouteKind, type Household } from "@prisma/client";
import { endAssistantLinks } from "./connection";
import { prisma } from "./db";
import { type Assistant, AUD_TAG, assistantOrigin, cloudflareAccessTeamDomain } from "./edge-auth";
import { currentHouseholdId } from "./household-context";
import { ASSISTANT_HEADER, TUNNEL_HEADER } from "@/lib/constants";
import { ApiError, jsonError } from "./http";

/**
 * Remote access for AI assistants (Pair Agent): how an assistant in its maker's cloud reaches the MCP
 * address, apart from the route Remote access publishes to devices.
 *
 * - `off`: no assistant reaches FamilyFi from outside; agents at home still use In-home access.
 * - `devices`: the devices' published route, as before Pair Agent had its own choice.
 * - `myDomain`: an https address the household publishes (a reverse proxy, a port forward, Tailscale
 *   Funnel) pointed at the remote-access port, which answers there with the MCP address and its OAuth
 *   sign-in only, whatever devices publish.
 * - `cloudflare`: a hostname on the household's own Cloudflare Tunnel, pointed at the same port, behind
 *   its own Cloudflare Access application with Managed OAuth; the port answers there with the MCP
 *   address only, and Cloudflare's JWT is the sign-in (src/server/mcp-cloudflare-access.ts).
 *
 * The remote-access port reads this through src/server/tunnel/remote-access.ts, which caches it for five
 * seconds; whoever changes it calls `forgetRouteReached`.
 */

type Db = Parameters<Parameters<ReturnType<typeof prisma>["$transaction"]>[0]>[0];

type Columns = Pick<Household, "assistantMode" | "assistantUrl" | "assistantTeamDomain" | "assistantAud" | "assistantReachedAt">;

export type AssistantAccess = { mode: AssistantMode; url: string | null; teamDomain: string | null; aud: string | null; reachedAt: string | null };

export type AssistantInput = { mode: AssistantMode; url?: string; teamDomain?: string; aud?: string };

/** Where the remote-access port answers assistants: the hostname, and whether Cloudflare Access signs them in there. */
export type AssistantAddress = { host: string; access: Assistant | null };

const SELECT = { assistantMode: true, assistantUrl: true, assistantTeamDomain: true, assistantAud: true, assistantReachedAt: true } as const;

/** The settings as the API serves them. */
export function assistantAccess(household: Columns): AssistantAccess {
  return {
    mode: household.assistantMode,
    url: household.assistantUrl,
    teamDomain: household.assistantTeamDomain,
    aud: household.assistantAud,
    reachedAt: household.assistantReachedAt?.toISOString() ?? null,
  };
}

/** The address the remote-access port answers assistants at, or null when the choice gives none. */
export function assistantAddress(household: Columns): AssistantAddress | null {
  const { assistantMode: mode, assistantUrl: url, assistantTeamDomain: teamDomain, assistantAud: aud } = household;
  if (!url || (mode !== AssistantMode.myDomain && mode !== AssistantMode.cloudflare)) return null;
  const host = new URL(url).host;
  if (mode === AssistantMode.myDomain) return { host, access: null };
  return teamDomain && aud ? { host, access: { url, teamDomain, aud } } : null;
}

function invalid(message: string): never {
  throw new ApiError(400, "invalid_request", message);
}

/**
 * The columns a save writes, checked: an address for My domain, and an address, team domain and AUD tag
 * for Cloudflare Access. Off and Same as devices keep the address and Access settings, so picking the
 * same choice again needs nothing typed twice. `routeHosts` are the hostnames of the routes the household
 * runs, which go to the same port: an assistant address must be a hostname of its own.
 */
export function assistantData(input: AssistantInput, current: Columns, routeHosts: readonly string[]): Omit<Columns, "assistantReachedAt"> {
  if (input.mode === AssistantMode.off || input.mode === AssistantMode.devices) {
    return { assistantMode: input.mode, assistantUrl: current.assistantUrl, assistantTeamDomain: current.assistantTeamDomain, assistantAud: current.assistantAud };
  }
  const url = assistantOrigin(input.url ?? "");
  if (!url) invalid("The assistant address must be an https address with no path, such as https://mcp.example.com.");
  if (routeHosts.includes(new URL(url).host)) invalid("The assistant address must be a hostname of its own, not one a Remote access route uses.");
  if (input.mode === AssistantMode.myDomain) {
    return { assistantMode: input.mode, assistantUrl: url, assistantTeamDomain: current.assistantTeamDomain, assistantAud: current.assistantAud };
  }
  const teamDomain = cloudflareAccessTeamDomain(input.teamDomain ?? "");
  if (!teamDomain) invalid("The team domain is your Cloudflare Zero Trust team, such as example.cloudflareaccess.com.");
  const aud = (input.aud ?? "").trim().toLowerCase();
  if (!AUD_TAG.test(aud)) invalid("The AUD tag is the 64-character Application Audience tag on the Cloudflare Access application's overview.");
  return { assistantMode: input.mode, assistantUrl: url, assistantTeamDomain: teamDomain, assistantAud: aud };
}

/** The Cloudflare team whose sign-ins these settings accept, or null. */
export function assistantTeam(household: Pick<Columns, "assistantMode" | "assistantTeamDomain">): string | null {
  return household.assistantMode === AssistantMode.cloudflare ? household.assistantTeamDomain : null;
}

/** The hostnames of the routes the household runs, which an assistant address may not share. */
export async function ownRouteHosts(db: Db = prisma() as unknown as Db): Promise<string[]> {
  const routes = await db.connectionEndpoint.findMany({ where: { householdId: currentHouseholdId(), kind: RouteKind.own }, select: { url: true } });
  return routes.map((route) => new URL(route.url).host);
}

export async function getAssistantAccess(): Promise<AssistantAccess> {
  return assistantAccess(await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() }, select: SELECT }));
}

/**
 * Saves the choice. Leaving Cloudflare Access, or moving to another team, revokes the agents assistants
 * linked through the old team, which can never be reached again. A new address starts with nothing
 * reached through it.
 */
export async function setAssistantAccess(input: AssistantInput): Promise<AssistantAccess> {
  return prisma().$transaction(async (db) => {
    const current = await db.household.findUniqueOrThrow({ where: { id: currentHouseholdId() }, select: SELECT });
    const data = assistantData(input, current, await ownRouteHosts(db));
    const moved = data.assistantMode !== current.assistantMode || data.assistantUrl !== current.assistantUrl;
    const saved = await db.household.update({
      where: { id: currentHouseholdId() },
      data: { ...data, ...(moved ? { assistantReachedAt: null } : {}) },
      select: SELECT,
    });
    const team = assistantTeam(current);
    if (team && team !== assistantTeam(saved)) await endAssistantLinks(team, db);
    return assistantAccess(saved);
  });
}

/**
 * The phone gateway's mark (`ASSISTANT_HEADER`) on a call at an assistant address the household
 * publishes itself; behind Cloudflare Access the mark is `1`. Tunnelled calls never carry either
 * unless the gateway set it, and a forged one on the home network only narrows what a call may do.
 */
export const OWN_ASSISTANT_MARK = "own";

/**
 * The MCP address and its OAuth sign-in from outside answer only where the household's choice says
 * assistants come in: on the devices' route for `devices`, at the assistant's own address for
 * `myDomain` and `cloudflare`, and nowhere for `off`. A call from outside anywhere else is 403
 * `assistant_access_refused`, so choosing Off, or an address of their own, takes the devices' route
 * away from assistants, connected ones included. Calls on the home network are never refused here.
 */
export async function refuseAssistantOutside(request: Request): Promise<Response | null> {
  if (request.headers.get(TUNNEL_HEADER) !== "tunnel") return null;
  const mark = request.headers.get(ASSISTANT_HEADER);
  const { assistantMode: mode } = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() }, select: { assistantMode: true } });
  const at = mode === AssistantMode.devices ? null : mode === AssistantMode.myDomain ? OWN_ASSISTANT_MARK : mode === AssistantMode.cloudflare ? "1" : undefined;
  if (at !== undefined && mark === at) return null;
  return jsonError(
    403,
    "assistant_access_refused",
    mode === AssistantMode.off
      ? "Remote access for AI assistants is off. Turn it on in Pair Agent in the FamilyFi web app."
      : "AI assistants reach FamilyFi at another address. Find the MCP address on Pair Agent in the FamilyFi web app.",
  );
}

const REACHED_WRITE_MS = 60_000;
let reachedWrite = 0;

/**
 * An assistant made an MCP call from outside (through a route or an assistant address): what the
 * Pair Agent card shows. Written at most once a minute, the minute claimed before the write.
 */
export async function noteAssistantReached(now = Date.now()): Promise<void> {
  if (now - reachedWrite < REACHED_WRITE_MS) return;
  reachedWrite = now;
  await prisma().household.updateMany({ where: { id: currentHouseholdId() }, data: { assistantReachedAt: new Date(now) } });
}

export function resetAssistantReachedForTests() {
  reachedWrite = 0;
}

import { familyfiMode } from "./env";

/**
 * Where the lookup service answers (src/server/lookup.ts), and a household's address there. The
 * project runs it at `tunnel.getfamilyfi.com`; FAMILYFI_LOOKUP_URL points FamilyFi at another, such
 * as a local test Worker.
 */
export const DEFAULT_LOOKUP_URL = "https://tunnel.getfamilyfi.com";

export function lookupBaseUrl(source: Partial<NodeJS.ProcessEnv> = process.env): string {
  return (source.FAMILYFI_LOOKUP_URL?.trim() || DEFAULT_LOOKUP_URL).replace(/\/+$/, "");
}

/**
 * Whether this process publishes its routes to the lookup service. A household's own server (`prod`)
 * does; `dev` and `test` start a new seed household on every fresh database, so they publish only to
 * a service FAMILYFI_LOOKUP_URL names (a local test Worker), never the project's. The demo never does.
 */
export function lookupPublishingEnabled(source: Partial<NodeJS.ProcessEnv> = process.env): boolean {
  const mode = familyfiMode(source);
  if (mode === "demo") return false;
  return mode === "prod" || (Boolean(source.FAMILYFI_LOOKUP_URL?.trim()) && lookupBaseUrl(source) !== DEFAULT_LOOKUP_URL);
}

/** The path a household's routes are kept at: the same for publishing and for phones reading them. */
export function lookupPath(lookupId: string): string {
  return `/v1/h/${lookupId}`;
}

export function lookupAddress(lookupId: string, source: Partial<NodeJS.ProcessEnv> = process.env): string {
  return `${lookupBaseUrl(source)}${lookupPath(lookupId)}`;
}

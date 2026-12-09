import type { ContentFilterTier } from "@prisma/client";
import { tierOfSignature } from "../filters/plugins/unifi/plugin";
import type { UnifiClient } from "./client";
import { contentFilteringSettings } from "../plugins/settings";

/**
 * The gateway's content-filter tier, as a sync pass last read it, for Settings and Checkup. The
 * gateway's IPS signature only changes with a CyberSecure subscription, so a pass reads it at most
 * once an hour, best effort: an answer it can't read is kept as `unavailable`.
 */
export const TIER_READ_MS = 60 * 60_000;

type Entry = { identity: string; tier: ContentFilterTier; at: number };
type Cache = { entry: Entry | null };

// Next.js bundles instrumentation (reconcile) and route handlers separately; both share this.
const cache: Cache = ((globalThis as { familyfiContentFilterTier?: Cache }).familyfiContentFilterTier ??= { entry: null });

/** Reads the tier from the gateway when the last read is older than an hour or for another console. */
export async function readGatewayTier(identity: string, client: UnifiClient, siteId: string, now = Date.now()): Promise<void> {
  const entry = cache.entry;
  if (entry && entry.identity === identity && now - entry.at < TIER_READ_MS) return;
  cache.entry = { identity, tier: tierOfSignature(await client.getGatewaySignatureType(siteId)), at: now };
}

/**
 * The tier to show: the household's override, from its content filtering provider settings (issue 606
 * part B), else what the gateway said for this console; null before a pass has read it.
 */
export async function contentFilterTier(identity: string): Promise<ContentFilterTier | null> {
  const { contentFilterTier: override } = await contentFilteringSettings();
  if (override) return override;
  return cache.entry?.identity === identity ? cache.entry.tier : null;
}

export function forgetGatewayTier() {
  cache.entry = null;
}

import { PolicyOwnerScope, type Household } from "@prisma/client";
import { decryptSecret } from "../crypto";
import { unifiMockEnabled } from "../env";
import { UnifiConfigError } from "./errors";
import { HttpUnifiClient, type UnifiClient } from "./client";
import { resolveIntegrationBase } from "./base-url";
import { getSharedDevMockClient } from "./dev-mock";
import { withPolicyOwnership, type OwnershipScope } from "./policy-ownership";
import { unifiConnectionSettings, type UnifiConnectionSettings } from "../plugins/settings";

export function connectionIdentity(household: Household): string {
  const site = household.unifiSiteId ?? "site";
  if (household.unifiMode === "cloud" && household.unifiConsoleId) {
    return `cloud:${household.unifiConsoleId}:${site}`;
  }
  return `local:${household.unifiBaseUrl ?? ""}:${site}`;
}

/** The console and site this household's policies are recorded against. */
export function ownershipScope(household: Household): OwnershipScope {
  return { connectionIdentity: connectionIdentity(household), siteId: household.unifiSiteId };
}

/**
 * The household's UniFi client, from its provider settings (issue 606 part B). It refuses to update
 * or delete a policy FamilyFi has no record of.
 */
export async function clientForHousehold(household: Household, settings?: UnifiConnectionSettings | null): Promise<UnifiClient> {
  const connection = settings === undefined ? await unifiConnectionSettings(household.id) : settings;
  return withPolicyOwnership(unguardedClient(connection), ownershipScope(household));
}

function unguardedClient(settings: UnifiConnectionSettings | null): UnifiClient {
  if (!settings?.key) {
    throw new UnifiConfigError("UniFi is not configured.");
  }
  if (unifiMockEnabled()) return getSharedDevMockClient();
  let apiKey: string;
  try {
    apiKey = decryptSecret({
      ciphertext: Buffer.from(settings.key.ciphertext),
      iv: Buffer.from(settings.key.iv),
      authTag: Buffer.from(settings.key.authTag),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isWrongKeyDecryptError(message)) {
      throw new UnifiConfigError(
        "Could not decrypt the stored UniFi API key. FAMILYFI_ENCRYPTION_KEY no longer matches the key used when it was saved. Restore the previous FAMILYFI_ENCRYPTION_KEY, or set a stable one and re-enter the API key in Settings.",
      );
    }
    throw error;
  }
  return new HttpUnifiClient({
    apiKey,
    baseUrl: settings.baseUrl ?? undefined,
    consoleId: settings.consoleId ?? undefined,
    tlsInsecure: settings.tlsInsecure,
  });
}

export function probeClient(input: {
  apiKey: string;
  baseUrl?: string;
  consoleId?: string;
  tlsInsecure?: boolean;
}): UnifiClient {
  if (unifiMockEnabled()) return getSharedDevMockClient();
  resolveIntegrationBase({ baseUrl: input.baseUrl, consoleId: input.consoleId });
  return new HttpUnifiClient({
    apiKey: input.apiKey,
    baseUrl: input.baseUrl,
    consoleId: input.consoleId,
    tlsInsecure: input.tlsInsecure,
  });
}

export { PolicyOwnerScope };

/**
 * Whether a decrypt failed AES-GCM's check, as a changed FAMILYFI_ENCRYPTION_KEY makes it: "Unsupported
 * state or unable to authenticate data" before Node 26, "…Provider routines::bad decrypt" from it.
 */
export function isWrongKeyDecryptError(message: string): boolean {
  return /authenticate data|Unsupported state|bad decrypt/i.test(message);
}

/**
 * What Block workarounds (and Lock DNS, until handed over) compiles to once the household's own DNS
 * is left out: port 53 and 853 entries with the endpoints exempted, and encrypted DNS addresses and
 * names. Core's, not UniFi's (issue 620 PR11): the UniFi network blocker works out the exemptions
 * (`unifi/lock-dns.ts`) and the compiler reads them here.
 */

import { BlockList, isIP } from "node:net";
import { encryptedDnsAddresses, encryptedDnsHosts } from "@/lib/encrypted-dns";

/**
 * The household's own DNS, which Lock DNS leaves alone: the servers its networks hand out
 * by DHCP, and the resolvers set in FamilyFi with the addresses they resolve to. A family
 * that points its devices at a public filter, like Cloudflare for Families, keeps it.
 */
export type LockDnsExemptions = { addresses: string[]; hosts: string[] };

export const NO_EXEMPTIONS: LockDnsExemptions = { addresses: [], hosts: [] };

/** What Lock DNS blocks once the household's own DNS is left out. */
export type LockDnsTargets = {
  /** Port 53 and 853 stay open to these; everything else on those ports is blocked. */
  allowed: string[];
  ipv4: string[];
  ipv6: string[];
  hosts: string[];
};

/** A service address or subnet holding an exempt address is left out whole. */
function holds(entry: string, address: string): boolean {
  const version = isIP(address);
  const [base, bits] = entry.split("/");
  if (!version || isIP(base!) !== version) return false;
  const type = version === 4 ? "ipv4" : "ipv6";
  const list = new BlockList();
  if (bits === undefined) list.addAddress(base!, type);
  else list.addSubnet(base!, Number(bits), type);
  return list.check(address, type);
}

export function lockDnsTargets(exempt: LockDnsExemptions = NO_EXEMPTIONS): LockDnsTargets {
  const kept = (entry: string) => !exempt.addresses.some((address) => holds(entry, address));
  return {
    allowed: [...new Set(exempt.addresses.filter((address) => isIP(address)))].sort(),
    ipv4: encryptedDnsAddresses("ipv4").filter(kept),
    ipv6: encryptedDnsAddresses("ipv6").filter(kept),
    // Blocking a name blocks its subdomains, so a resolver's parent name stays open too.
    hosts: encryptedDnsHosts().filter((host) => !exempt.hosts.some((own) => own === host || own.endsWith(`.${host}`))),
  };
}

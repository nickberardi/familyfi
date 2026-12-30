"use client";

import { useCallback, useEffect, useState } from "react";

import type { ApiRequest } from "@/lib/api-client";
import type { GatewayHealth, UnifiSettings } from "@/lib/types";

/**
 * FamilyFi's requests to the gateway over the last few minutes, from `GET /api/v1/health?gateway=true`:
 * read once when the caller mounts and again on `reload`, never on its own. Null until they are read
 * and while no gateway is connected, when nothing is asked. A failed read keeps what was shown, but
 * another gateway starts over.
 */
export function useGatewayRequests(request: ApiRequest, unifi: UnifiSettings | null | undefined): { requests: GatewayHealth["requests"] | null; reload: () => void } {
  const target = unifi?.configured ? [unifi.consoleId ?? "", unifi.baseUrl ?? "", unifi.siteId ?? ""].join("|") : null;
  const [read, setRead] = useState<{ target: string; requests: GatewayHealth["requests"] } | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((value) => value + 1), []);
  useEffect(() => {
    if (target === null) return;
    let cancelled = false;
    const ask = async () => {
      try {
        const { gateway } = await request<{ gateway: GatewayHealth }>("/api/v1/health?gateway=true");
        if (!cancelled) setRead({ target, requests: gateway.requests });
      } catch {
        // Nothing to add beside the gateway's own status, which says when FamilyFi can't be reached.
      }
    };
    void ask();
    return () => {
      cancelled = true;
    };
  }, [request, target, nonce]);
  return { requests: read !== null && read.target === target ? read.requests : null, reload };
}

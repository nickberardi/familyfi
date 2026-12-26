"use client";

import { useCallback, useEffect, useState } from "react";

import { useWords } from "@/i18n/WordsProvider";
import type { ApiRequest } from "@/lib/api-client";
import { diagnosticsCopy } from "@/lib/diagnostics-copy";
import type { GatewayHealth, UnifiSettings } from "@/lib/types";

/** Why a read failed: the error's own message, or null when it has none. */
const failure = (error: unknown) => ({ message: error instanceof Error ? error.message : null });

/**
 * Reads `GET /api/v1/health?gateway=true` for Gateway load: once when the caller mounts, and again on
 * `check`. Each read is a request per device to the console, so nothing refreshes it on its own.
 * `target` is null until a gateway is configured, and then nothing is asked.
 */
export function useGatewayHealth(request: ApiRequest, unifi: UnifiSettings | null | undefined) {
  const words = useWords();
  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [failed, setFailed] = useState<ReturnType<typeof failure> | null>(null);
  const [checking, setChecking] = useState(true);
  // The console and site the readings are for: another one starts over, never showing the last one's.
  const target = unifi?.configured ? [unifi.consoleId ?? "", unifi.baseUrl ?? "", unifi.siteId ?? ""].join("|") : null;
  const [shownTarget, setShownTarget] = useState<string | null>(null);
  if (target !== shownTarget) {
    setShownTarget(target);
    setHealth(null);
    setFailed(null);
    setChecking(target !== null);
  }

  const read = useCallback(() => request<{ gateway: GatewayHealth }>("/api/v1/health?gateway=true").then((result) => result.gateway), [request]);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      setHealth(await read());
      setFailed(null);
    } catch (caught) {
      setFailed(failure(caught));
    } finally {
      setChecking(false);
    }
  }, [read]);
  useEffect(() => {
    if (target === null) return;
    let active = true;
    read()
      .then(
        (result) => active && setHealth(result),
        (caught: unknown) => active && setFailed(failure(caught)),
      )
      .finally(() => active && setChecking(false));
    return () => {
      active = false;
    };
  }, [target, read]);

  const error = failed ? (failed.message ?? diagnosticsCopy(words).failed) : "";
  return { target, health, error, checking, check };
}

"use client";

import { actsLikeAgent } from "@/lib/client-type";
import { useCallback, useEffect, useState } from "react";

import { ApiError, type ApiRequest } from "@/lib/api-client";
import { PAIR_COPY, publishedRoute, splitPhones } from "@/lib/pair-device";
import type { ConnectionRoute, PairedPhone, RemoteAccess } from "@/lib/types";

/**
 * Pair Device's data: remote access, its routes and the paired devices (phones, Watches and
 * agents), reloaded every 15 seconds,
 * and every 2 while a tunnel is on its way so its address and status appear by themselves. A
 * session that may not manage paired devices (a Watch's or an agent's) is told so instead.
 */
export function usePairDevice(request: ApiRequest) {
  const [tunnel, setTunnel] = useState<RemoteAccess | null>(null);
  const [routes, setRoutes] = useState<ConnectionRoute[] | null>(null);
  const [phones, setPhones] = useState<PairedPhone[]>([]);
  const [forbidden, setForbidden] = useState(false);
  // A failed load clears once a load works; a failed change stays until the next change.
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  /** Whether a load has finished, so a view can tell loading from nothing published. */
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const [state, endpoints, devices] = await Promise.all([
        request<{ tunnel: RemoteAccess }>("/api/v1/connection/tunnel"),
        request<{ endpoints: ConnectionRoute[] }>("/api/v1/connection/endpoints"),
        request<{ devices: PairedPhone[] }>("/api/v1/paired/devices"),
      ]);
      setTunnel(state.tunnel);
      setRoutes(endpoints.endpoints);
      setPhones(devices.devices);
      setLoaded(true);
      setLoadError("");
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "administrator_required") setForbidden(true);
      else setLoadError(caught instanceof Error ? caught.message : PAIR_COPY.loadFailed);
    }
  }, [request]);

  const waiting = tunnel?.status === "signing-in" || tunnel?.status === "starting";
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
    const timer = setInterval(() => void load(), waiting ? 2000 : 15000);
    return () => clearInterval(timer);
  }, [load, waiting]);

  /** Runs a change, says why it failed if it did, and reloads either way. */
  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setActionError("");
      try {
        await action();
      } catch (caught) {
        setActionError(caught instanceof Error ? caught.message : PAIR_COPY.actionFailed);
      }
      await load();
    },
    [load],
  );

  const { active } = splitPhones(phones);
  // Agents and Home Assistant are home-network only and never hold an Access token, so remote access counts phones and Watches.
  const remote = phones.filter((device) => !actsLikeAgent(device.clientType));
  // The home route is FamilyFi's own, not one the household saves, so lists never show it.
  const home = routes?.find((route) => route.id === tunnel?.homeEndpointId && route.enabled) ?? null;
  const saved = routes && home ? routes.filter((route) => route.id !== home.id) : routes;
  // Phones pair through the one published route, once it is live, or else over the home network.
  const published = publishedRoute(tunnel, saved);
  const pairingRoute = published ?? home;
  return {
    tunnel,
    setTunnel,
    routes: saved,
    phones,
    remote,
    forbidden,
    error: actionError || loadError,
    loaded,
    load,
    run,
    published,
    /** The route a new phone pairs over: the published one, or the home route, which needs home Wi-Fi. */
    pairingRoute,
    /** Pairing goes over the home route, so the phone must be on home Wi-Fi. */
    pairsAtHome: published === null && home !== null,
    canPair: pairingRoute !== null,
    /** A TV pairs over the home route alone (In-home access), whatever else is published. */
    canPairTv: home !== null,
    pairedThrough: (id: string) => active.filter((phone) => phone.pairedVia?.endpointId === id).length,
  };
}

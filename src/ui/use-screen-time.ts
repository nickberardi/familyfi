"use client";

import { useCallback, useEffect, useState } from "react";

import { ApiError, type ApiRequest } from "@/lib/api-client";
import { screenTimePath, type ScreenTime } from "@/lib/screen-time-profiles";

/**
 * A child's Screen Time profiles and always-allowed apps, read for their card and its pages.
 * `withPicks` adds Apple's picks, which only a page that opens Apple's app picker needs. A server
 * from before Screen Time profiles answers 404, which reads as `missing`: the card is left out.
 */
export function useScreenTime(request: ApiRequest, groupId: string, withPicks = false) {
  const [screenTime, setScreenTime] = useState<ScreenTime | null>(null);
  const [failed, setFailed] = useState<"failed" | "missing" | null>(null);

  const load = useCallback(async () => {
    try {
      setScreenTime(await request<ScreenTime>(screenTimePath(groupId, withPicks)));
      setFailed(null);
    } catch (caught) {
      setFailed(caught instanceof ApiError && caught.status === 404 ? "missing" : "failed");
    }
  }, [request, groupId, withPicks]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  const status: "loading" | "failed" | "missing" | "ready" = screenTime ? "ready" : (failed ?? "loading");
  return { screenTime, status, load };
}

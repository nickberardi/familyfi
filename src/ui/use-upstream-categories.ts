"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useCallback, useEffect, useRef, useState } from "react";

import type { ApiRequest } from "@/lib/api-client";
import type { UpstreamCategoryRow, UpstreamResolverSettings } from "@/lib/upstream";
import { categoriesCopy, loadUpstreamCategories, runAllChecks, setCategoryChecking } from "@/lib/upstream-writes";

/**
 * The Categories page behind each client's own frame: the household's DNS categories and resolver,
 * which the household store does not hold, and the page's two writes (check them all, and turn
 * one's checking on or off). The client loads as its page shows; every write reloads, and an
 * answer a newer load has overtaken is dropped. `request` must keep its identity between renders.
 */
export function useUpstreamCategories(
  request: ApiRequest,
  /** Runs with every reload after a change: the app's group cards follow the categories. */
  alsoReload?: () => unknown,
) {
  const page = categoriesCopy(useWords());
  // Null until the first answer, so a client can say it is loading.
  const [categories, setCategories] = useState<UpstreamCategoryRow[] | null>(null);
  const [resolver, setResolver] = useState<UpstreamResolverSettings | null>(null);
  // The server's own words, or null for the page's, so a change of language needs no new load.
  const [loadError, setLoadError] = useState<{ message: string | null } | null>(null);
  const [writeError, setWriteError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const next = await loadUpstreamCategories(request);
      if (mine !== generation.current) return;
      setCategories(next.categories);
      setResolver(next.resolver);
      setLoadError(null);
    } catch (err) {
      if (mine === generation.current) setLoadError({ message: err instanceof Error ? err.message : null });
    }
  }, [request]);
  // Leaving drops a load still in flight.
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  const changed = () => Promise.all([load(), alsoReload?.()]);
  async function run(work: () => Promise<unknown>, failure: string) {
    setBusy(true);
    setWriteError("");
    try {
      await work();
      await changed();
    } catch (err) {
      setWriteError(err instanceof Error ? err.message : failure);
    } finally {
      setBusy(false);
    }
  }

  return {
    categories,
    resolver,
    /** The last write's refusal, else why the list could not be read. */
    error: writeError || (loadError ? (loadError.message ?? page.loadFailed) : ""),
    busy,
    load,
    /** Reloads after a change made elsewhere on the page, such as the resolver card's. */
    changed,
    checkAll: () => void run(() => runAllChecks(request), page.sweepFailed),
    toggle: (category: UpstreamCategoryRow) => void run(() => setCategoryChecking(request, category, !category.enabled), page.toggleFailed),
  };
}

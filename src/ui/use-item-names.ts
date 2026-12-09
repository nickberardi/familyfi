"use client";

import { useEffect, useState } from "react";

import type { ApiRequest } from "@/lib/api-client";
import type { FilterCatalogItem } from "@/lib/filter-rules";
import { itemNames } from "@/lib/item-lifts";
import { loadFilterOffer } from "@/lib/rule-editor";

// One read of the filter's catalog per client, shared by every card and sheet.
const offers = new WeakMap<ApiRequest, Promise<FilterCatalogItem[] | null>>();

/**
 * The active filter's catalog (null when it can't be read, undefined while reading) and every
 * item's name (`itemNames`), for a card's item rows and an item's sheets.
 */
export function useItemCatalog(request: ApiRequest, catalogNames: ReadonlyMap<string, string>) {
  const [catalog, setCatalog] = useState<FilterCatalogItem[] | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let offer = offers.get(request);
    if (!offer) {
      offer = loadFilterOffer(request).then((next) => next?.catalog ?? null);
      offers.set(request, offer);
    }
    void offer.then((next) => {
      // A failed read is tried again by the next card or sheet that opens.
      if (next === null) offers.delete(request);
      if (live) setCatalog(next);
    });
    return () => {
      live = false;
    };
  }, [request]);
  return { catalog, names: itemNames(catalogNames, catalog) };
}

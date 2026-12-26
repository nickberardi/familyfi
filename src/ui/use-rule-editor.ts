"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useEffect, useRef, useState } from "react";

import type { ApiRequest } from "@/lib/api-client";
import { loadCheckup, type CheckupState } from "@/lib/checkup";
import { fromCountriesRule, saveCountriesRule, validateCountriesDraft, type CountriesDraft } from "@/lib/countries-editor";
import type { HouseholdStore } from "@/lib/household-store";
import { fromLockDnsRule, saveLockDns, validateLockDnsDraft, type LockDnsDraft } from "@/lib/lock-dns";
import { deleteRule, liveWindows, saveRule, validateRuleDraft, type EditorDraft } from "@/lib/rule-editor";
import type { Rule, RulePlan } from "@/lib/rules";
import type { Group } from "@/lib/types";

type Mutate = HouseholdStore["mutate"];

/**
 * A draft and the refusal that describes it: an edit clears the refusal, which no longer
 * describes what the form holds. `save` validates first, then writes, and resolves true once the
 * rule is saved; while `off` it does nothing.
 */
function useDraft<D>(initial: D | (() => D), off: boolean, validate: (draft: D) => string | null | undefined, write: (draft: D) => Promise<{ rule?: Rule } | undefined>) {
  const [draft, setDraft] = useState<D>(initial);
  const [error, setError] = useState("");
  async function save(): Promise<boolean> {
    if (off) return false;
    const problem = validate(draft);
    if (problem) {
      setError(problem);
      return false;
    }
    const result = await write(draft);
    return Boolean(result?.rule);
  }
  return {
    draft,
    error,
    setError,
    edit: (next: (current: D) => D) => {
      setError("");
      setDraft(next);
    },
    save,
  };
}

/**
 * A household rule's editor without its frame: the draft, its refusal, the save and the delete.
 * The client asks before calling `remove`, which resolves true once the rule is deleted.
 */
export function useRuleEditor({ saved, initial, mutate, off }: { saved: Rule | null; initial: EditorDraft; mutate: Mutate; off: boolean }) {
  const words = useWords();
  const editor = useDraft<EditorDraft>(initial, off, (draft) => validateRuleDraft(draft, words), (draft) => saveRule(mutate, draft, saved, words) as Promise<{ rule?: Rule } | undefined>);
  async function remove(): Promise<boolean> {
    if (!saved) return false;
    return Boolean(await deleteRule(mutate, saved, words));
  }
  return { ...editor, remove };
}

/** The built-in Lock DNS rule's editor without its frame. */
export function useLockDnsEditor({ rule, mutate, off }: { rule: Rule; mutate: Mutate; off: boolean }) {
  const words = useWords();
  return useDraft<LockDnsDraft>(() => fromLockDnsRule(rule), off, (draft) => validateLockDnsDraft(draft, words), (draft) => saveLockDns(mutate, rule, draft, words) as Promise<{ rule?: Rule } | undefined>);
}

/** The built-in Block countries rule's editor without its frame. */
export function useCountriesEditor({ rule, groups, mutate, off }: { rule: Rule; groups: Group[]; mutate: Mutate; off: boolean }) {
  const words = useWords();
  return useDraft<CountriesDraft>(
    () => fromCountriesRule(rule, groups),
    off,
    (draft) => validateCountriesDraft(draft, words),
    (draft) => saveCountriesRule(mutate, draft, rule, words) as Promise<{ rule?: Rule } | undefined>,
  );
}

/** The last checkup, for the editor's note on networks that hand out their own DNS; null until it loads or when it cannot. `request` must keep its identity between renders. */
export function useCheckup(request: ApiRequest): CheckupState | null {
  const [checkup, setCheckup] = useState<CheckupState | null>(null);
  useEffect(() => {
    let live = true;
    loadCheckup(request).then(
      (next) => live && setCheckup(next),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [request]);
  return checkup;
}

/**
 * What saving a filter draft will set up, asked 300 ms after the last change that matters: undefined
 * while the first answer loads, null when the request failed. It keeps the last plan while a newer one loads.
 */
export function useRulePlan(request: ApiRequest, draft: EditorDraft, savedId: string | null, search = ""): (RulePlan & { search: string }) | null | undefined {
  const [plan, setPlan] = useState<(RulePlan & { search: string }) | null | undefined>(undefined);
  const first = useRef(request);
  const active = draft.kind === "filter";
  const body = active
    ? JSON.stringify({
        id: savedId ?? undefined,
        name: draft.name,
        useGeneratedName: draft.useGeneratedName,
        groupIds: draft.scope === "group" ? draft.groupIds : [],
        scope: draft.scope,
        networkIds: draft.scope === "network" ? draft.networkIds : undefined,
        mode: draft.mode,
        windows: draft.mode === "scheduled" ? liveWindows(draft).map(({ id, name, days, start, end }) => ({ id, name, days, start, end })) : [],
        filterValues: draft.filterValues,
        search: search.trim() || undefined,
      })
    : null;
  useEffect(() => {
    if (!body) return;
    let live = true;
    const sent = JSON.parse(body) as { search?: string };
    const timer = setTimeout(() => {
      first.current<RulePlan>("/api/v1/rules/plan", { method: "POST", body: sent }).then(
        // The search the answer is for, so "nothing by that name" is never said of an older one.
        (next) => live && setPlan({ ...next, search: sent.search ?? "" }),
        () => live && setPlan(null),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [body]);
  return plan;
}

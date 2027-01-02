"use client";

import { useWords } from "@/i18n/WordsProvider";
import { CANCEL_BUTTON, DESTRUCTIVE_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { BackLink, EDITOR_PAGE } from "@/components/ui/BackLink";
import { useLeaveGuard } from "@/components/ui/use-leave-guard";
import { NotFound } from "@/components/ui/NotFound";
import { use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { request } from "@/lib/api";
import {
  blankDraft,
  deleteRuleCopy,
  fromRule,
  managedNetworks as managedNetworksOf,
  ruleEditorBack,
  ruleEditorCopy,
  ruleEditorParams,
  ruleEditorState,
  type EditorDraft as Draft,
} from "@/lib/rule-editor";
import {
  countriesEditorCopy,
  countriesEditorState,
  countriesWrites,
} from "@/lib/countries-editor";
import { outsideDnsNote } from "@/lib/checkup";
import type { Rule } from "@/lib/rules";
import { readSharedRule, sharedRuleDraft, type SharedRule } from "@/lib/shared-rule";
import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { CountriesRuleForm } from "@/ui/CountriesRuleForm";
import { RuleEditorForm } from "@/ui/RuleEditorForm";
import { useCheckup, useCountriesEditor, useRuleEditor } from "@/ui/use-rule-editor";
import { LockDnsPage } from "./LockDnsPage";

type Params = Promise<{ id: string }>;
type Search = Promise<{
  group?: string | string[];
  kind?: string | string[];
  target?: string | string[];
  /** A starting name, e.g. "AI for Sam" from a category's sheet. */
  name?: string | string[];
  /** Comma-separated websites for a Websites rule, e.g. a category's domains. */
  domains?: string | string[];
  /** A rule drafted elsewhere and shared as a link (`src/lib/shared-rule.ts`). */
  draft?: string | string[];
}>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function RuleEditorPage({ params, searchParams }: { params?: Params; searchParams: Search }) {
  const words = useWords();
  const copy = ruleEditorCopy(words);
  const id = params ? use(params).id : null;
  const search = use(searchParams);
  const { rules, groups, loading } = useAppData();
  const rule = id ? rules.find((item) => item.id === id) : undefined;
  if (id && !rule) {
    if (loading) return null;
    return <NotFound title={copy.notFoundTitle} line={copy.notFoundLine} back={ruleEditorBack(null, [], words)} />;
  }
  if (rule?.builtIn === "dns") return <LockDnsPage key={rule.id} rule={rule} returnGroup={one(search.group) ?? null} />;
  if (rule?.builtIn === "countries") return <CountriesEditor key={rule.id} saved={rule} returnGroup={one(search.group) ?? null} />;
  if (rule?.builtIn) {
    return (
      <p className="p-6 text-[14px] text-[var(--ff-muted)]">
        {copy.builtIn}{" "}
        <Link href={ruleEditorBack(null, [], words).href} className="text-[var(--ff-accent)]">
          {ruleEditorBack(null, [], words).label}
        </Link>
      </p>
    );
  }
  const shared = rule ? null : readSharedRule(search.draft);
  // Which groups a shared draft can pick depends on the household's.
  if (shared && loading) return null;
  return (
    <RuleEditor
      // A second draft opened over the first starts the editor again.
      key={rule?.id ?? one(search.draft) ?? "new"}
      saved={rule ?? null}
      shared={shared}
      initial={rule ? fromRule(rule) : shared ? sharedRuleDraft(shared, groups) : blankDraft(ruleEditorParams(search))}
      returnGroup={one(search.group) ?? null}
    />
  );
}

function RuleEditor({ saved, shared, initial, returnGroup }: { saved: Rule | null; shared: SharedRule | null; initial: Draft; returnGroup: string | null }) {
  const words = useWords();
  const copy = ruleEditorCopy(words);
  const router = useRouter();
  const { groups, devices, unifi, store, busy } = useAppData();
  const checkup = useCheckup(request);
  const editor = useRuleEditor({ saved, initial, mutate: store.mutate, off: busy });
  const { draft } = editor;
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { href: back, label: backLabel } = ruleEditorBack(returnGroup, groups, words);
  const { title, summary, dirty } = ruleEditorState(draft, saved, undefined, words);
  // A new rule asks once its draft differs from what the page opened with (captured once: a new
  // rule's starting draft is rebuilt with fresh window keys every render); a saved one, once it
  // differs from what is saved.
  const [opened] = useState(initial);
  useLeaveGuard(saved ? dirty : JSON.stringify(draft) !== JSON.stringify(opened));
  const managedNetworks = managedNetworksOf(unifi);

  async function save() {
    if (await editor.save()) router.push(back);
  }

  async function remove() {
    if (await editor.remove()) router.push(back);
  }

  return (
    <>
      <PageHeader
        title={title}
        sub={summary}
        onAction={() => void save()}
        actionLabel={saved ? copy.save : copy.create}
        secondary={
          saved ? (
            <button type="button" className={DESTRUCTIVE_BUTTON} onClick={() => setConfirmDelete(true)}>
              {copy.deleteRule}
            </button>
          ) : null
        }
      />
      <form
        className={EDITOR_PAGE}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center gap-3">
          <BackLink href={back} label={backLabel} />
          {saved && dirty ? <span className="text-[14px] text-[var(--ff-paused)]">{copy.unsaved}</span> : null}
        </div>
        <RuleEditorForm
          draft={draft}
          saved={saved}
          groups={groups}
          networks={managedNetworks}
          request={request}
          error={editor.error}
          outsideDns={outsideDnsNote(draft, devices, checkup, words)}
          shared={shared}
          edit={editor.edit}
          onError={editor.setError}
        />
      </form>

      {confirmDelete && saved ? (
        <SheetFrame
          title={deleteRuleCopy(saved, words).title}
          sub={deleteRuleCopy(saved, words).message}
          size="confirm"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button type="button" autoFocus className={CANCEL_BUTTON} onClick={() => setConfirmDelete(false)}>
                {deleteRuleCopy(saved, words).cancel}
              </button>
              <button type="button" className={DESTRUCTIVE_BUTTON} onClick={() => void remove()}>
                {deleteRuleCopy(saved, words).confirm}
              </button>
            </>
          }
        >
          <ul className="font-mono text-[14px] text-[var(--ff-ink-2)]">
            {saved.policyNames.map((name) => (
              <li key={name} className="line-through">
                {name}
              </li>
            ))}
          </ul>
        </SheetFrame>
      ) : null}
    </>
  );
}

/** Block countries: its switch, countries and groups, and what saving writes. Its name, kind and schedule are FamilyFi's. */
function CountriesEditor({ saved, returnGroup }: { saved: Rule; returnGroup: string | null }) {
  const words = useWords();
  const copy = countriesEditorCopy(words);
  const router = useRouter();
  const { groups, unifi, store, busy } = useAppData();
  const editor = useCountriesEditor({ rule: saved, groups, mutate: store.mutate, off: busy });
  const { draft } = editor;
  const { href: back, label: backLabel } = ruleEditorBack(returnGroup, groups, words);
  const { summary, dirty } = countriesEditorState(draft, saved, groups, words);
  useLeaveGuard(dirty);

  async function save() {
    if (await editor.save()) router.push(back);
  }

  return (
    <>
      <PageHeader title={copy.title} sub={summary} onAction={() => void save()} actionLabel={copy.save} />
      <form
        className={EDITOR_PAGE}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center gap-3">
          <BackLink href={back} label={backLabel} />
          {dirty ? <span className="text-[14px] text-[var(--ff-paused)]">{copy.unsaved}</span> : null}
        </div>
        <CountriesRuleForm
          draft={draft}
          groups={groups}
          networks={managedNetworksOf(unifi)}
          error={editor.error}
          writes={countriesWrites(draft, saved, groups, words)}
          edit={editor.edit}
        />
      </form>
    </>
  );
}

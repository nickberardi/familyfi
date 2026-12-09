"use client";

import { CANCEL_BUTTON, DESTRUCTIVE_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { BackLink, EDITOR_PAGE } from "@/components/ui/BackLink";
import { useLeaveGuard } from "@/components/ui/use-leave-guard";
import { NotFound } from "@/components/ui/NotFound";
import { use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { request } from "@/lib/api";
import {
  RULE_EDITOR_COPY as COPY,
  blankDraft,
  deleteRuleCopy,
  draftRefusals,
  fromRule,
  managedNetworks as managedNetworksOf,
  ruleEditorBack,
  ruleEditorParams,
  ruleEditorState,
  type EditorDraft as Draft,
} from "@/lib/rule-editor";
import {
  COUNTRIES_EDITOR_COPY,
  countriesEditorState,
  countriesWrites,
} from "@/lib/countries-editor";
import { outsideDnsNote } from "@/lib/checkup";
import type { Rule } from "@/lib/rules";
import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { CountriesRuleForm } from "@/ui/CountriesRuleForm";
import { RuleEditorForm, useFilterOffer } from "@/ui/RuleEditorForm";
import { useCheckup, useCountriesEditor, useRuleEditor } from "@/ui/use-rule-editor";
import { LockDnsPage } from "./LockDnsPage";
import { ProtectionsPage } from "./ProtectionsPage";

type Params = Promise<{ id: string }>;
type Search = Promise<{
  group?: string | string[];
  kind?: string | string[];
  target?: string | string[];
  /** A starting name, e.g. "AI for Sam" from a category's sheet. */
  name?: string | string[];
  /** Comma-separated websites for a Websites rule, e.g. a category's domains. */
  domains?: string | string[];
}>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function RuleEditorPage({ params, searchParams }: { params?: Params; searchParams: Search }) {
  const id = params ? use(params).id : null;
  const search = use(searchParams);
  const { rules, loading } = useAppData();
  const rule = id ? rules.find((item) => item.id === id) : undefined;
  if (id && !rule) {
    if (loading) return null;
    return <NotFound title={COPY.notFoundTitle} line={COPY.notFoundLine} back={{ href: "/rules", label: "All rules" }} />;
  }
  if (rule?.builtIn === "dns") return <LockDnsPage key={rule.id} rule={rule} returnGroup={one(search.group) ?? null} />;
  if (rule?.builtIn === "protections") return <ProtectionsPage key={rule.id} rule={rule} returnGroup={one(search.group) ?? null} />;
  if (rule?.builtIn === "countries") return <CountriesEditor key={rule.id} saved={rule} returnGroup={one(search.group) ?? null} />;
  if (rule?.builtIn) {
    return (
      <p className="p-6 text-[14px] text-[var(--ff-muted)]">
        {COPY.builtIn}{" "}
        <Link href={ruleEditorBack(null, []).href} className="text-[var(--ff-accent)]">
          {ruleEditorBack(null, []).label}
        </Link>
      </p>
    );
  }
  return (
    <RuleEditor
      key={rule?.id ?? "new"}
      saved={rule ?? null}
      initial={rule ? fromRule(rule) : blankDraft(ruleEditorParams(search))}
      returnGroup={one(search.group) ?? null}
    />
  );
}

function RuleEditor({ saved, initial, returnGroup }: { saved: Rule | null; initial: Draft; returnGroup: string | null }) {
  const router = useRouter();
  const { groups, devices, rules, unifi, store, busy } = useAppData();
  const checkup = useCheckup(request);
  const editor = useRuleEditor({ saved, initial, mutate: store.mutate, off: busy });
  const { draft } = editor;
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { href: back, label: backLabel } = ruleEditorBack(returnGroup, groups);
  const { title, summary, dirty } = ruleEditorState(draft, saved);
  // A new rule asks once its draft differs from what the page opened with (captured once: a new
  // rule's starting draft is rebuilt with fresh window keys every render); a saved one, once it
  // differs from what is saved.
  const [opened] = useState(initial);
  useLeaveGuard(saved ? dirty : JSON.stringify(draft) !== JSON.stringify(opened));
  const managedNetworks = managedNetworksOf(unifi);
  // What the setup can't enforce: the form says why, and the rule isn't saved (issue 618).
  const unenforceable = draftRefusals(draft, saved, useFilterOffer(request)).length > 0;

  async function save() {
    if (unenforceable) return;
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
        actionLabel={saved ? COPY.save : COPY.create}
        actionDisabled={unenforceable}
        secondary={
          saved ? (
            <button type="button" className={DESTRUCTIVE_BUTTON} onClick={() => setConfirmDelete(true)}>
              {COPY.deleteRule}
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
          {saved && dirty ? <span className="text-[14px] text-[var(--ff-paused)]">{COPY.unsaved}</span> : null}
        </div>
        <RuleEditorForm
          draft={draft}
          saved={saved}
          groups={groups}
          networks={managedNetworks}
          request={request}
          error={editor.error}
          outsideDns={outsideDnsNote(draft, devices, checkup)}
          protections={rules.find((item) => item.builtIn === "protections")}
          edit={editor.edit}
          onError={editor.setError}
        />
      </form>

      {confirmDelete && saved ? (
        <SheetFrame
          title={deleteRuleCopy(saved).title}
          sub={deleteRuleCopy(saved).message}
          size="confirm"
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button type="button" autoFocus className={CANCEL_BUTTON} onClick={() => setConfirmDelete(false)}>
                {deleteRuleCopy(saved).cancel}
              </button>
              <button type="button" className={DESTRUCTIVE_BUTTON} onClick={() => void remove()}>
                {deleteRuleCopy(saved).confirm}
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
  const router = useRouter();
  const { groups, unifi, store, busy } = useAppData();
  const editor = useCountriesEditor({ rule: saved, groups, mutate: store.mutate, off: busy });
  const { draft } = editor;
  const { href: back, label: backLabel } = ruleEditorBack(returnGroup, groups);
  const { summary, dirty } = countriesEditorState(draft, saved, groups);
  useLeaveGuard(dirty);

  async function save() {
    if (await editor.save()) router.push(back);
  }

  return (
    <>
      <PageHeader title={COUNTRIES_EDITOR_COPY.title} sub={summary} onAction={() => void save()} actionLabel={COUNTRIES_EDITOR_COPY.save} />
      <form
        className={EDITOR_PAGE}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center gap-3">
          <BackLink href={back} label={backLabel} />
          {dirty ? <span className="text-[14px] text-[var(--ff-paused)]">{COUNTRIES_EDITOR_COPY.unsaved}</span> : null}
        </div>
        <CountriesRuleForm
          draft={draft}
          groups={groups}
          networks={managedNetworksOf(unifi)}
          error={editor.error}
          writes={countriesWrites(draft, saved, groups)}
          edit={editor.edit}
        />
      </form>
    </>
  );
}

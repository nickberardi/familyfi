"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { api } from "@/lib/api";
import { errorNotice, type ErrorNotice } from "@/lib/api-client";
import {
  CONTENT_FILTERING_COPY as COPY,
  formValues,
  hostsLine,
  MOCK_PROVIDER_ID,
  switchMessage,
  type CapabilityProvider,
  type ContentFiltering,
  type FilterSettingsField,
  type InspectedPlugin,
  type Providers,
} from "@/lib/content-filtering";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { Card, Field, TextField, TogglePill } from "@/components/ui/Controls";
import { Alert } from "@/ui/Alert";
import { ChoiceList } from "@/ui/ChoiceList";
import { Disclosure } from "@/ui/Disclosure";
import { ErrorNote } from "@/ui/ErrorNote";
import { CannotDo, confirmProviderSwitch, MockProfilePicker, RulesDropped } from "./ProviderCard";

const ROUTE = "/api/v1/settings/content-filtering";
/** UniFi and UniFi CyberSecure: the gateway's own filter, which the category websites fill gaps in. */
const UNIFI = ["familyfi.unifi", "familyfi.unifi-cybersecure"];

type Saved = { contentFiltering: ContentFiltering };

/** One field of a plugin's settings form, drawn from its kind with the shared controls. */
function SettingsField({ field, value, secretSet, onChange }: { field: FilterSettingsField; value: string | boolean | undefined; secretSet: boolean; onChange: (next: string | boolean) => void }) {
  const help = field.kind === "secret" && secretSet ? [field.help, COPY.secretKept].filter(Boolean).join(" ") : field.help;
  return (
    <div className="flex flex-col gap-1">
      <Field label={field.label}>
        {field.kind === "boolean" ? (
          <TogglePill on={value === true} onToggle={() => onChange(value !== true)} label={field.label} />
        ) : field.kind === "secret" ? (
          <input className="ff-input min-w-0" type="password" autoComplete="off" aria-label={field.label} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)} />
        ) : (
          <TextField label={field.label} value={typeof value === "string" ? value : ""} onChange={onChange} />
        )}
      </Field>
      {help ? <p className="text-[14px] text-[var(--ff-muted)]">{help}</p> : null}
    </div>
  );
}

/** Whether FamilyFi reviewed the plugin, and the hosts it reaches. */
function Trust({ reviewed, hosts }: { reviewed: boolean; hosts: readonly string[] }) {
  if (reviewed) return <p className="text-[14px] text-[var(--ff-muted)]">{COPY.reviewed} · <span className="font-mono">{hostsLine(hosts)}</span></p>;
  return (
    <Alert tone="warning" title={COPY.notReviewed} role="status" testID="plugin-not-reviewed">
      {COPY.notReviewedNote} <span className="font-mono">{hostsLine(hosts)}</span>
    </Alert>
  );
}

/**
 * Settings › Gateway, Content filtering: the active plugin, its settings form, what the setup can't
 * do, and switching to another, naming the rules a switch removes. Its provider entry comes from
 * Settings › Providers (`ProviderCards`); in development the mock offers a profile picker.
 */
export function ContentFilteringCard({ entry, providers, onChanged }: { entry: CapabilityProvider; providers: Providers; onChanged: () => Promise<void> }) {
  const [data, setData] = useState<ContentFiltering | null>(null);
  const [typed, setTyped] = useState<Record<string, string | boolean>>({});
  const [choice, setChoice] = useState("");
  const [profile, setProfile] = useState(entry.profile ?? providers.mockProfiles?.[0]?.name ?? "");
  const [source, setSource] = useState("");
  const [inspected, setInspected] = useState<InspectedPlugin | null>(null);
  const [busy, setBusy] = useState<"save" | "switch" | "check" | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<ErrorNotice | null>(null);

  function show(next: ContentFiltering) {
    setData(next);
    setTyped({ ...next.active.values });
    setChoice(next.active.id);
  }

  useEffect(() => {
    api<Saved>(ROUTE)
      .then((saved) => show(saved.contentFiltering))
      .catch((caught: unknown) => setError(errorNotice(caught, COPY.error)));
  }, []);

  async function send(body: Record<string, unknown>, kind: "save" | "switch") {
    setBusy(kind);
    setError(null);
    setNote("");
    try {
      const saved = await api<Saved>(ROUTE, { method: "PUT", body: JSON.stringify(body) });
      show(saved.contentFiltering);
      if (kind === "switch") await onChanged();
      setInspected(null);
      setSource("");
      if (kind === "save") setNote(COPY.saved);
    } catch (caught) {
      setError(errorNotice(caught, COPY.error));
    } finally {
      setBusy(null);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (data) await send({ values: formValues(data.active.settings.fields, typed) }, "save");
  }

  async function switchTo(body: Record<string, unknown>) {
    if (!data) return;
    if (!(await askConfirm({ title: COPY.switchTitle, message: switchMessage(data.switchWarning, entry.rulesDropped), confirmLabel: COPY.switchLabel, destructive: true }))) return;
    await send({ ...body, confirmSwitch: true }, "switch");
  }

  /** A reviewed provider, and the mock's profile with it, through Settings › Providers. */
  async function switchProvider() {
    setBusy("switch");
    setError(null);
    setNote("");
    try {
      const body = { providerId: choice, ...(choice === MOCK_PROVIDER_ID ? { profile } : {}) };
      if (await confirmProviderSwitch("content_filtering", body, providers.switchWarning, entry)) {
        show((await api<Saved>(ROUTE)).contentFiltering);
        await onChanged();
      }
    } catch (caught) {
      setError(errorNotice(caught, COPY.error));
    } finally {
      setBusy(null);
    }
  }

  const changed = data ? choice !== data.active.id || (choice === MOCK_PROVIDER_ID && profile !== entry.profile) : false;

  async function check() {
    setBusy("check");
    setError(null);
    setInspected(null);
    try {
      setInspected((await api<{ plugin: InspectedPlugin }>(`${ROUTE}/inspect`, { method: "POST", body: JSON.stringify({ source }) })).plugin);
    } catch (caught) {
      setError(errorNotice(caught, COPY.error));
    } finally {
      setBusy(null);
    }
  }

  const fields = data?.active.settings.fields ?? [];
  return (
    <Card>
    <section aria-labelledby="content-filtering-title" data-testid="settings-content-filtering">
      <div className="border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
        <h2 id="content-filtering-title" className="text-[14px] font-semibold text-[var(--ff-ink)]">
          {COPY.title}
        </h2>
        <p className="text-[14px] text-[var(--ff-muted)]">{COPY.sub}</p>
      </div>
      {data ? (
        <div className="flex flex-col gap-4 px-[18px] py-4">
          <div className="flex flex-col gap-1.5">
            <p className="text-[15px] font-semibold text-[var(--ff-ink)]">{data.active.name}</p>
            {data.active.description ? <p className="text-[14px] text-[var(--ff-muted)]">{data.active.description}</p> : null}
            <Trust reviewed={data.active.reviewed} hosts={data.active.hosts} />
          </div>

          <CannotDo entry={entry} />

          {fields.length ? (
            <form className="flex flex-col gap-3" onSubmit={(event) => void save(event)}>
              {fields.map((field) => (
                <SettingsField key={field.key} field={field} value={typed[field.key]} secretSet={data.active.secretsSet.includes(field.key)} onChange={(next) => setTyped({ ...typed, [field.key]: next })} />
              ))}
              <div>
                <button type="submit" className={SECONDARY_BUTTON} disabled={busy !== null}>
                  {busy === "save" ? COPY.saving : COPY.save}
                </button>
                {note ? <span role="status" className="ml-3 text-[14px] text-[var(--ff-muted)]">{note}</span> : null}
              </div>
            </form>
          ) : null}

          {UNIFI.includes(data.active.id) ? (
            <div className="flex flex-col gap-1.5 border-t border-[var(--ff-hairline)] pt-4">
              <h3 className="text-[14px] font-semibold text-[var(--ff-ink)]">{COPY.gapTitle}</h3>
              <p className="text-[14px] text-[var(--ff-muted)]">{COPY.gapNote}</p>
              <Link href="/categories" className="text-[14px] font-semibold text-[var(--ff-accent)]">
                {COPY.gapLink}
              </Link>
            </div>
          ) : null}

          {data.plugins.length > 1 || !data.active.reviewed ? (
            <fieldset className="flex flex-col gap-2 border-t border-[var(--ff-hairline)] pt-4">
              <legend className="text-[14px] font-semibold text-[var(--ff-ink)]">{COPY.changeTitle}</legend>
              <ChoiceList name={COPY.changeTitle} value={choice} segments={data.plugins.map((plugin) => ({ value: plugin.id, label: plugin.name }))} onChange={setChoice} />
              {choice !== data.active.id ? <p className="text-[14px] text-[var(--ff-muted)]">{data.plugins.find((plugin) => plugin.id === choice)?.description}</p> : null}
              {choice === MOCK_PROVIDER_ID && providers.mockProfiles ? <MockProfilePicker profiles={providers.mockProfiles} value={profile} onChange={setProfile} /> : null}
              {changed ? <RulesDropped entry={entry} /> : null}
              <div>
                <button type="button" className={SECONDARY_BUTTON} disabled={busy !== null || !changed} onClick={() => void switchProvider()}>
                  {busy === "switch" && !source ? COPY.switching : COPY.switchLabel}
                </button>
              </div>
            </fieldset>
          ) : null}

          <div data-testid="content-filtering-advanced">
          <Disclosure title={COPY.advancedTitle}>
            <div className="flex flex-col gap-3">
              <p className="text-[14px] text-[var(--ff-muted)]">{COPY.advancedNote}</p>
              <Field label={COPY.codeLabel}>
                <textarea
                  className="ff-input min-h-[120px] w-full font-mono text-[14px]"
                  spellCheck={false}
                  value={source}
                  onChange={(event) => {
                    setSource(event.target.value);
                    setInspected(null);
                  }}
                />
              </Field>
              {inspected ? (
                <div className="flex flex-col gap-2">
                  <p className="text-[14px] text-[var(--ff-ink)]">{COPY.pluginLabel} <span className="font-mono">{inspected.id}</span></p>
                  <Trust reviewed={false} hosts={inspected.hosts} />
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {inspected ? (
                  <button type="button" className={PRIMARY_BUTTON} disabled={busy !== null} onClick={() => void switchTo({ source })}>
                    {busy === "switch" ? COPY.switching : COPY.install}
                  </button>
                ) : (
                  <button type="button" className={SECONDARY_BUTTON} disabled={busy !== null || !source.trim()} onClick={() => void check()}>
                    {busy === "check" ? COPY.checking : COPY.check}
                  </button>
                )}
              </div>
            </div>
          </Disclosure>
          </div>

        </div>
      ) : null}
      {error ? (
        <div className="px-[18px] pb-4">
          <ErrorNote notice={error} />
        </div>
      ) : null}
    </section>
    </Card>
  );
}

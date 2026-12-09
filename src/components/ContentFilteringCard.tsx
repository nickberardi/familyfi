"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import { api } from "@/lib/api";
import { errorNotice, type ErrorNotice } from "@/lib/api-client";
import { CONTENT_FILTERING_COPY as COPY, formValues, hostsLine, type ContentFiltering, type FilterSettingsField, type InspectedPlugin } from "@/lib/content-filtering";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { ErrorNote } from "@/ui/ErrorNote";

const ROUTE = "/api/v1/settings/content-filtering";
const UNIFI = "familyfi.unifi";
const FIELD = "ff-input mt-1 font-normal";

type Saved = { contentFiltering: ContentFiltering };

/** One field of a plugin's settings form, drawn from its kind. */
function SettingsField({ field, value, secretSet, onChange }: { field: FilterSettingsField; value: string | boolean | undefined; secretSet: boolean; onChange: (next: string | boolean) => void }) {
  if (field.kind === "boolean") {
    return (
      <label className="flex items-start gap-2 text-[14px] text-[var(--ff-ink)]">
        <input type="checkbox" className="mt-1" checked={value === true} onChange={(event) => onChange(event.target.checked)} />
        <span>
          {field.label}
          {field.help ? <span className="block text-[var(--ff-muted)]">{field.help}</span> : null}
        </span>
      </label>
    );
  }
  return (
    <label className="text-[14px] font-semibold text-[var(--ff-muted)]">
      {field.label}
      <input
        className={FIELD}
        type={field.kind === "secret" ? "password" : "text"}
        autoComplete="off"
        value={typeof value === "string" ? value : ""}
        placeholder={field.kind === "secret" && secretSet ? COPY.secretKept : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {field.help ? <span className="mt-1 block font-normal">{field.help}</span> : null}
    </label>
  );
}

/** Whether FamilyFi reviewed the plugin, and the hosts it reaches. */
function Trust({ reviewed, hosts }: { reviewed: boolean; hosts: readonly string[] }) {
  if (reviewed) return <p className="text-[14px] text-[var(--ff-muted)]">{COPY.reviewed} · {hostsLine(hosts)}</p>;
  return (
    <div role="note" className="rounded-lg bg-[var(--ff-danger-tint)] px-3 py-2.5 text-[14px] text-[var(--ff-ink)]" data-testid="plugin-not-reviewed">
      <p className="font-semibold text-[var(--ff-danger)]">{COPY.notReviewed}</p>
      <p>{COPY.notReviewedNote}</p>
      <p className="mt-1 font-mono">{hostsLine(hosts)}</p>
    </div>
  );
}

/** Settings › Content filtering: the active plugin, its settings form, and switching to another. */
export function ContentFilteringCard() {
  const [data, setData] = useState<ContentFiltering | null>(null);
  const [typed, setTyped] = useState<Record<string, string | boolean>>({});
  const [choice, setChoice] = useState("");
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
    if (!(await askConfirm({ title: COPY.switchTitle, message: data.switchWarning, confirmLabel: COPY.switchLabel, destructive: true }))) return;
    await send({ ...body, confirmSwitch: true }, "switch");
  }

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
    <section aria-labelledby="content-filtering-title" className="overflow-hidden rounded-xl border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]" data-testid="settings-content-filtering">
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

          {fields.length ? (
            <form className="flex flex-col gap-3" onSubmit={(event) => void save(event)}>
              {fields.map((field) => (
                <SettingsField key={field.key} field={field} value={typed[field.key]} secretSet={data.active.secretsSet.includes(field.key)} onChange={(next) => setTyped({ ...typed, [field.key]: next })} />
              ))}
              <div>
                <button type="submit" className={PRIMARY_BUTTON} disabled={busy !== null}>
                  {busy === "save" ? COPY.saving : COPY.save}
                </button>
              </div>
            </form>
          ) : null}

          {data.active.id === UNIFI ? (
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
              {data.plugins.map((plugin) => (
                <label key={plugin.id} className="flex items-start gap-2 text-[14px] text-[var(--ff-ink)]">
                  <input type="radio" className="mt-1" name="content-filter-plugin" checked={choice === plugin.id} onChange={() => setChoice(plugin.id)} />
                  <span>
                    {plugin.name}
                    <span className="block text-[var(--ff-muted)]">{plugin.description}</span>
                  </span>
                </label>
              ))}
              <div>
                <button type="button" className={SECONDARY_BUTTON} disabled={busy !== null || choice === data.active.id} onClick={() => void switchTo({ pluginId: choice })}>
                  {busy === "switch" && !source ? COPY.switching : COPY.switchLabel}
                </button>
              </div>
            </fieldset>
          ) : null}

          <details className="border-t border-[var(--ff-hairline)] pt-4" data-testid="content-filtering-advanced">
            <summary className="cursor-pointer text-[14px] font-semibold text-[var(--ff-ink)]">{COPY.advancedTitle}</summary>
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-[14px] text-[var(--ff-muted)]">{COPY.advancedNote}</p>
              <label className="text-[14px] font-semibold text-[var(--ff-muted)]">
                {COPY.codeLabel}
                <textarea
                  className={`${FIELD} min-h-[120px] font-mono text-[13px]`}
                  spellCheck={false}
                  value={source}
                  onChange={(event) => {
                    setSource(event.target.value);
                    setInspected(null);
                  }}
                />
              </label>
              {inspected ? (
                <div className="flex flex-col gap-2">
                  <p className="text-[14px] font-semibold text-[var(--ff-ink)]">{inspected.id}</p>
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
          </details>

          {note ? <p className="text-[14px] text-[var(--ff-muted)]">{note}</p> : null}
        </div>
      ) : null}
      {error ? (
        <div className="px-[18px] pb-4">
          <ErrorNote notice={error} />
        </div>
      ) : null}
    </section>
  );
}

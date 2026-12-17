"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { errorNotice, type ErrorNotice } from "@/lib/api-client";
import { FILTER_PLUGIN_COPY as COPY, FILTER_PLUGIN_NAMES, FILTER_SWITCH_COPY as SWITCH, type FilterPluginName } from "@/lib/filter-plugin-copy";
import type { FilterItem, RulePolicyChange, RulePolicyProblem } from "@/lib/rules";
import { PageHeader } from "@/components/PageHeader";
import { useAppData } from "@/components/AppDataProvider";
import { CANCEL_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { ErrorNote } from "@/ui/ErrorNote";

type Settings = { plugin: FilterPluginName; detected: { cybersecure: boolean | null } };
type Preview = { rules: { ruleId: string; notOffered: FilterItem[]; problems: RulePolicyProblem[]; entries: RulePolicyChange[] }[] };

const PLUGINS: FilterPluginName[] = ["unifi", "cybersecure"];
const CARD = "overflow-hidden rounded-xl border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]";
const NOTE = "text-[14px] text-[var(--ff-ink-2)]";

function useFilterSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<ErrorNotice | null>(null);
  useEffect(() => {
    let live = true;
    api<Settings>("/api/v1/settings/plugins").then(
      (next) => live && setSettings(next),
      (caught) => live && setError(errorNotice(caught, COPY.loadFailed)),
    );
    return () => {
      live = false;
    };
  }, []);
  return { settings, error };
}

function detectedText(detected: boolean | null) {
  return detected === true ? COPY.detected.yes : detected === false ? COPY.detected.no : COPY.detected.unknown;
}

/** Settings → Content filtering: the service in use, and the two to choose between. */
export function ContentFilteringSettings() {
  const { settings, error } = useFilterSettings();
  const current = settings?.plugin;
  return (
    <>
      <PageHeader title={COPY.title} sub={COPY.sub} />
      <div className="mx-auto flex max-w-[776px] flex-col gap-4 px-4 pb-8">
        <Link href="/settings?tab=gateway" className="text-[14px] font-semibold text-[var(--ff-accent)]">
          {COPY.back}
        </Link>
        {error ? <ErrorNote notice={error} /> : null}
        {current ? (
          <>
            <section className={`${CARD} flex flex-col gap-1 p-[18px]`} data-testid="content-filtering-in-use">
              <p className="text-[14px] font-semibold text-[var(--ff-muted)]">{COPY.inUse}</p>
              <p className="text-[17px] font-semibold text-[var(--ff-ink)]">{FILTER_PLUGIN_NAMES[current]}</p>
              <p className={NOTE}>{COPY.inUseNote(FILTER_PLUGIN_NAMES[current])}</p>
              <p className={NOTE}>{COPY.internetNote}</p>
            </section>
            <section className={`${CARD} flex flex-col gap-3 p-[18px]`} data-testid="content-filtering-services">
              <div>
                <h2 className="text-[17px] font-semibold text-[var(--ff-ink)]">{COPY.servicesTitle}</h2>
                <p className={NOTE}>{COPY.servicesNote}</p>
              </div>
              <div className="-mx-[18px] overflow-x-auto px-[18px]">
                <table className="w-full min-w-[520px] border-collapse text-[14px]">
                  <thead>
                    <tr>
                      <th scope="col" className="sr-only">
                        {COPY.rows.categories}
                      </th>
                      {PLUGINS.map((plugin) => (
                        <th key={plugin} scope="col" className={`px-2.5 pb-2.5 pt-2.5 text-left align-bottom ${plugin === current ? "rounded-t-lg bg-[var(--ff-accent-fill)]" : ""}`}>
                          <div className="font-semibold text-[var(--ff-ink)]">{FILTER_PLUGIN_NAMES[plugin]}</div>
                          {plugin === current ? (
                            <span className="inline-flex rounded-full border border-[var(--ff-accent-line)] bg-[var(--ff-accent-fill)] px-2 py-0.5 text-[12px] font-semibold text-[var(--ff-accent-hover)]">
                              {COPY.usingNow}
                            </span>
                          ) : null}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(["categories", "need"] as const).map((row) => (
                      <tr key={row}>
                        <th scope="row" className="w-[150px] border-t border-[var(--ff-hairline)] py-2.5 pr-2.5 text-left align-top font-semibold text-[var(--ff-ink)]">
                          {COPY.rows[row]}
                        </th>
                        {PLUGINS.map((plugin) => (
                          <td key={plugin} className={`border-t border-[var(--ff-hairline)] px-2.5 py-2.5 align-top text-[var(--ff-ink-2)] ${plugin === current ? "bg-[var(--ff-accent-fill)]" : ""}`}>
                            {COPY.cells[plugin][row]}
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr>
                      <th scope="row" className="border-t border-[var(--ff-hairline)] py-2.5 pr-2.5 text-left align-top font-semibold text-[var(--ff-ink)]">
                        {COPY.rows.gateway}
                      </th>
                      <td className={`border-t border-[var(--ff-hairline)] px-2.5 py-2.5 align-top text-[var(--ff-ink-2)] ${current === "unifi" ? "bg-[var(--ff-accent-fill)]" : ""}`} />
                      <td className={`border-t border-[var(--ff-hairline)] px-2.5 py-2.5 align-top text-[var(--ff-ink-2)] ${current === "cybersecure" ? "bg-[var(--ff-accent-fill)]" : ""}`}>
                        {detectedText(settings.detected.cybersecure)}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row" className="border-t border-[var(--ff-hairline)]">
                        <span className="sr-only">{COPY.switchTo}</span>
                      </th>
                      {PLUGINS.map((plugin) => (
                        <td key={plugin} className={`border-t border-[var(--ff-hairline)] px-2.5 py-2.5 ${plugin === current ? "rounded-b-lg bg-[var(--ff-accent-fill)]" : ""}`}>
                          {plugin === current ? null : (
                            <Link href={`/settings/content-filtering/switch?to=${plugin}`} className={SECONDARY_BUTTON} data-testid={`content-filtering-switch-${plugin}`}>
                              {COPY.switchTo}
                            </Link>
                          )}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </>
  );
}

/** The switch page: what happens to each filter rule under the other service, then the switch. */
export function ContentFilteringSwitch({ to }: { to: FilterPluginName }) {
  const router = useRouter();
  const { rules, mutate } = useAppData();
  const { settings, error: settingsError } = useFilterSettings();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<ErrorNotice | null>(null);
  const [switching, setSwitching] = useState(false);
  const name = FILTER_PLUGIN_NAMES[to];
  useEffect(() => {
    let live = true;
    api<Preview>("/api/v1/settings/plugins/preview", { method: "POST", body: JSON.stringify({ plugin: to }) }).then(
      (next) => live && setPreview(next),
      (caught) => live && setError(errorNotice(caught, SWITCH.loadFailed)),
    );
    return () => {
      live = false;
    };
  }, [to]);
  const ruleName = (id: string) => rules.find((rule) => rule.id === id)?.name ?? id;
  const changed = preview?.rules.filter((rule) => rule.notOffered.length > 0 || rule.problems.length > 0 || rule.entries.length > 0).length ?? 0;

  async function confirm() {
    setSwitching(true);
    const done = await mutate(
      (request) => request("/api/v1/settings/plugins", { method: "PUT", body: { plugin: to } }),
      undefined,
      { notice: SWITCH.done(name) },
    );
    setSwitching(false);
    if (done) router.push("/settings/content-filtering");
  }

  return (
    <>
      <PageHeader title={SWITCH.title(name)} />
      <div className="mx-auto flex max-w-[776px] flex-col gap-4 px-4 pb-8">
        <Link href="/settings/content-filtering" className="text-[14px] font-semibold text-[var(--ff-accent)]">
          {SWITCH.back}
        </Link>
        <p className={`rounded-xl border border-[var(--ff-accent-line)] bg-[var(--ff-accent-fill)] px-3.5 py-3 ${NOTE}`}>{SWITCH.samePolicies}</p>
        {to === "cybersecure" && settings && settings.detected.cybersecure !== true ? (
          <p
            className="rounded-xl border border-[var(--ff-verdict-rule-line)] bg-[var(--ff-verdict-rule-fill)] px-3.5 py-3 text-[14px] text-[var(--ff-ink)]"
            data-testid="content-filtering-not-detected"
          >
            {SWITCH.notDetected}
          </p>
        ) : null}
        {error ?? settingsError ? <ErrorNote notice={(error ?? settingsError)!} /> : null}
        {preview ? (
          <section className={`${CARD} flex flex-col gap-3 p-[18px]`} data-testid="content-filtering-preview">
            <div>
              <h2 className="text-[17px] font-semibold text-[var(--ff-ink)]">{SWITCH.rulesTitle}</h2>
              <p className={NOTE}>{SWITCH.rulesNote(preview.rules.length, changed)}</p>
            </div>
            {preview.rules.map((rule) => {
              // Every selection the rule has on is one the other service doesn't offer.
              const kept = new Set(rule.notOffered.map((item) => item.id));
              const values = rules.find((each) => each.id === rule.ruleId)?.filterValues ?? {};
              const onIds = Object.entries(values).filter(([, value]) => value === true || (Array.isArray(value) && value.length > 0)).map(([id]) => id);
              const filtersNothing = kept.size > 0 && onIds.length > 0 && onIds.every((id) => kept.has(id));
              return (
                <div key={rule.ruleId} className="flex flex-col gap-1 border-t border-[var(--ff-hairline)] pt-3" data-testid={`content-filtering-rule-${rule.ruleId}`}>
                  <p className="text-[14px] font-semibold text-[var(--ff-ink)]">{ruleName(rule.ruleId)}</p>
                  {rule.notOffered.length === 0 && rule.problems.length === 0 ? <p className={NOTE}>{SWITCH.carriesOver}</p> : null}
                  {rule.notOffered.length > 0 ? <p className={NOTE}>{SWITCH.notOffered(name, rule.notOffered.map((item) => item.name).join(", "))}</p> : null}
                  {filtersNothing ? <p className="text-[14px] font-semibold text-[var(--ff-ink)]">{SWITCH.filtersNothing(name)}</p> : null}
                  {rule.problems.map((problem) => (
                    <p key={problem.field + problem.message} className={NOTE}>
                      <span className="font-semibold text-[var(--ff-ink)]">{SWITCH.problem}</span> {problem.message}
                    </p>
                  ))}
                  {rule.entries.length > 0 && !filtersNothing ? <p className={NOTE}>{SWITCH.changes(rule.entries.length)}</p> : null}
                </div>
              );
            })}
          </section>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Link href="/settings/content-filtering" className={CANCEL_BUTTON}>
            {SWITCH.cancel}
          </Link>
          <button type="button" className={PRIMARY_BUTTON} disabled={!preview || switching || settings?.plugin === to} onClick={() => void confirm()} data-testid="content-filtering-confirm">
            {switching ? SWITCH.switching : SWITCH.confirm(name)}
          </button>
        </div>
      </div>
    </>
  );
}

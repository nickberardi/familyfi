"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { namesList } from "@/lib/checkup";
import { FILTER_PLUGIN_COPY as COPY, FILTER_PLUGIN_NAMES, FILTER_SWITCH_COPY as SWITCH, type FilterPluginName } from "@/lib/filter-plugin-copy";
import type { FilterItem, RulePolicyChange, RulePolicyProblem } from "@/lib/rules";
import { PageHeader } from "@/components/PageHeader";
import { useAppData } from "@/components/AppDataProvider";
import { BackLink, DETAIL_PAGE, EDITOR_PAGE } from "@/components/ui/BackLink";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { Card } from "@/components/ui/Controls";
import { Alert } from "@/ui/Alert";
import { Tag } from "@/ui/Tag";

type Settings = { plugin: FilterPluginName; detected: { cybersecure: boolean | null } };
type Preview = { rules: { ruleId: string; notOffered: FilterItem[]; problems: RulePolicyProblem[]; entries: RulePolicyChange[] }[] };

const PLUGINS: FilterPluginName[] = ["unifi", "cybersecure"];
const LINE = "text-[14px] leading-5 text-[var(--ff-muted)]";

/** A GET or POST loaded on mount, with a reload for Try again. */
function useLoad<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const run = useCallback(() => {
    setFailed(false);
    load().then(setValue, () => setFailed(true));
    // `load` is built from its key on each render; the page's key never changes while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const start = window.setTimeout(run, 0);
    return () => window.clearTimeout(start);
  }, [run]);
  return { value, failed, reload: run };
}

const loadSettings = () => api<Settings>("/api/v1/settings/plugins");

/** A settings card: the 14px/600 head over its body, as Backup and the Gateway cards draw it. */
function SettingsCard({ title, sub, testID, children }: { title: string; sub?: string; testID?: string; children: ReactNode }) {
  return (
    <Card>
      <section aria-label={title} data-testid={testID}>
        <div className="border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
          <h2 className="text-[14px] leading-5 font-semibold text-[var(--ff-ink)]">{title}</h2>
          {sub ? <p className={LINE}>{sub}</p> : null}
        </div>
        {children}
      </section>
    </Card>
  );
}

/** The Gateway tab's card: which service runs the filter rules, and the way to choose. */
export function ContentFilteringCard() {
  const { value } = useLoad(loadSettings);
  return (
    <SettingsCard title={COPY.title} sub={COPY.cardSub} testID="settings-content-filtering">
      <div className="flex flex-wrap items-center gap-3 px-[18px] py-4">
        {value ? <p className="min-w-0 flex-[1_1_220px] text-[14px] leading-5 text-[var(--ff-ink)]">{COPY.cardInUse(FILTER_PLUGIN_NAMES[value.plugin])}</p> : null}
        <Link href="/settings/content-filtering" className={PRIMARY_BUTTON}>
          {COPY.open}
        </Link>
      </div>
    </SettingsCard>
  );
}

/** Settings → Content filtering: one row per service, the one in use tagged. */
export function ContentFilteringSettings() {
  const { value: settings, failed, reload } = useLoad(loadSettings);
  return (
    <>
      <PageHeader title={COPY.title} sub={COPY.sub} />
      <div className={DETAIL_PAGE}>
        <BackLink href="/settings?tab=gateway" label={COPY.back} />
        {failed ? (
          <Alert tone="danger" role="alert" action={{ label: COPY.retry, onPress: reload }}>
            {COPY.loadFailed}
          </Alert>
        ) : null}
        {settings ? (
          <SettingsCard title={COPY.servicesTitle} sub={COPY.servicesSub} testID="content-filtering-services">
            {PLUGINS.map((plugin, index) => (
              <div
                key={plugin}
                className={`flex flex-wrap items-center gap-3 px-[18px] py-4 ${index > 0 ? "border-t border-[var(--ff-hairline)]" : ""}`}
                data-testid={`content-filtering-${plugin}`}
              >
                <div className="min-w-0 flex-[1_1_260px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[14px] leading-5 font-semibold text-[var(--ff-ink)]">{FILTER_PLUGIN_NAMES[plugin]}</h3>
                    {plugin === settings.plugin ? <Tag>{COPY.inUse}</Tag> : null}
                  </div>
                  <p className={LINE}>{COPY.filters[plugin]}</p>
                  <p className={LINE}>{COPY.needs[plugin]}</p>
                  {plugin === "cybersecure" ? (
                    <p className={LINE}>
                      {settings.detected.cybersecure === true ? COPY.detected.yes : settings.detected.cybersecure === false ? COPY.detected.no : COPY.detected.unknown}
                    </p>
                  ) : null}
                </div>
                {plugin === settings.plugin ? null : (
                  <Link href={`/settings/content-filtering/switch?to=${plugin}`} className={SECONDARY_BUTTON} data-testid={`content-filtering-switch-${plugin}`}>
                    {COPY.switchTo(FILTER_PLUGIN_NAMES[plugin])}
                  </Link>
                )}
              </div>
            ))}
          </SettingsCard>
        ) : null}
      </div>
    </>
  );
}

/** The switch page: what happens to each filter rule under the other service; its one action is in the header. */
export function ContentFilteringSwitch({ to }: { to: FilterPluginName }) {
  const router = useRouter();
  const { rules, mutate } = useAppData();
  const name = FILTER_PLUGIN_NAMES[to];
  const { value: settings } = useLoad(loadSettings);
  const { value: preview, failed, reload } = useLoad(() =>
    api<Preview>("/api/v1/settings/plugins/preview", { method: "POST", body: JSON.stringify({ plugin: to }) }),
  );
  const [switching, setSwitching] = useState(false);
  const inUse = settings?.plugin === to;
  const changed = preview?.rules.filter((rule) => rule.notOffered.length > 0 || rule.problems.length > 0 || rule.entries.length > 0).length ?? 0;

  async function confirm() {
    setSwitching(true);
    const done = await mutate((request) => request("/api/v1/settings/plugins", { method: "PUT", body: { plugin: to } }), undefined, { notice: SWITCH.done(name) });
    setSwitching(false);
    if (done) router.push("/settings/content-filtering");
  }

  return (
    <>
      <PageHeader
        title={SWITCH.title(name)}
        sub={SWITCH.sub}
        actionLabel={switching ? SWITCH.switching : SWITCH.title(name)}
        onAction={() => void confirm()}
        actionDisabled={!preview || switching || inUse}
      />
      <div className={EDITOR_PAGE}>
        <BackLink href="/settings/content-filtering" label={SWITCH.back} />
        {inUse ? <p className={LINE}>{SWITCH.alreadyInUse(name)}</p> : null}
        {to === "cybersecure" && settings && settings.detected.cybersecure !== true ? (
          <Alert
            tone="warning"
            title={settings.detected.cybersecure === false ? SWITCH.notDetectedTitle : SWITCH.unknownTitle}
            testID="content-filtering-not-detected"
          >
            {SWITCH.notDetected}
          </Alert>
        ) : null}
        {failed ? (
          <Alert tone="danger" role="alert" action={{ label: COPY.retry, onPress: reload }}>
            {SWITCH.loadFailed}
          </Alert>
        ) : null}
        {preview ? (
          <SettingsCard title={SWITCH.rulesTitle} sub={SWITCH.rulesSub(preview.rules.length, changed)} testID="content-filtering-preview">
            {preview.rules.map((rule, index) => {
              // Every selection the rule has on is one the other service doesn't offer.
              const kept = new Set(rule.notOffered.map((item) => item.id));
              const values = rules.find((each) => each.id === rule.ruleId)?.filterValues ?? {};
              const onIds = Object.entries(values)
                .filter(([, value]) => value === true || (Array.isArray(value) && value.length > 0))
                .map(([id]) => id);
              const filtersNothing = kept.size > 0 && onIds.length > 0 && onIds.every((id) => kept.has(id));
              return (
                <div
                  key={rule.ruleId}
                  className={`flex flex-col px-[18px] py-3 ${index > 0 ? "border-t border-[var(--ff-hairline)]" : ""}`}
                  data-testid={`content-filtering-rule-${rule.ruleId}`}
                >
                  <h3 className="text-[14px] leading-5 font-semibold text-[var(--ff-ink)]">{rules.find((each) => each.id === rule.ruleId)?.name ?? rule.ruleId}</h3>
                  {rule.notOffered.length === 0 && rule.problems.length === 0 ? <p className={LINE}>{SWITCH.carriesOver}</p> : null}
                  {rule.notOffered.length > 0 ? (
                    <p className={LINE}>{SWITCH.notOffered(name, namesList(rule.notOffered.map((item) => item.name), rule.notOffered.length))}</p>
                  ) : null}
                  {filtersNothing ? <p className="text-[14px] leading-5 text-[var(--ff-ink)]">{SWITCH.filtersNothing(name)}</p> : null}
                  {rule.problems.map((problem) => (
                    <p key={problem.field + problem.message} className={LINE}>
                      {problem.message}
                    </p>
                  ))}
                  {rule.entries.length > 0 && !filtersNothing ? <p className={LINE}>{SWITCH.changes(rule.entries.length)}</p> : null}
                </div>
              );
            })}
          </SettingsCard>
        ) : null}
      </div>
    </>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useWords } from "@/i18n/WordsProvider";
import type { Words } from "@/i18n/words";
import { api } from "@/lib/api";
import { namesList } from "@/lib/checkup";
import { FILTER_PLUGIN_NAMES, filterPluginCopy, filterSwitchCopy, type FilterPluginName } from "@/lib/filter-plugin-copy";
import type { FilterItem, RulePolicyChange, RulePolicyProblem } from "@/lib/rules";
import { PageHeader } from "@/components/PageHeader";
import { useAppData } from "@/components/AppDataProvider";
import { BackLink, DETAIL_PAGE, EDITOR_PAGE } from "@/components/ui/BackLink";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { Card } from "@/components/ui/Controls";
import { Alert } from "@/ui/Alert";
import { RuleWritesList } from "@/ui/RuleEditorForm";
import { filterWrites } from "@/lib/rule-editor";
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
  const copy = filterPluginCopy(useWords());
  return (
    <SettingsCard title={copy.title} sub={copy.cardSub} testID="settings-content-filtering">
      <div className="flex flex-wrap items-center gap-3 px-[18px] py-4">
        {value ? <p className="min-w-0 flex-[1_1_220px] text-[14px] leading-5 text-[var(--ff-ink)]">{copy.cardInUse(FILTER_PLUGIN_NAMES[value.plugin])}</p> : null}
        <Link href="/settings/content-filtering" className={PRIMARY_BUTTON}>
          {copy.open}
        </Link>
      </div>
    </SettingsCard>
  );
}

const ROWS = ["filters", "needs", "gateway"] as const;

function cell(settings: Settings, plugin: FilterPluginName, row: (typeof ROWS)[number], words: Words): string {
  const copy = filterPluginCopy(words);
  if (row === "filters") return copy.filters[plugin];
  if (row === "needs") return copy.needs[plugin];
  if (plugin === "unifi") return copy.detected.always;
  return settings.detected.cybersecure === true ? copy.detected.yes : settings.detected.cybersecure === false ? copy.detected.no : copy.detected.unknown;
}

function SwitchLink({ plugin, stacked = false }: { plugin: FilterPluginName; stacked?: boolean }) {
  const copy = filterPluginCopy(useWords());
  return (
    <Link href={`/settings/content-filtering/switch?to=${plugin}`} className={`${SECONDARY_BUTTON} w-fit`} data-testid={`content-filtering-switch-${plugin}${stacked ? "-stacked" : ""}`}>
      {copy.switchTo(FILTER_PLUGIN_NAMES[plugin])}
    </Link>
  );
}

/**
 * The services side by side, the system's one comparison table: Devices' column titles on the
 * field-soft band, a row header per question, and the way to switch under the other service. Its
 * cells mean nothing alone, so it is a real table. Where the card is narrower than 560 each
 * service stacks, as the Category page's rows do.
 */
function ServiceComparison({ settings }: { settings: Settings }) {
  const words = useWords();
  const copy = filterPluginCopy(words);
  const name = (plugin: FilterPluginName) => (
    <span className="flex flex-wrap items-center gap-2">
      <span>{FILTER_PLUGIN_NAMES[plugin]}</span>
      {plugin === settings.plugin ? <Tag>{copy.inUse}</Tag> : null}
    </span>
  );
  const head = "px-[18px] text-left align-top text-[14px] leading-5 font-semibold text-[var(--ff-ink-2)]";
  const cellClass = "px-[18px] py-3 align-top text-[14px] leading-5 text-[var(--ff-ink)]";
  return (
    <div className="@container">
      <table aria-label={copy.servicesTitle} className="hidden w-full table-fixed border-collapse @[560px]:table">
        <colgroup>
          <col className="w-[168px]" />
          <col />
          <col />
        </colgroup>
        <thead className="bg-[var(--ff-field-soft)]">
          <tr>
            <td />
            {PLUGINS.map((plugin) => (
              <th key={plugin} scope="col" className={`${head} py-2.5`}>
                {name(plugin)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row} className="border-t border-[var(--ff-hairline)]">
              <th scope="row" className={`${head} py-3`}>
                {copy.rows[row]}
              </th>
              {PLUGINS.map((plugin) => (
                <td key={plugin} className={cellClass}>
                  {cell(settings, plugin, row, words)}
                </td>
              ))}
            </tr>
          ))}
          <tr>
            <td />
            {PLUGINS.map((plugin) => (
              <td key={plugin} className="px-[18px] pt-1 pb-4">
                {plugin === settings.plugin ? null : <SwitchLink plugin={plugin} />}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <div className="@[560px]:hidden">
        {PLUGINS.map((plugin, index) => (
          <div key={plugin} className={`flex flex-col gap-2 px-[18px] py-4 ${index > 0 ? "border-t border-[var(--ff-hairline)]" : ""}`}>
            <h3 className="text-[14px] leading-5 font-semibold text-[var(--ff-ink)]">{name(plugin)}</h3>
            {ROWS.map((row) => (
              <div key={row} className="text-[14px] leading-5">
                <p className="font-semibold text-[var(--ff-ink-2)]">{copy.rows[row]}</p>
                <p className="text-[var(--ff-ink)]">{cell(settings, plugin, row, words)}</p>
              </div>
            ))}
            {plugin === settings.plugin ? null : <SwitchLink plugin={plugin} stacked />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Settings → Content filtering: the services compared, the one in use tagged. */
export function ContentFilteringSettings() {
  const copy = filterPluginCopy(useWords());
  const { value: settings, failed, reload } = useLoad(loadSettings);
  return (
    <>
      <PageHeader title={copy.title} sub={copy.sub} />
      <div className={DETAIL_PAGE}>
        <BackLink href="/settings?tab=gateway" label={copy.back} />
        {failed ? (
          <Alert tone="danger" role="alert" action={{ label: copy.retry, onPress: reload }}>
            {copy.loadFailed}
          </Alert>
        ) : null}
        {settings ? (
          <SettingsCard title={copy.servicesTitle} sub={copy.servicesSub} testID="content-filtering-services">
            <ServiceComparison settings={settings} />
          </SettingsCard>
        ) : null}
      </div>
    </>
  );
}

/** The switch page: what happens to each filter rule under the other service; its one action is in the header. */
export function ContentFilteringSwitch({ to }: { to: FilterPluginName }) {
  const words = useWords();
  const copy = filterPluginCopy(words);
  const switchCopy = filterSwitchCopy(words);
  const router = useRouter();
  const { rules, groups, mutate } = useAppData();
  const groupNames = new Map(groups.map((group) => [group.id, group.name]));
  const name = FILTER_PLUGIN_NAMES[to];
  const { value: settings, failed: settingsFailed, reload: reloadSettings } = useLoad(loadSettings);
  const { value: preview, failed, reload } = useLoad(() =>
    api<Preview>("/api/v1/settings/plugins/preview", { method: "POST", body: JSON.stringify({ plugin: to }) }),
  );
  const [switching, setSwitching] = useState(false);
  const inUse = settings?.plugin === to;
  // A rule changes when a selection isn't offered or the other service has a problem with it; its gateway filters are listed in its row.
  const changed = preview?.rules.filter((rule) => rule.notOffered.length > 0 || rule.problems.length > 0).length ?? 0;
  // A rule filters nothing after the switch when every selection it has on is one the other service doesn't offer.
  const filtersNothing = (rule: Preview["rules"][number]) => {
    const kept = new Set(rule.notOffered.map((item) => item.id));
    const values = rules.find((each) => each.id === rule.ruleId)?.filterValues ?? {};
    const onIds = Object.entries(values)
      .filter(([, value]) => value === true || (Array.isArray(value) && value.length > 0))
      .map(([id]) => id);
    return kept.size > 0 && onIds.length > 0 && onIds.every((id) => kept.has(id));
  };
  const filteringNothing = preview?.rules.filter(filtersNothing).length ?? 0;

  async function confirm() {
    setSwitching(true);
    const done = await mutate((request) => request("/api/v1/settings/plugins", { method: "PUT", body: { plugin: to } }), undefined, { notice: switchCopy.done(name) });
    setSwitching(false);
    if (done) router.push("/settings/content-filtering");
  }

  return (
    <>
      <PageHeader
        title={switchCopy.title(name)}
        sub={switchCopy.sub}
        actionLabel={switching ? switchCopy.switching : switchCopy.title(name)}
        onAction={() => void confirm()}
        actionDisabled={!preview || !settings || switching || inUse}
      />
      <div className={EDITOR_PAGE}>
        <BackLink href="/settings/content-filtering" label={switchCopy.back} />
        {inUse ? <p className={LINE}>{switchCopy.alreadyInUse(name)}</p> : null}
        {to === "cybersecure" && settings && settings.detected.cybersecure !== true ? (
          <Alert
            tone="warning"
            title={settings.detected.cybersecure === false ? switchCopy.notDetectedTitle : switchCopy.unknownTitle}
            testID="content-filtering-not-detected"
          >
            {switchCopy.notDetected}
          </Alert>
        ) : null}
        {settingsFailed ? (
          <Alert tone="danger" role="alert" action={{ label: copy.retry, onPress: reloadSettings }}>
            {copy.loadFailed}
          </Alert>
        ) : null}
        {failed ? (
          <Alert tone="danger" role="alert" action={{ label: copy.retry, onPress: reload }}>
            {switchCopy.loadFailed}
          </Alert>
        ) : null}
        {preview ? (
          <SettingsCard title={switchCopy.rulesTitle} sub={switchCopy.rulesSub(preview.rules.length, changed, filteringNothing, name)} testID="content-filtering-preview">
            {preview.rules.map((rule, index) => {
              const nothing = filtersNothing(rule);
              return (
                <div
                  key={rule.ruleId}
                  className={`flex flex-col px-[18px] py-3 ${index > 0 ? "border-t border-[var(--ff-hairline)]" : ""}`}
                  data-testid={`content-filtering-rule-${rule.ruleId}`}
                >
                  <h3 className="text-[14px] leading-5 font-semibold text-[var(--ff-ink)]">{rules.find((each) => each.id === rule.ruleId)?.name ?? rule.ruleId}</h3>
                  {rule.notOffered.length === 0 && rule.problems.length === 0 ? <p className={LINE}>{switchCopy.carriesOver}</p> : null}
                  {rule.notOffered.length > 0 ? (
                    <p className={LINE}>{switchCopy.notOffered(name, namesList(rule.notOffered.map((item) => item.name), rule.notOffered.length, words))}</p>
                  ) : null}
                  {nothing ? <p className="text-[14px] leading-5 text-[var(--ff-ink)]">{switchCopy.filtersNothing(name)}</p> : null}
                  {rule.problems.length > 0 ? (
                    <div className="mt-2">
                      <Alert tone="warning" testID={`content-filtering-problems-${rule.ruleId}`}>
                        {rule.problems.map((problem) => problem.message).join(" ")}
                      </Alert>
                    </div>
                  ) : null}
                  {rule.entries.length > 0 ? (
                    <div className="mt-2">
                      <p className={LINE}>{switchCopy.changes}</p>
                      <RuleWritesList writes={filterWrites(rule, groupNames, words)} />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </SettingsCard>
        ) : null}
      </div>
    </>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/api";
import { errorNotice, type ErrorNotice } from "@/lib/api-client";
import { MOCK_PROVIDER_ID, PROVIDER_COPY as COPY, switchMessage, type CapabilityProvider, type Providers } from "@/lib/content-filtering";
import { SECONDARY_BUTTON } from "@/components/ui/buttons";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { Card } from "@/components/ui/Controls";
import { ChoiceList } from "@/ui/ChoiceList";
import { ErrorNote } from "@/ui/ErrorNote";
import { ContentFilteringCard } from "./ContentFilteringCard";

const ROUTE = "/api/v1/settings/providers";

/** What the setup can't do through this capability, one line each, from the declared limits. */
export function CannotDo({ entry }: { entry: CapabilityProvider }) {
  if (!entry.cannotDo.length) return null;
  return (
    <div className="flex flex-col gap-1" data-testid={`cannot-do-${entry.capability}`}>
      <h3 className="text-[14px] font-semibold text-[var(--ff-ink)]">{COPY.cannotDoTitle}</h3>
      <ul className="flex list-disc flex-col gap-0.5 pl-5 text-[14px] text-[var(--ff-muted)]">
        {entry.cannotDo.map((line) => (
          <li key={line.subject}>{line.text}</li>
        ))}
      </ul>
    </div>
  );
}

/** The rules a switch would remove, by name. */
export function RulesDropped({ entry }: { entry: CapabilityProvider }) {
  if (!entry.rulesDropped.length) return null;
  return (
    <p className="text-[14px] text-[var(--ff-muted)]" data-testid={`rules-dropped-${entry.capability}`}>
      {COPY.dropsTitle}: {entry.rulesDropped.map((rule) => rule.name).join(", ")}.
    </p>
  );
}

/** The mock's profile picker, shown under the mock in development and tests. */
export function MockProfilePicker({ profiles, value, onChange }: { profiles: NonNullable<Providers["mockProfiles"]>; value: string; onChange: (next: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-[14px] font-semibold text-[var(--ff-ink)]">{COPY.profileTitle}</h3>
      <ChoiceList name={COPY.profileTitle} value={value} segments={profiles.map((profile) => ({ value: profile.name, label: profile.name }))} onChange={onChange} />
      <p className="text-[14px] text-[var(--ff-muted)]">
        {profiles.find((profile) => profile.name === value)?.description} {COPY.profileNote}
      </p>
    </div>
  );
}

/** Asks before a switch, naming the rules it removes, then sends it to the providers route. */
export async function confirmProviderSwitch(capability: string, body: Record<string, unknown>, warning: string, entry: CapabilityProvider): Promise<boolean> {
  if (!(await askConfirm({ title: COPY.switchTitle, message: switchMessage(warning, entry.rulesDropped), confirmLabel: COPY.switchLabel, destructive: true }))) return false;
  await api(`${ROUTE}/${capability}`, { method: "PUT", body: JSON.stringify({ ...body, confirmSwitch: true }) });
  return true;
}

/**
 * One capability's provider (issue 618, step 2): the provider, what this setup can't do, and, where
 * it is a choice, the candidates and the rules a switch drops. Discovery, network blocking and health
 * are UniFi's for now and offer no control, except in development, where the mock is a choice.
 */
export function ProviderCard({ entry, data, onChanged }: { entry: CapabilityProvider; data: Providers; onChanged: () => Promise<void> }) {
  const current = entry.provider?.id ?? "";
  const [choice, setChoice] = useState(current);
  const [profile, setProfile] = useState(entry.profile ?? data.mockProfiles?.[0]?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorNotice | null>(null);

  const changed = choice !== current || (choice === MOCK_PROVIDER_ID && profile !== entry.profile);

  async function switchProvider() {
    setBusy(true);
    setError(null);
    try {
      if (await confirmProviderSwitch(entry.capability, { providerId: choice, ...(choice === MOCK_PROVIDER_ID ? { profile } : {}) }, data.switchWarning, entry)) await onChanged();
    } catch (caught) {
      setError(errorNotice(caught, COPY.switchError));
    } finally {
      setBusy(false);
    }
  }

  const titleId = `provider-${entry.capability}-title`;
  return (
    <Card>
      <section aria-labelledby={titleId} data-testid={`provider-${entry.capability}`}>
        <div className="border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
          <h2 id={titleId} className="text-[14px] font-semibold text-[var(--ff-ink)]">
            {COPY.titles[entry.capability]}
          </h2>
          <p className="text-[14px] text-[var(--ff-muted)]">{COPY.subs[entry.capability]}</p>
        </div>
        <div className="flex flex-col gap-4 px-[18px] py-4">
          <div className="flex flex-col gap-1">
            <p className="text-[15px] font-semibold text-[var(--ff-ink)]">{entry.provider?.name ?? COPY.none}</p>
            {entry.choosable ? null : <p className="text-[14px] text-[var(--ff-muted)]">{COPY.later}</p>}
          </div>
          <CannotDo entry={entry} />
          {entry.choosable ? (
            <fieldset className="flex flex-col gap-2 border-t border-[var(--ff-hairline)] pt-4">
              <legend className="text-[14px] font-semibold text-[var(--ff-ink)]">{COPY.changeTitle}</legend>
              <ChoiceList name={`${COPY.changeTitle}: ${COPY.titles[entry.capability]}`} value={choice} segments={entry.candidates.map((candidate) => ({ value: candidate.id, label: candidate.name }))} onChange={setChoice} />
              {choice === MOCK_PROVIDER_ID && data.mockProfiles ? <MockProfilePicker profiles={data.mockProfiles} value={profile} onChange={setProfile} /> : null}
              {changed ? <RulesDropped entry={entry} /> : null}
              <div>
                <button type="button" className={SECONDARY_BUTTON} disabled={busy || !changed} onClick={() => void switchProvider()}>
                  {busy ? COPY.switching : COPY.switchLabel}
                </button>
              </div>
            </fieldset>
          ) : null}
          {error ? <ErrorNote notice={error} /> : null}
        </div>
      </section>
    </Card>
  );
}

/** Settings › Gateway's provider cards, one per capability, in the order the API lists them. */
export function ProviderCards() {
  const [data, setData] = useState<Providers | null>(null);
  const [error, setError] = useState<ErrorNotice | null>(null);

  const load = useCallback(
    () =>
      api<Providers>(ROUTE).then(
        (next) => {
          setData(next);
          setError(null);
        },
        (caught: unknown) => setError(errorNotice(caught, COPY.error)),
      ),
    [],
  );

  useEffect(() => {
    api<Providers>(ROUTE)
      .then(setData)
      .catch((caught: unknown) => setError(errorNotice(caught, COPY.error)));
  }, []);

  if (error) return <ErrorNote notice={error} />;
  if (!data) return null;
  return (
    <>
      {data.providers.map((entry) =>
        entry.capability === "content_filtering" ? (
          <ContentFilteringCard key={entry.capability} entry={entry} providers={data} onChanged={load} />
        ) : (
          // Keyed on what it shows, so a switch starts the card afresh from the saved provider.
          <ProviderCard key={`${entry.capability}:${entry.provider?.id}:${entry.profile}`} entry={entry} data={data} onChanged={load} />
        ),
      )}
    </>
  );
}

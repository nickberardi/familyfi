"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAppData } from "@/components/AppDataProvider";
import { BackupImport } from "@/components/BackupImport";
import { browserSignIn } from "@/components/SignInForm";
import { FIELD, SECONDARY_BUTTON } from "@/components/pair/SheetFrame";
import { AdminSignInStep, BODY, CHECKBOX, ROW_RULE, SetupFrame, TITLE } from "@/components/setup/SetupFrame";
import { Icon } from "@/components/ui/Icon";
import { api, ApiError, request } from "@/lib/api";
import { usernameFromName } from "@/lib/settings-copy";
import type { ErrorLink, SiteChoice } from "@/lib/api-client";
import { consoleHostFromBaseUrl, localIntegrationBaseFromHost } from "@/lib/unifi-host";
import {
  SCHEDULE_SUGGESTIONS,
  initialNetworkSelection,
  networkSelectionBody,
  existingSuggestedRules,
  saveMembers,
  saveSchedules,
  saveSetupLogin,
  SETUP_STEP_COUNT,
  setupCta,
  setupNeedsLogin,
  setupStepError,
  suggestionApplies,
  suggestionAppliesTo,
  suggestionTimes,
  type CreatedRules,
  type SetupLogin,
  type SetupMember,
} from "@/lib/setup";
import type { UnifiNetwork } from "@/lib/types";
import { FamilyRolePicker } from "@/ui/FamilyRolePicker";
import { NewLoginFields } from "@/ui/NewLoginFields";

type Probe = { applicationVersion: string; site: { name: string }; sites?: SiteChoice[]; networks: UnifiNetwork[] };

const LABEL = "text-[14px] font-semibold text-[var(--ff-muted)]";
const LIST = "flex flex-col rounded-[10px] border border-[var(--ff-line)]";
/** The login step's "Which one is you?" choice for someone setting FamilyFi up for another household. */
const FOR_THEM = "";
/** The sheets' field, without the gap under its label, for the add row. */
const ROW_FIELD = FIELD.replace("mt-1 ", "");

/**
 * First-time setup, signed in: the admin sign-in, the gateway, the networks it watches, the people
 * who live there, the login of the adult setting it up and a few suggested schedules. Each step saves through the same API Settings and
 * Rules use, so leaving part-way keeps what was done. `password` is the admin password while the
 * household has no gateway yet, and null after.
 */
export function SetupWizard({ initialStep = 0, password }: { initialStep?: number; password: string | null }) {
  const router = useRouter();
  const { unifi, groups, rules, accounts, error: loadError, reload } = useAppData();
  const [step, setStep] = useState(initialStep);
  // Coming from the signed-out first step, the password was saved there already.
  const [wrote, setWrote] = useState(initialStep > 0);
  const [host, setHost] = useState<string | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [probe, setProbe] = useState<Probe | null>(null);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [members, setMembers] = useState<SetupMember[] | null>(null);
  const [newName, setNewName] = useState("");
  const [scheduled, setScheduled] = useState<Record<string, boolean> | null>(null);
  const [createdRules, setCreatedRules] = useState<CreatedRules | null>(null);
  // Whether setup asks for a login: decided once, so the step stays in place after it makes one.
  const [asksLogin, setAsksLogin] = useState<boolean | null>(null);
  const [login, setLogin] = useState<SetupLogin | null>(null);
  // The login the step made, kept so a retry never makes it twice, and whether this browser signed in with it.
  const [madeLogin, setMadeLogin] = useState<string | null>(null);
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [errorLink, setErrorLink] = useState<ErrorLink | undefined>(undefined);
  // The gateway's sites, once a test said there is more than one to choose from.
  const [sites, setSites] = useState<SiteChoice[] | null>(null);
  // Why the sites are shown: a question for the household, so a note under them rather than an error.
  const [siteNote, setSiteNote] = useState("");
  const [pending, setPending] = useState(false);

  // Start from what the household already has, once it has loaded. A failed first load leaves
  // `unifi` empty, and setup waits rather than starting from an empty household.
  const ready = unifi !== null;
  const savedHost = consoleHostFromBaseUrl(unifi?.baseUrl ?? null);
  if (ready && host === null) setHost(savedHost);
  if (ready && siteId === null) setSiteId(unifi.siteId ?? "");
  if (ready && members === null) {
    setMembers(
      groups
        .filter((group) => group.kind === "family")
        .map((group) => ({ id: group.id, name: group.name, role: group.familyRole ?? "adult", savedRole: group.familyRole ?? "adult" })),
    );
  }
  if (ready && createdRules === null) setCreatedRules(existingSuggestedRules(rules));
  if (ready && asksLogin === null) setAsksLogin(setupNeedsLogin(accounts));
  if (ready && scheduled === null) {
    // Running setup again never suggests a schedule the household already made.
    const names = new Set(rules.map((rule) => rule.name));
    setScheduled(Object.fromEntries(SCHEDULE_SUGGESTIONS.map((item) => [item.id, item.on && !item.rules.some((rule) => names.has(rule.name))])));
  }

  const hostValue = host ?? "";
  const people = members ?? [];
  const siteValue = siteId ?? "";
  // The saved key is tested and kept while the host and site are the saved ones and no new key is pasted.
  // A cloud console has no host here, so its saved key is kept while the host is left empty.
  const usingSaved =
    Boolean(unifi?.configured) &&
    !apiKey.trim() &&
    hostValue.trim() === savedHost &&
    siteValue.trim() === (unifi?.siteId ?? "");
  const connected = probe !== null;
  const networks = probe?.networks ?? unifi?.networks ?? [];
  const chosen = selected ?? [];
  const suggestions = SCHEDULE_SUGGESTIONS.map((item) => ({
    item,
    applies: suggestionApplies(item, people),
    on: Boolean(scheduled?.[item.id]) && suggestionApplies(item, people),
  }));
  const hasKids = people.some((member) => member.role !== "adult");
  // The adults saved on the household step with no login yet (besides the one this step made), who a login can belong to.
  const adults = people.filter(
    (member): member is SetupMember & { id: string } =>
      member.role === "adult" &&
      Boolean(member.id) &&
      !accounts.some((account) => account.groupId === member.id && account.username !== madeLogin),
  );
  if (step === 4 && login === null) {
    const first = adults[0];
    setLogin({ groupId: first?.id ?? null, username: first ? usernameFromName(first.name) : "", password: "", confirm: "" });
  }
  const loginFor = adults.find((member) => member.id === login?.groupId) ?? null;
  const signedInLine = signedInAs ? `${loginFor?.name ?? signedInAs} (${signedInAs})` : null;

  function changeGateway(next: { host?: string; apiKey?: string; siteId?: string }) {
    if (next.host !== undefined) setHost(next.host);
    if (next.apiKey !== undefined) setApiKey(next.apiKey);
    if (next.siteId !== undefined) setSiteId(next.siteId);
    // Another gateway or key may have other sites.
    if (next.host !== undefined || next.apiKey !== undefined) {
      setSites(null);
      setSiteNote("");
    }
    setProbe(null);
    setSelected(null);
    showError("");
  }

  function showError(message: string, link?: ErrorLink) {
    setError(message);
    setErrorLink(link);
  }

  async function run(work: () => Promise<void>) {
    setPending(true);
    showError("");
    try {
      await work();
    } catch (failure) {
      // Only the gateway step draws the sites; a later step shows the message as an error.
      if (failure instanceof ApiError && failure.sites && step === 1) {
        setSites(failure.sites);
        setSiteNote(failure.message);
        return;
      }
      showError(failure instanceof Error ? failure.message : "Something went wrong.", failure instanceof ApiError ? failure.link : undefined);
    } finally {
      setPending(false);
    }
  }

  function gatewayTarget(site = siteValue) {
    return {
      apiKey: apiKey.trim(),
      baseUrl: localIntegrationBaseFromHost(hostValue),
      siteId: site.trim() || undefined,
      // Local consoles use self-signed certificates; a household that turned checking on keeps it.
      tlsInsecure: unifi?.configured ? unifi.tlsInsecure : true,
    };
  }

  /** `site` is a site just chosen, before the state holding it has updated; it is only sent with a new key. */
  async function testGateway(site?: string) {
    // An empty body tests the saved connection.
    const body = usingSaved && site === undefined ? {} : gatewayTarget(site);
    const result = await api<Probe>("/api/v1/settings/unifi/test", { method: "POST", body: JSON.stringify(body) });
    if (result.sites) setSites(result.sites);
    setSiteNote("");
    setProbe(result);
  }

  async function saveGateway() {
    const selection = networkSelectionBody(unifi, networks, chosen);
    const body = usingSaved ? selection : { ...gatewayTarget(), ...selection };
    await api("/api/v1/settings/unifi", { method: "PUT", body: JSON.stringify(body) });
    await reload();
  }

  async function saveHousehold() {
    const result = await saveMembers(request, people);
    setMembers(result.members);
    await reload();
    if (result.error) throw new Error(result.error);
  }

  function chooseLoginFor(groupId: string) {
    const member = adults.find((entry) => entry.id === groupId);
    setLogin({ groupId: member?.id ?? null, username: member ? usernameFromName(member.name) : "", password: login?.password ?? "", confirm: login?.confirm ?? "" });
    showError("");
  }

  async function saveLogin() {
    if (!login?.groupId) return;
    // A login made for someone since set as Child or Teen can't be signed in with here.
    if (!loginFor) throw new Error("Set them as Adult on the household step, then sign in.");
    const result = await saveSetupLogin(request, browserSignIn, { ...login, groupId: login.groupId }, loginFor.name, madeLogin);
    setMadeLogin(result.made);
    if (result.error) throw new Error(result.error);
    setSignedInAs(result.made);
    // This browser is now the new login; read the household as them.
    await reload();
  }

  async function saveChosenSchedules() {
    const on = suggestions.filter((entry) => entry.on).map((entry) => entry.item);
    const result = await saveSchedules(request, on, people, createdRules ?? {});
    setCreatedRules(result.created);
    await reload();
    if (result.error) throw new Error(result.error);
  }

  function enter(next: number) {
    if (next === 2 && selected === null) setSelected(initialNetworkSelection(unifi, networks));
    // The login step starts on the first adult, chosen when it draws: the household step has only just
    // given new people their ids. Going back to it keeps what was typed.
    if (next === 4 && login?.groupId && !madeLogin && !adults.some((member) => member.id === login.groupId)) setLogin(null);
    setStep(next);
  }

  function next() {
    if (pending) return;
    if (step === 6) {
      router.replace("/family");
      return;
    }
    const problem = setupStepError(step, {
      wrote,
      connected,
      savedKey: usingSaved,
      host: hostValue,
      apiKey,
      selectedNetworks: chosen,
      members: people,
      login: signedInAs ? undefined : login ?? undefined,
    });
    if (problem) {
      showError(problem);
      return;
    }
    if (step === 1 && !connected) return void run(testGateway);
    if (step === 2) return void run(async () => (await saveGateway(), enter(3)));
    if (step === 3) return void run(async () => (await saveHousehold(), enter(asksLogin ? 4 : 5)));
    if (step === 4 && !signedInAs && login?.groupId) return void run(async () => (await saveLogin(), enter(5)));
    if (step === 5) return void run(async () => (await saveChosenSchedules(), enter(6)));
    showError("");
    enter(step + 1);
  }

  function addMember() {
    const name = newName.trim();
    if (!name) return;
    setMembers([...people, { name, role: "child" }]);
    setNewName("");
    showError("");
  }

  const monitored = networkSelectionBody(unifi, networks, chosen);
  const summary = [
    { label: "Gateway", value: [hostValue.trim(), probe ? `site ${probe.site.name}` : null].filter(Boolean).join(" · ") },
    { label: "Networks", value: monitored.manageAllNetworks ? "Every network" : `${monitored.managedNetworkIds.length} watched` },
    { label: "Household", value: `${people.length} ${people.length === 1 ? "person" : "people"}` },
    ...(signedInLine ? [{ label: "Signed in as", value: signedInLine }] : []),
    { label: "Schedules", value: `${suggestions.filter((entry) => entry.on).length} on` },
  ];

  return (
    <SetupFrame
      step={step}
      error={error || (!ready && loadError) || ""}
      errorLink={error ? errorLink : undefined}
      pending={pending}
      // Without the login step, the steps after it count one fewer.
      progress={asksLogin === false ? { at: step > 4 ? step - 1 : step, of: SETUP_STEP_COUNT - 1 } : undefined}
      cta={setupCta(step, connected, signedInAs ? "made" : madeLogin ? "retry" : login?.groupId ? "create" : "skip")}
      disabled={!ready}
      onBack={
        step > 0 && step < 6
          ? () => {
              showError("");
              setStep(step === 5 && !asksLogin ? 3 : step - 1);
            }
          : undefined
      }
      onNext={next}
    >
      {step === 0 ? (
        <AdminSignInStep
          password={password}
          wrote={wrote}
          onWrote={() => {
            setWrote(!wrote);
            showError("");
          }}
        />
      ) : null}

      {step === 1 ? (
        <>
          <h2 id="setup-step-title" className={TITLE}>
            Connect your gateway
          </h2>
          <p className={BODY}>
            Create a key in UniFi Network under Settings › Control Plane › Integrations. FamilyFi only adds its own
            policies; yours are never touched.
          </p>
          <label className={LABEL}>
            Gateway host
            <input
              className={FIELD}
              value={hostValue}
              onChange={(event) => changeGateway({ host: event.target.value })}
              placeholder="e.g. 192.168.1.1"
              autoComplete="off"
            />
          </label>
          <label className={LABEL}>
            API key
            <input
              className={FIELD}
              type="password"
              value={apiKey}
              onChange={(event) => changeGateway({ apiKey: event.target.value })}
              placeholder={
                unifi?.configured
                  ? `Saved key ${unifi.apiKeyMasked ?? ""}; paste a new one to replace it`
                  : "Paste your Network Integration API key"
              }
              autoComplete="off"
            />
          </label>
          {sites ? (
            <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
              <legend className={`${LABEL} mb-1.5 p-0`}>Site</legend>
              {siteNote ? (
                <p role="status" className={`${BODY} mb-1.5`}>
                  {siteNote}
                </p>
              ) : null}
              <div className={LIST}>
                {sites.map((site) => (
                  <label key={site.id} className={`flex cursor-pointer items-center gap-3 px-3.5 py-3 ${ROW_RULE}`}>
                    <input
                      type="radio"
                      name="setup-site"
                      className={CHECKBOX}
                      disabled={pending}
                      checked={siteValue === site.id}
                      onChange={() => {
                        changeGateway({ siteId: site.id });
                        // Choosing the site is the answer the test asked for: test it at once, with the key just pasted.
                        if (apiKey.trim()) void run(() => testGateway(site.id));
                      }}
                    />
                    <span className="text-[14px] text-[var(--ff-ink)]">{site.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {probe ? (
            <p
              role="status"
              className="m-0 flex items-center gap-2 rounded-[9px] bg-[var(--ff-on-tint)] px-3 py-2.5 text-[14px] text-[var(--ff-on)]"
            >
              <Icon name="check-circle" size={16} />
              Connected to UniFi Network {probe.applicationVersion} · site {probe.site.name}
            </p>
          ) : null}
          <details className="rounded-[10px] border border-[var(--ff-line)] px-3.5 py-3" data-testid="setup-restore">
            <summary className="cursor-pointer text-[14px] font-semibold text-[var(--ff-ink)]">Restore from an export</summary>
            <div className="mt-2.5">
              <BackupImport
                onImported={async () => {
                  await reload();
                  // Start the remaining steps from the restored household: its gateway, people and rules.
                  setHost(null);
                  setSiteId(null);
                  setMembers(null);
                  setCreatedRules(null);
                  setScheduled(null);
                  setProbe(null);
                  setSelected(null);
                }}
              />
            </div>
          </details>
        </>
      ) : null}

      {step === 2 ? (
        <>
          <h2 id="setup-step-title" className={TITLE}>
            Pick networks to watch
          </h2>
          <p className={BODY}>
            Rules and schedules apply to devices on these networks. New devices that join them show as Unassigned
            on the Devices page until you assign them.
          </p>
          {networks.length === 0 ? (
            <p className={BODY}>The gateway didn’t list any networks. Go back and test the connection again.</p>
          ) : (
            <div className={LIST}>
              {networks.map((network) => (
                <label key={network.id} className={`flex cursor-pointer items-center gap-3 px-3.5 py-3 ${ROW_RULE}`}>
                  <input
                    type="checkbox"
                    className={CHECKBOX}
                    checked={chosen.includes(network.id)}
                    onChange={(event) => {
                      showError("");
                      setSelected(event.target.checked ? [...chosen, network.id] : chosen.filter((id) => id !== network.id));
                    }}
                  />
                  <span className="flex-1 text-[14px] font-semibold text-[var(--ff-ink)]">{network.name}</span>
                  <span className="font-mono text-[14px] text-[var(--ff-muted)]">VLAN {network.vlanId}</span>
                </label>
              ))}
            </div>
          )}
        </>
      ) : null}

      {step === 3 ? (
        <>
          <h2 id="setup-step-title" className={TITLE}>
            Add your household
          </h2>
          <p className={BODY}>
            {asksLogin ? "You make your own login next." : "Adults can be made admins later in Settings."} People set as
            Child or Teen get rules, and never sign in to FamilyFi.
          </p>
          {people.length ? (
            <ul className={`m-0 list-none p-0 ${LIST}`}>
              {people.map((member, index) => (
                <li key={member.id ?? `new-${index}`} className={`flex items-center gap-2.5 py-2 pl-3.5 pr-2.5 ${ROW_RULE}`}>
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--ff-ink)]">{member.name}</span>
                  <FamilyRolePicker
                    group={{ id: member.id ?? "", name: member.name, familyRole: member.role }}
                    // A member with a login stays an adult, as in Settings.
                    locked={accounts.some((account) => account.groupId === member.id)}
                    onChange={(role) => {
                      showError("");
                      setMembers(people.map((entry, at) => (at === index ? { ...entry, role } : entry)));
                    }}
                  />
                  {member.id ? (
                    // Saved people are removed from the Family page, where their devices and rules are in view.
                    <span className="w-[30px]" />
                  ) : (
                    <button
                      type="button"
                      aria-label={`Remove ${member.name}`}
                      className="flex rounded-md p-[7px] text-[var(--ff-muted)]"
                      onClick={() => setMembers(people.filter((_, at) => at !== index))}
                    >
                      <Icon name="x" size={16} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              addMember();
            }}
          >
            <input
              aria-label="Name"
              className={`${ROW_FIELD} min-w-0 flex-1`}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="Add a name"
              autoComplete="off"
            />
            <button
              type="submit"
              className={SECONDARY_BUTTON}
            >
              Add
            </button>
          </form>
        </>
      ) : null}

      {step === 4 ? (
        <>
          <h2 id="setup-step-title" className={TITLE}>
            Create your login
          </h2>
          <p className={BODY}>
            You sign in with this from now on, and your devices pair as you. The built-in admin stays for getting
            back in.
          </p>
          {signedInAs ? (
            <p
              role="status"
              className="m-0 flex items-center gap-2 rounded-[9px] bg-[var(--ff-on-tint)] px-3 py-2.5 text-[14px] text-[var(--ff-on)]"
            >
              <Icon name="check-circle" size={16} />
              Signed in as {signedInLine}
            </p>
          ) : (
            <>
              <label className={LABEL}>
                Which one is you?
                <select
                  className={FIELD}
                  value={login?.groupId ?? FOR_THEM}
                  // Once the login is made, only signing in with it is left to retry.
                  disabled={Boolean(madeLogin)}
                  onChange={(event) => chooseLoginFor(event.target.value)}
                >
                  {adults.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                  <option value={FOR_THEM}>I’m setting this up for them</option>
                </select>
              </label>
              {login?.groupId ? (
                <NewLoginFields
                  username={login.username}
                  password={login.password}
                  confirm={login.confirm}
                  onChange={(field, value) => {
                    showError("");
                    setLogin({ ...login, [field]: value });
                  }}
                />
              ) : (
                <p className={`rounded-[10px] bg-[var(--ff-field)] px-3.5 py-3 ${BODY}`}>
                  Each adult can get a login later in Settings › Household. A device needs one to pair.
                </p>
              )}
            </>
          )}
        </>
      ) : null}

      {step === 5 ? (
        <>
          <h2 id="setup-step-title" className={TITLE}>
            Suggested schedules
          </h2>
          <p className={BODY}>Common starting points for people set as Child or Teen. Turn on the ones that fit; you can adjust times later.</p>
          {hasKids ? (
            <div className={LIST}>
              {suggestions.map(({ item, applies, on }) => (
                <label
                  key={item.id}
                  className={`flex items-start gap-3 px-3.5 py-3 ${applies ? "cursor-pointer" : ""} ${ROW_RULE}`}
                >
                  <input
                    type="checkbox"
                    className={`${CHECKBOX} mt-[3px]`}
                    checked={on}
                    disabled={!applies}
                    onChange={() => setScheduled({ ...scheduled, [item.id]: !on })}
                  />
                  <span className="flex flex-1 flex-col gap-0.5">
                    <span className="text-[14px] font-semibold text-[var(--ff-ink)]">{item.name}</span>
                    <span className={BODY}>
                      {suggestionTimes(item)} · {item.what}
                    </span>
                    <span className={BODY}>{suggestionAppliesTo(item, people)}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className={`rounded-[10px] bg-[var(--ff-field)] px-3.5 py-3 ${BODY}`}>
              Nobody is set as Child or Teen, so there’s nothing to schedule. You can add rules for anyone
              later.
            </p>
          )}
        </>
      ) : null}

      {step === 6 ? (
        <>
          <h2 id="setup-step-title" className={`${TITLE} flex items-center gap-2`}>
            <Icon name="check-circle" size={20} color="var(--ff-on)" />
            Household ready
          </h2>
          <dl className="m-0 flex flex-col rounded-[10px] bg-[var(--ff-field)]">
            {summary.map((row) => (
              <div key={row.label} className={`flex gap-3 px-3.5 py-2.5 text-[14px] ${ROW_RULE}`}>
                <dt className="w-[90px] flex-none font-semibold text-[var(--ff-muted)]">{row.label}</dt>
                <dd className="m-0 flex-1 text-[var(--ff-ink)]">{row.value}</dd>
              </div>
            ))}
          </dl>
          <p className={BODY}>
            Next, assign devices to people on the{" "}
            <Link className="font-semibold text-[var(--ff-accent)]" href="/devices">
              Devices
            </Link>{" "}
            page
            {signedInAs ? (
              <>
                , then pair your phone on{" "}
                <Link className="font-semibold text-[var(--ff-accent)]" href="/pair">
                  Pair Device
                </Link>
              </>
            ) : null}
            .
          </p>
        </>
      ) : null}
    </SetupFrame>
  );
}

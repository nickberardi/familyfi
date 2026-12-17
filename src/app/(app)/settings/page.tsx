"use client";

import { FormEvent, Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ApiError, api, request } from "@/lib/api";
import { errorNotice, type ErrorNotice, type SiteChoice } from "@/lib/api-client";
import { ErrorNote } from "@/ui/ErrorNote";
import { consoleHostFromBaseUrl, localIntegrationBaseFromHost } from "@/lib/unifi-host";
import { PageHeader } from "@/components/PageHeader";
import { useAppData } from "@/components/AppDataProvider";
import { BackupCard } from "@/components/BackupCard";
import { HomeAccessCard } from "@/components/pair/HomeAccessCard";
import { SETTINGS_COPY, createLoginLede, createLoginTitle, loginFormState, settingsTab, usernameFromName, type SettingsTab } from "@/lib/settings-copy";
import { createLogin } from "@/lib/settings-writes";
import type { Group } from "@/lib/types";
import { installedVersion } from "@/lib/update-copy";
import { APP_VERSION } from "@/lib/version";
import { NewLoginFields } from "@/ui/NewLoginFields";
import { AlertsCard, GatewayCard, HouseAreaCard, HouseholdCard, KeyCard, RouteLookupCard } from "@/ui/SettingsCards";
import { SettingsTabs } from "@/ui/SettingsTabs";
import { UpdateContent } from "@/ui/UpdateContent";
import { UpdateScheduleCard } from "@/ui/UpdateScheduleCard";
import { useUpdateCheck } from "@/ui/use-update-check";
import { useUpdateSettings } from "@/ui/use-update-settings";
import { forgetCatalogNames } from "@/components/GroupGrid";
import { CANCEL_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui/buttons";
import { SheetFrame } from "@/components/pair/SheetFrame";
import Link from "next/link";
import { FILTER_PLUGIN_COPY } from "@/lib/filter-plugin-copy";

const FIELD = "ff-input mt-1 font-normal";


export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const { unifi, household, accounts, groups, mutate, store } = useAppData();
  const router = useRouter();
  const tab = settingsTab(useSearchParams().get("tab"));
  const showTab = (next: SettingsTab) => router.replace(next === "household" ? "/settings" : `/settings?tab=${next}`, { scroll: false });
  const [mode, setMode] = useState<"local" | "cloud">("local");
  const [apiKey, setApiKey] = useState("");
  const [consoleHost, setConsoleHost] = useState("");
  const [consoleId, setConsoleId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [tlsInsecure, setTlsInsecure] = useState(true);
  const [manageAll, setManageAll] = useState(false);
  const [managedIds, setManagedIds] = useState<string[]>([]);
  const [probe, setProbe] = useState("");
  const [probeError, setProbeError] = useState<ErrorNotice | null>(null);
  // The gateway's sites, once a test or save said there is more than one to choose from.
  const [siteChoices, setSiteChoices] = useState<SiteChoice[] | null>(null);
  const [pasting, setPasting] = useState(false);
  // The old gateway couldn't be cleaned up: offer to save again forgetting it.
  const [offerForget, setOfferForget] = useState(false);
  const [editingGateway, setEditingGateway] = useState(false);
  const [loginFor, setLoginFor] = useState<Group | null>(null);
  // Held while a login is being created, so a second press can't send it twice.
  const [creatingLogin, setCreatingLogin] = useState(false);
  const [loginUser, setLoginUser] = useState("");
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");

  const [unifiStamp, setUnifiStamp] = useState<string | null>(null);
  const nextUnifiStamp = unifi
    ? [
        unifi.configured,
        unifi.consoleId ?? "",
        unifi.baseUrl ?? "",
        unifi.siteId ?? "",
        unifi.tlsInsecure,
        unifi.manageAllNetworks,
        unifi.managedNetworkIds.join(","),
      ].join("|")
    : null;
  if (nextUnifiStamp && nextUnifiStamp !== unifiStamp) {
    setUnifiStamp(nextUnifiStamp);
    setMode(unifi?.consoleId ? "cloud" : "local");
    setConsoleHost(consoleHostFromBaseUrl(unifi?.baseUrl ?? null));
    setConsoleId(unifi?.consoleId ?? "");
    setSiteId(unifi?.siteId ?? "");
    setTlsInsecure(unifi?.tlsInsecure ?? true);
    setManageAll(unifi?.manageAllNetworks ?? false);
    setManagedIds(unifi?.managedNetworkIds ?? []);
    if (unifi && !unifi.configured) {
      setPasting(true);
      setEditingGateway(true);
    }
  }

  function targetBody() {
    return mode === "local"
      ? { baseUrl: localIntegrationBaseFromHost(consoleHost), siteId: siteId || undefined, tlsInsecure }
      : { consoleId, siteId: siteId || undefined, tlsInsecure };
  }

  async function testConnection(event?: FormEvent) {
    event?.preventDefault();
    setProbe("");
    setProbeError(null);
    try {
      const body = pasting && apiKey.length >= 8 ? { apiKey, ...targetBody() } : {};
      const result = await api<{ applicationVersion: string; site: { name: string }; sites?: SiteChoice[]; networks: { name: string }[] }>(
        "/api/v1/settings/unifi/test",
        { method: "POST", body: JSON.stringify(body) },
      );
      setSiteChoices(result.sites ?? null);
      setProbe(
        `Reachable · Network ${result.applicationVersion} · site ${result.site.name} · ${result.networks.length} networks`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.sites) {
        // The saved site is gone: offer the others in the gateway editor.
        setSiteChoices(error.sites);
        setEditingGateway(true);
      }
      setProbeError(errorNotice(error, "The test didn't finish. Try again in a minute."));
    }
  }

  /** Opens the gateway editor, listing the console's sites when it has several, so another can be chosen. */
  async function editGateway() {
    setEditingGateway(true);
    if (!unifi?.configured) return;
    try {
      const result = await api<{ sites?: SiteChoice[] }>("/api/v1/settings/unifi/test", { method: "POST", body: "{}" });
      setSiteChoices(result.sites ?? null);
    } catch (error) {
      if (error instanceof ApiError && error.sites) setSiteChoices(error.sites);
    }
  }

  function saveKey(forgetPrevious = false) {
    setProbe("");
    setProbeError(null);
    setOfferForget(false);
    try {
      const body = { apiKey, ...targetBody(), manageAllNetworks: manageAll, managedNetworkIds: managedIds, ...(forgetPrevious ? { forgetPrevious } : {}) };
      void mutate(async () => {
        try {
          const result = await api<{ change: { changeId: string } }>("/api/v1/settings/unifi", {
            method: "PUT",
            body: JSON.stringify(body),
          });
          setPasting(false);
          setApiKey("");
          // Another console has its own DPI catalog.
          forgetCatalogNames();
          return result;
        } catch (error) {
          if (error instanceof ApiError && error.code === "previous_gateway_unreachable") setOfferForget(true);
          if (error instanceof ApiError && error.sites) setSiteChoices(error.sites);
          throw error;
        }
      });
    } catch (error) {
      setProbe(error instanceof Error ? error.message : "Could not save UniFi settings.");
    }
  }

  const login = loginFormState(loginUser, pw1, pw2);

  return (
    <>
      <PageHeader title={SETTINGS_COPY.title} sub={SETTINGS_COPY.sub} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <div className="w-full max-w-[520px]">
          <SettingsTabs value={tab} onChange={showTab} />
        </div>

        {tab === "household" ? (
          <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-[3fr_2fr]">
            <HouseholdCard
              groups={groups}
              accounts={accounts}
              mutate={store.mutate}
              onCreateLogin={(group) => {
                setLoginFor(group);
                setLoginUser(usernameFromName(group.name));
                setPw1("");
                setPw2("");
              }}
            />
            <div className="flex flex-col gap-[18px]">
              {/* Where FamilyFi is on the home network: where people open it at home and agents connect. Pair Device and Pair Agent show it. */}
              <HomeAccessCard />
              {household?.routeLookup !== undefined ? <RouteLookupCard enabled={household.routeLookup} mutate={store.mutate} /> : null}
              <AlertsCard enabled={household?.alertsRelay === true} mutate={store.mutate} disabled={household?.alertsRelay === undefined} />
              {household && household.area !== undefined ? <HouseAreaCard area={household.area} wifiNames={household.wifiNames ?? []} consoleArea={household.consoleArea} consoleLink={unifi?.configured ? (unifi.consoleId ? "cloud" : "local") : undefined} mutate={store.mutate} /> : null}
            </div>
          </div>
        ) : null}

        {tab === "gateway" ? (
          <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-2">
            <GatewayCard unifi={unifi} timezone={household?.timezone ?? "America/New_York"} consoleTimezone={household?.consoleTimezone} mutate={store.mutate}>
              {editingGateway ? (
                <form
                  className="flex flex-col gap-3 border-t border-[var(--ff-hairline)] px-[18px] py-4"
                  onSubmit={(event) => void testConnection(event)}
                >
                  <div className="flex gap-3 text-[14px]">
                    <label className="flex items-center gap-2">
                      <input type="radio" checked={mode === "local"} onChange={() => setMode("local")} />
                      Local console
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="radio" checked={mode === "cloud"} onChange={() => setMode("cloud")} />
                      Cloud console ID
                    </label>
                  </div>
                  {mode === "local" ? (
                    <label className="text-[14px] font-semibold text-[var(--ff-muted)]">
                      Console IP
                      <input
                        className={FIELD}
                        value={consoleHost}
                        onChange={(e) => {
                          setConsoleHost(e.target.value);
                          // Another console has its own sites.
                          setSiteChoices(null);
                        }}
                        autoComplete="off"
                        placeholder="10.1.2.1"
                      />
                      <span className="mt-1 block font-normal">
                        FamilyFi talks to https://{consoleHost.trim() || "…"}/proxy/network/integration
                      </span>
                    </label>
                  ) : (
                    <label className="text-[14px] font-semibold text-[var(--ff-muted)]">
                      Console ID
                      <input
                        className={FIELD}
                        value={consoleId}
                        onChange={(e) => {
                          setConsoleId(e.target.value);
                          setSiteChoices(null);
                        }}
                      />
                    </label>
                  )}
                  {siteChoices ? (
                    <label className="text-[14px] font-semibold text-[var(--ff-muted)]">
                      Site
                      <select
                        className={FIELD}
                        value={siteId}
                        onChange={(e) => {
                          setSiteId(e.target.value);
                          // Another site is saved with the key, as any change of gateway is.
                          if (e.target.value !== (unifi?.siteId ?? "")) setPasting(true);
                        }}
                      >
                        {siteChoices.some((site) => site.id === siteId) ? null : <option value="">Choose a site</option>}
                        {siteChoices.map((site) => (
                          <option key={site.id} value={site.id}>
                            {site.name}
                          </option>
                        ))}
                      </select>
                      {siteId !== (unifi?.siteId ?? "") ? (
                        <span className="mt-1 block font-normal">
                          FamilyFi switches sites when you paste your API key under UniFi API key and select Save and test.
                        </span>
                      ) : null}
                    </label>
                  ) : null}
                  <label className="flex items-center gap-2 text-[14px] font-normal text-[var(--ff-ink)]">
                    <input type="checkbox" checked={tlsInsecure} onChange={(e) => setTlsInsecure(e.target.checked)} />
                    Allow self-signed TLS (local consoles)
                  </label>
                  <p className="text-[14px] text-[var(--ff-muted)]">
                    Discovery and quarantine only watch selected UniFi networks. Host and TLS are stored when you save an
                    API key.
                  </p>
                  <label className="flex items-center gap-2 text-[14px]">
                    <input type="checkbox" checked={manageAll} onChange={(e) => setManageAll(e.target.checked)} />
                    Watch every network on the site
                  </label>
                  {(unifi?.networks ?? []).length === 0 ? (
                    <p className="text-[14px] text-[var(--ff-muted)]">Save a working UniFi connection to list VLANs.</p>
                  ) : (
                    unifi?.networks.map((network) => (
                      <label key={network.id} className="flex items-center gap-2 text-[14px]">
                        <input
                          type="checkbox"
                          disabled={manageAll}
                          checked={manageAll || managedIds.includes(network.id)}
                          onChange={(event) => {
                            setManagedIds((current) =>
                              event.target.checked ? [...current, network.id] : current.filter((id) => id !== network.id),
                            );
                          }}
                        />
                        {network.name} · VLAN {network.vlanId}
                      </label>
                    ))
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={PRIMARY_BUTTON}
                      onClick={() =>
                        void mutate(() =>
                          api("/api/v1/settings/unifi", {
                            method: "PUT",
                            body: JSON.stringify({ manageAllNetworks: manageAll, managedNetworkIds: managedIds }),
                          }),
                        )
                      }
                    >
                      Save network selection
                    </button>
                    {unifi?.configured ? (
                      <button
                        type="button"
                        className={CANCEL_BUTTON}
                        onClick={() => setEditingGateway(false)}
                      >
                        Done
                      </button>
                    ) : null}
                  </div>
                </form>
              ) : (
                <div className="border-t border-[var(--ff-hairline)] px-[18px] py-3">
                  <button
                    type="button"
                    className="text-[14px] font-semibold text-[var(--ff-accent)]"
                    onClick={() => void editGateway()}
                  >
                    Edit connection
                  </button>
                </div>
              )}
            </GatewayCard>

            <KeyCard unifi={unifi}>
              {pasting ? (
                <div className="mt-3 flex flex-col gap-2">
                  <input
                    className={FIELD}
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      setOfferForget(false);
                    }}
                    placeholder="Paste the key from your UniFi console"
                  />
                  <p
                    className="text-[14px]"
                    style={{ color: apiKey.trim().length >= 8 ? "var(--ff-on)" : "var(--ff-muted)" }}
                  >
                    {apiKey.trim().length < 8
                      ? "Paste the Network Integration API key, then save to test it against this gateway."
                      : `Looks like a key — saving will test it before it ${unifi?.configured ? "replaces the old one" : "is stored"}.`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      // Until the settings load, the console's address isn't in the form yet.
                      disabled={apiKey.length < 8 || !unifi}
                      className={PRIMARY_BUTTON}
                      onClick={() => saveKey()}
                    >
                      Save and test
                    </button>
                    {offerForget ? (
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
                        onClick={() => saveKey(true)}
                      >
                        {SETTINGS_COPY.forgetOldGateway}
                      </button>
                    ) : null}
                    {unifi?.configured ? (
                      <button
                        type="button"
                        className={CANCEL_BUTTON}
                        onClick={() => {
                          setPasting(false);
                          setApiKey("");
                          setOfferForget(false);
                        }}
                      >
                        Cancel
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="mt-3.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={PRIMARY_BUTTON}
                    onClick={() => {
                      setPasting(true);
                      setApiKey("");
                    }}
                  >
                    Replace key
                  </button>
                  <button
                    type="button"
                    className={SECONDARY_BUTTON}
                    onClick={() => void testConnection()}
                  >
                    Test connection
                  </button>
                </div>
              )}
              {probe ? <p className="mt-2.5 text-[14px]">{probe}</p> : null}
              {probeError ? <div className="mt-2.5"><ErrorNote notice={probeError} /></div> : null}
            </KeyCard>

            {unifi?.configured ? (
              <section className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--ff-hairline-card)] bg-[var(--ff-card)] px-[18px] py-[15px]" data-testid="settings-content-filtering">
                <div className="min-w-0 flex-[1_1_220px]">
                  <h2 className="text-[14px] font-semibold text-[var(--ff-ink)]">{FILTER_PLUGIN_COPY.title}</h2>
                  <p className="text-[14px] text-[var(--ff-muted)]">{FILTER_PLUGIN_COPY.sub}</p>
                </div>
                <Link href="/settings/content-filtering" className={SECONDARY_BUTTON}>
                  {FILTER_PLUGIN_COPY.open}
                </Link>
              </section>
            ) : null}
          </div>
        ) : null}

        {tab === "maintenance" ? <Maintenance /> : null}
      </div>

      {loginFor ? (
        <SheetFrame
          title={createLoginTitle(loginFor)}
          sub={createLoginLede(loginFor)}
          size="form"
          onClose={() => setLoginFor(null)}
          footer={
            <>
              <button type="button" className={CANCEL_BUTTON} onClick={() => setLoginFor(null)}>
                {SETTINGS_COPY.cancel}
              </button>
              <button
                type="button"
                disabled={!login.canCreate || creatingLogin}
                className={PRIMARY_BUTTON}
                onClick={() => {
                  const group = loginFor;
                  setCreatingLogin(true);
                  void createLogin(store.mutate, group, loginUser, pw1)
                    .then((result) => {
                      if (result) setLoginFor(null);
                    })
                    .finally(() => setCreatingLogin(false));
                }}
              >
                {SETTINGS_COPY.createLogin}
              </button>
            </>
          }
        >
          <NewLoginFields
            username={loginUser}
            password={pw1}
            confirm={pw2}
            onChange={(field, value) => (field === "username" ? setLoginUser(value) : field === "password" ? setPw1(value) : setPw2(value))}
          />
        </SheetFrame>
      ) : null}
    </>
  );
}

/**
 * Settings' Maintenance tab: the server's update and its schedule, and the household's backup.
 */
function Maintenance() {
  const { household, reload: reloadHousehold } = useAppData();
  const { settings, reload } = useUpdateSettings(request);
  // Reading the update settings has the server ask GitHub again when its check is stale; reread it then.
  const update = useUpdateCheck(request, settings !== null);
  // The new release serves new pages, so the browser reloads onto it; a page it already served only rereads.
  const onInstalled = (version: string) => (installedVersion(APP_VERSION, version) ? reload() : window.location.reload());
  return (
    <div className="grid grid-cols-1 items-start gap-[18px] xl:grid-cols-2">
      <div className="flex flex-col gap-[18px]">
        <UpdateContent update={update} install={{ settings, request, onChanged: reload, onInstalled }}>
          <UpdateScheduleCard settings={settings} request={request} timezone={household?.timezone ?? "America/New_York"} onChanged={reload} section />
        </UpdateContent>
      </div>
      <div className="flex flex-col gap-[18px]">
        {/* An import restores the update schedule too, so its card rereads it with the household. */}
        <BackupCard
          onImported={() => {
            // An import can bring another console, with a catalog of its own.
            forgetCatalogNames();
            reload();
            return reloadHousehold();
          }}
        />
      </div>
    </div>
  );
}

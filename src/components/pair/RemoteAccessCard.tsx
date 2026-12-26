"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState, type ReactNode } from "react";
import { ErrorNote } from "@/ui/ErrorNote";
import { api } from "@/lib/api";
import { apiErrorNotice, type ErrorNotice } from "@/lib/api-client";
import { askConfirm } from "@/components/ui/ConfirmHost";
import {
  CLOUDFLARE_AUTOMATIC_GUIDE,
  MY_DOMAIN_GUIDE,
  OWN_TRANSPORT,
  TAILSCALE_GUIDE,
  accessRollout,
  remoteChoice,
  removeRouteConfirm,
  remoteStatus,
  savedRoute,
  savedRoutes,
  shortPin,
  transportLabel,
  type RemoteChoice,
} from "@/lib/connection-routes";
import { pairCopy, pairedHereLabel, quickTunnelNote } from "@/lib/pair-device";
import type { ConnectionRoute, PairedPhone, RemoteAccess, RouteReachability } from "@/lib/types";
import { Icon } from "@/components/ui/Icon";
import { Marked, VALUE } from "@/ui/Marked";
import { Segmented } from "@/components/ui/Segmented";
import { CloudflareAdvanced } from "./CloudflareAdvanced";
import { PinCheck } from "./PinCheck";
import { RouteForm } from "./RouteForm";
import { CANCEL_BUTTON, FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from "./SheetFrame";

type Top = "off" | "quick" | "tailscale" | "cloudflare" | "myDomain";
type Cloudflare = "automatic" | "advanced";

const LINK = "inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)] underline";

function top(choice: RemoteChoice): Top {
  return choice === "cloudflareAutomatic" || choice === "cloudflareAdvanced" ? "cloudflare" : choice;
}

function Guide({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {children}
      <Icon name="arrow-square-out" size={14} />
    </a>
  );
}

function mono(text: string): ReactNode {
  return <span className="font-mono">{text}</span>;
}

/** The part of a sentence that opens Cloudflare's sign-in. */
function cloudflareLink(url: string) {
  return function link(text: string): ReactNode {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="font-semibold text-[var(--ff-accent)] underline">
        {text}
      </a>
    );
  };
}

/**
 * Remote access: the one route phones use to reach home from outside. Off publishes nothing; a
 * quick tunnel needs nothing at all; Tailscale and Cloudflare are permanent addresses; My domain
 * is any HTTPS address the household publishes itself. Switching publishes that route and turns
 * every other route off, on the server, in one step. In-home access, the inside address, is apart.
 */
export function RemoteAccessCard({
  tunnel,
  routes,
  phones,
  pairedThrough,
  onTunnel,
  onChange,
  routeLookup,
}: {
  tunnel: RemoteAccess | null;
  routes: ConnectionRoute[] | null;
  /** Every paired device, to show how far a route's Cloudflare Access token has reached. */
  phones: PairedPhone[];
  /** Active phones that paired through a route — the ones a switch away from it would strand. */
  pairedThrough: (routeId: string) => number;
  onTunnel: (tunnel: RemoteAccess) => void;
  /** Reloads the tunnel state and the routes after a change. */
  onChange: () => Promise<void>;
  /** Settings › Household › Finding home; unknown (undefined) on a server before it. */
  routeLookup?: boolean;
}) {
  const words = useWords();
  const { t } = words;
  const copy = pairCopy(words);
  const [choice, setChoice] = useState<RemoteChoice>("off");
  /** The saved route open in its form, if any. */
  const [editing, setEditing] = useState<string | null>(null);
  const [hostname, setHostname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorNotice | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  const [forgotten, setForgotten] = useState("");
  const [checking, setChecking] = useState(false);

  const published = routes?.find((route) => route.id === tunnel?.endpointId) ?? null;
  const publishedChoice = tunnel && routes ? remoteChoice(tunnel, routes) : "off";

  // Keep the picker in step with what the server publishes, once both answers are in.
  const stamp = tunnel && routes ? `${tunnel.mode}|${tunnel.status}|${tunnel.endpointId}|${tunnel.hostname}|${published?.kind}|${published?.transport}` : null;
  if (stamp && stamp !== seen) {
    setSeen(stamp);
    setChoice(publishedChoice);
    setEditing(null);
    if (!hostname && tunnel?.hostname) setHostname(tunnel.hostname);
  }

  /** Switching away from a route phones paired through asks first. */
  async function leaving(next: string | null): Promise<boolean> {
    if (!published || published.id === next) return true;
    const count = pairedThrough(published.id);
    if (!count) return true;
    return askConfirm({
      title: t("connect.switchTitle", { address: published.url }),
      message: t("connect.switchMessage", { count }),
      confirmLabel: t("connect.switch"),
    });
  }

  async function put(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ tunnel: RemoteAccess }>("/api/v1/connection/tunnel", { method: "PUT", body: JSON.stringify(body) });
      onTunnel(result.tunnel);
      // Follow the server's answer even when it didn't change, e.g. Off after an unsaved "My domain".
      setSeen(null);
      setEditing(null);
    } catch (caught) {
      setError(apiErrorNotice(caught, t("connect.remoteChangeFailed")));
    } finally {
      setBusy(false);
      await onChange();
    }
  }

  async function pickTop(next: Top) {
    setError(null);
    if (next === "off") {
      if (await leaving(null)) void put({ mode: "off" });
      return;
    }
    if (next === "quick") {
      if (await leaving(routes?.find((route) => route.kind === "quick")?.id ?? null)) void put({ mode: "quick" });
      return;
    }
    // The other choices only open their setup: nothing is published until one is used.
    if (top(choice) === next) return;
    const advancedOnly = !savedRoute("cloudflareAutomatic", routes ?? []) && savedRoute("cloudflareAdvanced", routes ?? []);
    setChoice(next === "cloudflare" ? (advancedOnly ? "cloudflareAdvanced" : "cloudflareAutomatic") : next);
    setEditing(null);
  }

  async function publishRoute(route: ConnectionRoute) {
    if (!(await leaving(route.id))) return;
    return put({ mode: "named", endpointId: route.id });
  }

  const noBinary = tunnel !== null && !tunnel.cloudflared;
  const status = remoteStatus(tunnel, undefined, words);
  const settingUp = tunnel?.status === "signing-in";
  const domainReady = Boolean(tunnel?.hostname) && hostname.trim().toLowerCase() === tunnel?.hostname;
  const isPublished = choice === publishedChoice && publishedChoice !== "off";
  const ownTransport = OWN_TRANSPORT[choice];
  const saved = savedRoutes(choice, routes ?? []);

  async function turnOffAccess(route: ConnectionRoute) {
    const go = await askConfirm({
      title: t("connect.accessOffTitle"),
      message: t("connect.accessOffMessage"),
      confirmLabel: t("connect.accessOffConfirm"),
      destructive: true,
    });
    if (!go) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/connection/endpoints/${route.id}`, { method: "PUT", body: JSON.stringify({ edgeAuth: "none" }) });
    } catch (caught) {
      setError(apiErrorNotice(caught, t("connect.accessOffFailed")));
    } finally {
      setBusy(false);
      await onChange();
    }
  }

  /** Removing the published route leaves nothing published: the server turns remote access off. */
  async function removeRoute(route: ConnectionRoute) {
    if (!(await askConfirm({ ...removeRouteConfirm(route, { published: route.id === published?.id, pairedCount: pairedThrough(route.id) }, words), destructive: true }))) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/connection/endpoints/${route.id}`, { method: "DELETE" });
    } catch (caught) {
      setError(apiErrorNotice(caught, t("connect.routeRemoveFailed")));
    } finally {
      setBusy(false);
      await onChange();
    }
  }

  /** A saved route, with a way to publish it again, to edit it and to remove it. */
  /** Asks FamilyFi to reach the published route now, as a phone would, and shows what it found. */
  async function checkPublished(route: ConnectionRoute) {
    setChecking(true);
    setError(null);
    try {
      const { reachability } = await api<{ reachability: RouteReachability }>(`/api/v1/connection/endpoints/${route.id}/check`, { method: "POST" });
      if (tunnel) onTunnel({ ...tunnel, reachability });
    } catch (caught) {
      setError(apiErrorNotice(caught, t("connect.routeCheckFailed")));
    } finally {
      setChecking(false);
    }
  }

  /** The published route's Check, which reaches it as a phone would (its pin included); otherwise a pinned route's own pin check. */
  function routeCheck(route: ConnectionRoute) {
    // Only a route with evidence to show has one to check: never the demo's.
    if (route.id === published?.id && tunnel?.reachability) {
      return (
        <button type="button" data-testid="route-check" className="font-semibold text-[var(--ff-accent)] disabled:opacity-40" disabled={busy || checking} onClick={() => void checkPublished(route)}>
          {checking ? t("connect.checking") : t("connect.check")}
        </button>
      );
    }
    return route.trustMode === "pinned" && route.spkiSha256 ? <PinCheck route={route} /> : null;
  }

  /** A saved route, with a way to publish it again and to edit it. */
  function savedCard(route: ConnectionRoute, detail: ReactNode, more?: ReactNode) {
    return (
      <div key={route.id} data-testid="saved-route" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[9px] border border-[var(--ff-hairline)] px-3 py-2.5">
        <div className="min-w-[200px] flex-1">
          <div className="font-mono break-all">{route.url}</div>
          <div className="mt-0.5 text-[var(--ff-muted)]">{detail}</div>
        </div>
        {route.id === published?.id ? null : (
          <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void publishRoute(route)}>
            {t("connect.useThisRoute")}
          </button>
        )}
        <button type="button" className="font-semibold text-[var(--ff-accent)]" disabled={busy} onClick={() => setEditing(route.id)}>
          {t("connect.edit")}
        </button>
        {more}
        <button type="button" className="font-semibold text-[var(--ff-danger)]" disabled={busy} onClick={() => void removeRoute(route)}>
          {t("connect.remove")}
        </button>
      </div>
    );
  }
  const loading = !tunnel || !routes;
  const tunnelChoice = choice === "quick" || choice === "cloudflareAutomatic";

  return (
    <section data-testid="remote-access" className="overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
        <div className="min-w-[200px] flex-1">
          <div className="text-[14px] font-semibold">{t("connect.remoteTitle")}</div>
          <div className="mt-0.5 text-[14px] text-[var(--ff-ink-2)]">{copy.remoteChoose}</div>
        </div>
        {tunnel && tunnel.status !== "off" ? (
          <span data-testid="remote-status" className="text-[14px] font-semibold" style={{ color: status.ink }}>
            {status.label}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-3 text-[14px] leading-5">
        <Segmented
          name={t("connect.remoteTitle")}
          value={top(choice)}
          grow
          onChange={pickTop}
          // Nothing is pickable until the server has said what is on, or its answer would undo the pick.
          segments={[
            { value: "off", label: t("connect.off"), disabled: busy || loading },
            { value: "quick", label: t("connect.wayQuick"), disabled: busy || loading || noBinary },
            { value: "cloudflare", label: t("connect.cloudflare"), disabled: busy || loading },
            { value: "tailscale", label: t("connect.wayTailscale"), disabled: busy || loading || settingUp },
            { value: "myDomain", label: t("connect.wayMyDomain"), disabled: busy || loading || settingUp },
          ]}
        />

        {choice === "off" ? <p className="text-[var(--ff-muted)]">{tunnel?.homeEndpointId ? copy.pairAtHome : copy.remoteOff}</p> : null}
        {choice === "off" && (settingUp || tunnel?.status === "starting") ? (
          // Forget domain's last step: one more sign-in, so FamilyFi can delete its tunnel and DNS record.
          <div data-testid="remote-login" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5">
            {settingUp ? (
              <>
                <div className="min-w-[200px] flex-1">
                  {tunnel?.loginUrl ? (
                    <Marked text={forgotten ? t("connect.forgottenSignIn", { domain: VALUE }) : t("connect.forgottenSignInUnknown")} mark={cloudflareLink(tunnel.loginUrl)} value={forgotten} />
                  ) : (
                    <>
                      {forgotten ? t("connect.forgotten", { domain: forgotten }) : t("connect.forgottenUnknown")}{" "}
                      <span className="text-[var(--ff-muted)]">{t("connect.askingCloudflare")}</span>
                    </>
                  )}
                </div>
                <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => void put({ mode: "off" })}>
                  {t("connect.keepThem")}
                </button>
              </>
            ) : (
              <span className="text-[var(--ff-muted)]">{t("connect.deletingTunnel")}</span>
            )}
          </div>
        ) : null}

        {choice === "quick" ? (
          <p className="text-[var(--ff-muted)]">
            {quickTunnelNote({ routeLookup, home: Boolean(tunnel?.homeEndpointId) }, words)}{" "}
            <Guide href={CLOUDFLARE_AUTOMATIC_GUIDE}>{t("connect.alertCloudflareGuide")}</Guide>
          </p>
        ) : null}

        {choice !== "off" && choice !== "quick" ? (
          <>
            {choice === "myDomain" ? (
              <p className="text-[var(--ff-muted)]">
                {t("connect.myDomainNote")}{" "}
                <Guide href={MY_DOMAIN_GUIDE}>{t("connect.myDomainGuide")}</Guide>
              </p>
            ) : null}
            {choice === "tailscale" ? (
              <p className="text-[var(--ff-muted)]">
                <Marked text={t("connect.tailscaleNote")} mark={mono} /> <Guide href={TAILSCALE_GUIDE}>{t("connect.tailscaleGuide")}</Guide>
              </p>
            ) : null}

            {ownTransport && choice !== "cloudflareAdvanced" ? (
              saved.length ? (
                saved.map((route) =>
                  editing === route.id ? (
                    <RouteForm
                      key={`${choice}-${route.id}`}
                      transport={ownTransport}
                      route={route}
                      routes={routes ?? []}
                      onSaved={publishRoute}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    savedCard(
                      route,
                      route.trustMode === "pinned" && route.spkiSha256 ? (
                        <Marked text={t("connect.savedPinned", { pin: VALUE })} value={mono(shortPin(route.spkiSha256))} />
                      ) : (
                        t("connect.savedSystem")
                      ),
                      routeCheck(route),
                    )
                  ),
                )
              ) : (
                <RouteForm key={`${choice}-new`} transport={ownTransport} routes={routes ?? []} onSaved={publishRoute} />
              )
            ) : null}

            {top(choice) === "cloudflare" ? (
              <Segmented
                name={t("connect.cloudflareSetup")}
                value={choice === "cloudflareAdvanced" ? "advanced" : ("automatic" as Cloudflare)}
                grow
                onChange={(next: Cloudflare) => {
                  setError(null);
                  setChoice(next === "advanced" ? "cloudflareAdvanced" : "cloudflareAutomatic");
                }}
                segments={[
                  { value: "automatic", label: t("connect.automatic"), disabled: busy || settingUp || noBinary },
                  { value: "advanced", label: t("connect.advanced"), disabled: busy || settingUp },
                ]}
              />
            ) : null}

            {choice === "cloudflareAdvanced" ? (
              saved.length ? (
                saved.map((route) => {
                  const protectedRoute = route.edgeAuth === "serviceToken";
                  return editing === route.id ? (
                    <CloudflareAdvanced
                      key={`advanced-${route.id}`}
                      route={route}
                      hasToken={protectedRoute}
                      routes={routes ?? []}
                      onSaved={publishRoute}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    savedCard(
                      route,
                      protectedRoute ? <AccessLine route={route} phones={phones} /> : t("connect.savedNoAccess"),
                      <>
                        {routeCheck(route)}
                        {protectedRoute ? (
                          <button type="button" className="font-semibold text-[var(--ff-danger)]" disabled={busy} onClick={() => void turnOffAccess(route)}>
                            {t("connect.accessOffConfirm")}
                          </button>
                        ) : null}
                      </>,
                    )
                  );
                })
              ) : (
                <CloudflareAdvanced key="advanced-new" routes={routes ?? []} onSaved={publishRoute} />
              )
            ) : null}

            {choice === "cloudflareAutomatic" ? (
              <div className="flex flex-col gap-2">
                <p className="text-[var(--ff-muted)]">
                  {t("connect.automaticNote")}
                </p>
                <label className="font-semibold text-[var(--ff-muted)]">
                  {t("connect.hostname")}
                  <input
                    className={`${FIELD} font-mono`}
                    value={hostname}
                    onChange={(event) => setHostname(event.target.value)}
                    placeholder="familyfi.example.com"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={settingUp}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {settingUp ? (
                    <button type="button" className={CANCEL_BUTTON} disabled={busy} onClick={() => void put({ mode: "off" })}>
                      {t("connect.cancel")}
                    </button>
                  ) : domainReady && isPublished ? null : (
                    <button
                      type="button"
                      className={PRIMARY_BUTTON}
                      disabled={busy || noBinary || !hostname.trim()}
                      onClick={async () => {
                        const domain = routes?.find((route) => route.kind === "domain");
                        if (await leaving(domainReady ? (domain?.id ?? null) : null)) void put({ mode: "named", hostname: hostname.trim() });
                      }}
                    >
                      {domainReady ? t("connect.turnOn") : t("connect.connectCloudflare")}
                    </button>
                  )}
                  {tunnel?.hostname && !settingUp ? (
                    <button
                      type="button"
                      className="text-[14px] font-semibold text-[var(--ff-danger)]"
                      disabled={busy}
                      onClick={async () => {
                        const go = await askConfirm({
                          title: t("connect.forgetTitle", { address: tunnel.hostname ?? "" }),
                          message: t("connect.forgetMessage"),
                          confirmLabel: t("connect.forget"),
                          destructive: true,
                        });
                        if (!go) return;
                        setForgotten(tunnel.hostname ?? "");
                        setHostname("");
                        void put({ mode: "off", forget: true });
                      }}
                    >
                      {t("connect.forget")}
                    </button>
                  ) : null}
                </div>
                {settingUp ? (
                  <div data-testid="remote-login" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5">
                    {tunnel?.loginUrl ? (
                      <span className="text-[var(--ff-muted)]">
                        <Marked text={t("connect.authorize", { hostname: VALUE })} mark={cloudflareLink(tunnel.loginUrl)} value={hostname.trim()} />
                      </span>
                    ) : (
                      <span className="text-[var(--ff-muted)]">{t("connect.askingCloudflare")}</span>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}

        {tunnel?.url && published ? (
          <div data-testid="published-route">
            {published.kind === "quick" ? (
              // Cloudflare picks this address, so it reads as a field nobody can edit, and wraps rather than cutting off on a phone.
              <div className="font-semibold text-[var(--ff-muted)]">
                {t("connect.reachHomeAt")}
                <div data-testid="remote-url" className={`${FIELD} bg-[var(--ff-note-fill)] font-mono break-all select-all`}>
                  {tunnel.url}
                </div>
              </div>
            ) : (
              <>
                <Marked
                  text={t("connect.reachHomeAtAddress", { address: VALUE })}
                  value={
                    <span data-testid="remote-url" className="font-mono break-all">
                      {tunnel.url}
                    </span>
                  }
                />{" "}
              </>
            )}
            <span className={published.kind === "quick" ? "mt-1 block text-[var(--ff-muted)]" : "text-[var(--ff-muted)]"}>
              {published.kind === "quick" ? "" : "· "}
              {published.kind === "own" ? transportLabel(published.transport, words) : published.kind === "quick" ? t("connect.wayQuick") : t("connect.transportCloudflare")}
              {pairedHereLabel(pairedThrough(published.id), phones.filter((phone) => phone.clientType === "me" && !phone.revokedAt && phone.pairedVia?.endpointId === published.id).length, words)}
            </span>
            {status.detail ? (
              <div data-testid="remote-detail" className="mt-0.5 text-[var(--ff-muted)]">
                {status.detail}
              </div>
            ) : null}
          </div>
        ) : null}
        {tunnel?.error ? <div className="font-semibold text-[var(--ff-danger)]">{tunnel.error}</div> : null}
        {error ? <ErrorNote notice={error} style={{ fontWeight: "600" }} /> : null}
        {noBinary && tunnelChoice ? (
          <div className="text-[var(--ff-muted)]">
            {t("connect.noCloudflared")}
          </div>
        ) : null}
        {tunnelChoice ? (
          <p className="text-[var(--ff-muted)]">
            {t("connect.tunnelOnlyApp")}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** The Access badge, the token's version, and how far it has reached the household's phones. */
function AccessLine({ route, phones }: { route: ConnectionRoute; phones: PairedPhone[] }) {
  const words = useWords();
  const { t } = words;
  const rollout = accessRollout(route, phones, undefined, words);
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span data-testid="access-badge" className="inline-flex items-center gap-1 rounded-full bg-[var(--ff-note-fill)] px-2 py-0.5 font-semibold text-[var(--ff-ink)]">
          <Icon name="shield-check" size={14} />
          {t("connect.cloudflareAccess")}
        </span>
        <span>{t("connect.accessToken", { version: route.edgeTokenVersion ?? "" })}</span>
      </span>
      <span data-testid="access-rollout" className={rollout.done ? undefined : "font-semibold text-[var(--ff-paused)]"}>
        {rollout.text}
      </span>
    </span>
  );
}

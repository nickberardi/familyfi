"use client";

import { useState, type ReactNode } from "react";
import { ErrorNote } from "@/ui/ErrorNote";
import { api } from "@/lib/api";
import { apiErrorNotice, type ErrorNotice } from "@/lib/api-client";
import { askConfirm } from "@/components/ui/ConfirmHost";
import {
  CLOUDFLARE_AUTOMATIC_GUIDE,
  ENDS_ASSISTANTS,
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
import { pairedHereLabel, PAIR_COPY } from "@/lib/pair-device";
import type { ConnectionRoute, PairedPhone, RemoteAccess, RouteReachability } from "@/lib/types";
import { Icon } from "@/components/ui/Icon";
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
}) {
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
      title: `Switch away from ${published.url}?`,
      message: `${count} device${count === 1 ? "" : "s"} paired through it. They can't reach FamilyFi once you switch, and must be paired again over the new route.`,
      confirmLabel: "Switch",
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
      setError(apiErrorNotice(caught, "Could not change remote access."));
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
  const status = remoteStatus(tunnel);
  const settingUp = tunnel?.status === "signing-in";
  const domainReady = Boolean(tunnel?.hostname) && hostname.trim().toLowerCase() === tunnel?.hostname;
  const isPublished = choice === publishedChoice && publishedChoice !== "off";
  const ownTransport = OWN_TRANSPORT[choice];
  const saved = savedRoutes(choice, routes ?? []);

  async function turnOffAccess(route: ConnectionRoute) {
    const go = await askConfirm({
      title: "Turn off Cloudflare Access for this route?",
      message: route.assistant
        ? `Phones stop sending the token, so remove the phones' Access application in Cloudflare too, or it turns them away. Assistants are no longer let in: ${ENDS_ASSISTANTS} Remove their Access application and hostname too, since nothing answers there any more.`
        : "Phones stop sending the token, so remove the Access application in Cloudflare too, or it turns them away.",
      confirmLabel: "Turn off Access",
      destructive: true,
    });
    if (!go) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/connection/endpoints/${route.id}`, { method: "PUT", body: JSON.stringify({ edgeAuth: "none", ...(route.assistant ? { assistant: null } : {}) }) });
    } catch (caught) {
      setError(apiErrorNotice(caught, "Could not turn off Cloudflare Access."));
    } finally {
      setBusy(false);
      await onChange();
    }
  }

  /** Removing the published route leaves nothing published: the server turns remote access off. */
  async function removeRoute(route: ConnectionRoute) {
    if (!(await askConfirm({ ...removeRouteConfirm(route, { published: route.id === published?.id, pairedCount: pairedThrough(route.id) }), destructive: true }))) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/connection/endpoints/${route.id}`, { method: "DELETE" });
    } catch (caught) {
      setError(apiErrorNotice(caught, "Could not remove this route."));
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
      setError(apiErrorNotice(caught, "Could not check this route."));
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
          {checking ? "Checking…" : "Check"}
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
            Use this route
          </button>
        )}
        <button type="button" className="font-semibold text-[var(--ff-accent)]" disabled={busy} onClick={() => setEditing(route.id)}>
          Edit
        </button>
        {more}
        <button type="button" className="font-semibold text-[var(--ff-danger)]" disabled={busy} onClick={() => void removeRoute(route)}>
          Remove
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
          <div className="text-[14px] font-semibold">Remote access</div>
          <div className="mt-0.5 text-[14px] text-[var(--ff-ink-2)]">{PAIR_COPY.remoteSub}</div>
        </div>
        {tunnel && tunnel.status !== "off" ? (
          <span data-testid="remote-status" className="text-[14px] font-semibold" style={{ color: status.ink }}>
            {status.label}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-3 text-[14px] leading-5">
        <Segmented
          name="Remote access"
          value={top(choice)}
          grow
          onChange={pickTop}
          // Nothing is pickable until the server has said what is on, or its answer would undo the pick.
          segments={[
            { value: "off", label: "Off", disabled: busy || loading },
            { value: "quick", label: "Quick tunnel", disabled: busy || loading || noBinary },
            { value: "tailscale", label: "Tailscale", disabled: busy || loading || settingUp },
            { value: "cloudflare", label: "Cloudflare", disabled: busy || loading },
            { value: "myDomain", label: "My domain", disabled: busy || loading || settingUp },
          ]}
        />

        {choice === "off" ? <p className="text-[var(--ff-muted)]">{PAIR_COPY.remoteOff}</p> : null}
        {choice === "off" && (settingUp || tunnel?.status === "starting") ? (
          // Forget domain's last step: one more sign-in, so FamilyFi can delete its tunnel and DNS record.
          <div data-testid="remote-login" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5">
            {settingUp ? (
              <>
                <div className="min-w-[200px] flex-1">
                  {forgotten || "Your domain"} is forgotten. FamilyFi&rsquo;s tunnel and DNS record for it are still in Cloudflare.{" "}
                  {tunnel?.loginUrl ? (
                    <>
                      <a href={tunnel.loginUrl} target="_blank" rel="noreferrer" className="font-semibold text-[var(--ff-accent)] underline">
                        Sign in to Cloudflare to delete them
                      </a>
                      , choose the domain it&rsquo;s on, then come back here.
                    </>
                  ) : (
                    <span className="text-[var(--ff-muted)]">Asking Cloudflare for a sign-in link…</span>
                  )}
                </div>
                <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => void put({ mode: "off" })}>
                  Keep them
                </button>
              </>
            ) : (
              <span className="text-[var(--ff-muted)]">Deleting FamilyFi&rsquo;s tunnel and DNS record in Cloudflare…</span>
            )}
          </div>
        ) : null}

        {choice === "quick" ? (
          <p className="text-[var(--ff-muted)]">
            A free Cloudflare quick tunnel: no account needed. Its address changes whenever FamilyFi restarts, and phones paired
            through it must then be paired again. Cloudflare offers quick tunnels for trying things out, without an uptime promise.
            For an address that stays the same, use Cloudflare on your own domain.{" "}
            <Guide href={CLOUDFLARE_AUTOMATIC_GUIDE}>Set up Cloudflare on your domain</Guide>
          </p>
        ) : null}

        {choice !== "off" && choice !== "quick" ? (
          <>
            {choice === "myDomain" ? (
              <p className="text-[var(--ff-muted)]">
                An address you publish yourself, through your own reverse proxy or tunnel. You provide its HTTPS certificate.{" "}
                <Guide href={MY_DOMAIN_GUIDE}>Set up a reverse proxy</Guide>
              </p>
            ) : null}
            {choice === "tailscale" ? (
              <p className="text-[var(--ff-muted)]">
                A <span className="font-mono">https://…ts.net</span> address from Tailscale Serve. Each device needs the Tailscale app in the
                same tailnet. Use Serve, never Funnel. <Guide href={TAILSCALE_GUIDE}>Set up the Tailscale sidecar</Guide>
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
                        <>
                          Pinned <span className="font-mono">{shortPin(route.spkiSha256)}</span>
                        </>
                      ) : (
                        "Ordinary certificate checks"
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
                name="Cloudflare setup"
                value={choice === "cloudflareAdvanced" ? "advanced" : ("automatic" as Cloudflare)}
                grow
                onChange={(next: Cloudflare) => {
                  setError(null);
                  setChoice(next === "advanced" ? "cloudflareAdvanced" : "cloudflareAutomatic");
                }}
                segments={[
                  { value: "automatic", label: "Automatic", disabled: busy || settingUp || noBinary },
                  { value: "advanced", label: "Advanced", disabled: busy || settingUp },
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
                      protectedRoute ? <AccessLine route={route} phones={phones} /> : "No Cloudflare Access: the tunnel alone guards this address",
                      <>
                        {routeCheck(route)}
                        {protectedRoute ? (
                          <button type="button" className="font-semibold text-[var(--ff-danger)]" disabled={busy} onClick={() => void turnOffAccess(route)}>
                            Turn off Access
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
                  A permanent address on a domain in your Cloudflare account. FamilyFi asks Cloudflare once for permission, creates the
                  tunnel and its DNS record, then keeps only that tunnel&rsquo;s key, encrypted. The Cloudflare sign-in itself is thrown
                  away straight after.
                </p>
                <label className="font-semibold text-[var(--ff-muted)]">
                  Hostname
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
                      Cancel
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
                      {domainReady ? "Turn on" : "Connect with Cloudflare"}
                    </button>
                  )}
                  {tunnel?.hostname && !settingUp ? (
                    <button
                      type="button"
                      className="text-[14px] font-semibold text-[var(--ff-danger)]"
                      disabled={busy}
                      onClick={async () => {
                        const go = await askConfirm({
                          title: `Forget ${tunnel.hostname}?`,
                          message: "FamilyFi deletes its tunnel key and turns remote access off, then asks you to sign in to Cloudflare once more so it can delete its tunnel and DNS record there.",
                          confirmLabel: "Forget domain",
                          destructive: true,
                        });
                        if (!go) return;
                        setForgotten(tunnel.hostname ?? "");
                        setHostname("");
                        void put({ mode: "off", forget: true });
                      }}
                    >
                      Forget domain
                    </button>
                  ) : null}
                </div>
                {settingUp ? (
                  <div data-testid="remote-login" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5">
                    {tunnel?.loginUrl ? (
                      <>
                        <a href={tunnel.loginUrl} target="_blank" rel="noreferrer" className="font-semibold text-[var(--ff-accent)] underline">
                          Open Cloudflare to authorize FamilyFi
                        </a>
                        <span className="text-[var(--ff-muted)]"> — pick the domain for {hostname.trim()}, then come back. This page updates by itself.</span>
                      </>
                    ) : (
                      <span className="text-[var(--ff-muted)]">Asking Cloudflare for a sign-in link…</span>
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
                Devices reach home at
                <div data-testid="remote-url" className={`${FIELD} bg-[var(--ff-note-fill)] font-mono break-all select-all`}>
                  {tunnel.url}
                </div>
              </div>
            ) : (
              <>
                Devices reach home at <span data-testid="remote-url" className="font-mono break-all">{tunnel.url}</span>{" "}
              </>
            )}
            <span className={published.kind === "quick" ? "mt-1 block text-[var(--ff-muted)]" : "text-[var(--ff-muted)]"}>
              {published.kind === "quick" ? "" : "· "}
              {published.kind === "own" ? transportLabel(published.transport) : published.kind === "quick" ? "Quick tunnel" : "Cloudflare Tunnel"}
              {pairedHereLabel(pairedThrough(published.id), phones.filter((phone) => phone.clientType === "me" && !phone.revokedAt && phone.pairedVia?.endpointId === published.id).length)}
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
            This server doesn&rsquo;t have cloudflared. The FamilyFi Docker image includes it; for development, install it with Homebrew.
          </div>
        ) : null}
        {tunnelChoice ? (
          <p className="text-[var(--ff-muted)]">
            Only the app&rsquo;s own requests go through the tunnel — this web page and its sign-in stay on your home network, and signing
            in from outside needs a paired phone.
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** The Access badge, the token's version, and how far it has reached the household's phones. */
function AccessLine({ route, phones }: { route: ConnectionRoute; phones: PairedPhone[] }) {
  const rollout = accessRollout(route, phones);
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span data-testid="access-badge" className="inline-flex items-center gap-1 rounded-full bg-[var(--ff-note-fill)] px-2 py-0.5 font-semibold text-[var(--ff-ink)]">
          <Icon name="shield-check" size={14} />
          Cloudflare Access
        </span>
        <span>Token {route.edgeTokenVersion}</span>
      </span>
      <span data-testid="access-rollout" className={rollout.done ? undefined : "font-semibold text-[var(--ff-paused)]"}>
        {rollout.text}
      </span>
      {route.assistant ? (
        <span data-testid="access-assistants">
          Assistants: <span className="font-mono break-all">{new URL(route.assistant.url).host}</span>
        </span>
      ) : null}
    </span>
  );
}

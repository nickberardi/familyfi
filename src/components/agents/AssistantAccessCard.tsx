"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ErrorNote } from "@/ui/ErrorNote";
import { api } from "@/lib/api";
import { apiErrorNotice, type ErrorNotice } from "@/lib/api-client";
import {
  ASSISTANT_CHOICES,
  ASSISTANT_COPY as COPY,
  AI_ASSISTANTS_GUIDE,
  CLOUDFLARE_ASSISTANT_GUIDE,
  ENDS_ASSISTANTS,
  MY_DOMAIN_GUIDE,
  assistantBlocker,
  assistantBlockerNotice,
  assistantMcpUrl,
  assistantStatus,
  endsAssistants,
  type AssistantAccess,
  type AssistantMode,
} from "@/lib/connection-routes";
import { publishedRoute } from "@/lib/pair-device";
import type { ConnectionRoute, RemoteAccess } from "@/lib/types";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { CopyRow } from "@/components/ui/CopyRow";
import { Icon } from "@/components/ui/Icon";
import { Segmented } from "@/components/ui/Segmented";
import { Alert } from "@/ui/Alert";
import { CANCEL_BUTTON, FIELD, PRIMARY_BUTTON } from "@/components/pair/SheetFrame";

/**
 * Pair Agent › Remote access for AI assistants: how an assistant in its maker's cloud reaches the MCP
 * address, apart from the address the household's devices use. Off; Same as devices (the devices'
 * published route, unless it is Tailscale or behind Cloudflare Access); My domain; or Cloudflare
 * Access with Managed OAuth. Each shows the MCP address to add as a custom connector, and the status
 * says only what FamilyFi has seen: the last call an assistant made through it.
 */
export function AssistantAccessCard() {
  const [access, setAccess] = useState<AssistantAccess | null>(null);
  const [devices, setDevices] = useState<{ url: string | null; route: ConnectionRoute | null }>({ url: null, route: null });
  // No choice shows until the saved one is read.
  const [choice, setChoice] = useState<AssistantMode | null>(null);
  const [url, setUrl] = useState("");
  const [teamDomain, setTeamDomain] = useState("");
  const [aud, setAud] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorNotice | null>(null);

  function show(next: AssistantAccess) {
    setAccess(next);
    setChoice(next.mode);
    setUrl(next.url ?? "");
    setTeamDomain(next.teamDomain ?? "");
    setAud(next.aud ?? "");
  }

  useEffect(() => {
    api<{ assistant: AssistantAccess }>("/api/v1/connection/assistant")
      .then((result) => show(result.assistant))
      .catch((caught) => setError(apiErrorNotice(caught, "Could not load remote access for assistants.")));
    Promise.all([
      api<{ tunnel: RemoteAccess }>("/api/v1/connection/tunnel"),
      api<{ endpoints: ConnectionRoute[] }>("/api/v1/connection/endpoints").catch(() => ({ endpoints: [] })),
    ])
      .then(([{ tunnel }, { endpoints }]) => setDevices({ url: tunnel.status === "running" ? tunnel.url : null, route: publishedRoute(tunnel, endpoints) }))
      .catch(() => undefined);
  }, []);

  // Until an assistant is seen, look again now and then, so a connector added with this page open shows
  // as reached. Only the status moves: the form keeps whatever is being typed.
  const waiting = access && access.mode !== "off" && !access.reachedAt ? access.mode : null;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      api<{ assistant: AssistantAccess }>("/api/v1/connection/assistant")
        .then(({ assistant }) => setAccess((current) => (current && current.mode === assistant.mode && current.url === assistant.url ? { ...current, reachedAt: assistant.reachedAt } : current)))
        .catch(() => undefined);
    }, 15_000);
    return () => clearInterval(timer);
  }, [waiting]);

  async function save(mode: AssistantMode) {
    const body =
      mode === "myDomain" ? { mode, url: url.trim() } : mode === "cloudflare" ? { mode, url: url.trim(), teamDomain: teamDomain.trim(), aud: aud.trim() } : { mode };
    // Leaving Cloudflare Access, or another team, disconnects the assistants it signed in.
    const saved = access?.mode === "cloudflare" && access.url && access.teamDomain && access.aud ? { url: access.url, teamDomain: access.teamDomain, aud: access.aud } : undefined;
    if (endsAssistants(saved, mode === "cloudflare" ? { teamDomain } : null)) {
      const ok = await askConfirm({
        title: mode === "cloudflare" ? "Change the team domain?" : "Stop using Cloudflare Access?",
        message: ENDS_ASSISTANTS,
        confirmLabel: mode === "cloudflare" ? "Change team domain" : "Stop using Cloudflare Access",
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      show((await api<{ assistant: AssistantAccess }>("/api/v1/connection/assistant", { method: "PUT", body: JSON.stringify(body) })).assistant);
    } catch (caught) {
      setError(apiErrorNotice(caught, "Could not save remote access for assistants."));
    } finally {
      setBusy(false);
    }
  }

  // Off and Same as devices take effect when picked, and the choice moves once they are saved; an
  // address is saved with its form.
  function pick(next: AssistantMode) {
    if (next === "off" || next === "devices") void save(next);
    else setChoice(next);
  }

  const status = access ? assistantStatus({ mode: access.mode, reachedAt: access.reachedAt }) : null;
  const blocker = choice === "devices" ? assistantBlocker(devices.route) : null;
  const applied = access?.mode === choice;
  const mcp = access && applied ? assistantMcpUrl(access, devices.url) : null;
  const dirty = !applied || url.trim() !== (access?.url ?? "") || teamDomain.trim() !== (access?.teamDomain ?? "") || aud.trim() !== (access?.aud ?? "");
  const ready = choice === "myDomain" ? Boolean(url.trim()) : Boolean(url.trim() && teamDomain.trim() && aud.trim());

  return (
    <section data-testid="assistant-access" className="overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
        <div className="min-w-[200px] flex-1">
          <div className="text-[14px] font-semibold">{COPY.title}</div>
          <div className="mt-0.5 text-[14px] text-[var(--ff-ink-2)]">{COPY.sub}</div>
        </div>
        {status ? (
          <span data-testid="assistant-status" className="text-[14px] font-semibold" style={{ color: status.ink }}>
            {status.label}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-3 text-[14px] leading-5">
        <Segmented
          name={COPY.title}
          value={choice as AssistantMode}
          grow
          onChange={pick}
          segments={ASSISTANT_CHOICES.map((item) => ({ ...item, disabled: busy || !access }))}
        />

        {choice === "off" ? <p className="text-[var(--ff-muted)]">{COPY.off}</p> : null}

        {choice === "devices" ? (
          blocker ? (
            <Alert tone="warning" title={assistantBlockerNotice(blocker).title} testID="assistant-blocked">
              {blocker === "tailscale" ? COPY.blockedTailscale : COPY.blockedAccess}
            </Alert>
          ) : devices.route?.kind === "quick" ? (
            <Alert tone="warning" title={COPY.quickTitle} testID="assistant-quick">
              {COPY.quick}
            </Alert>
          ) : (
            <p className="text-[var(--ff-muted)]">
              {devices.url ? COPY.devices : COPY.devicesOff} <Guide href={AI_ASSISTANTS_GUIDE}>Supported assistants</Guide>
            </p>
          )
        ) : null}

        {choice === "myDomain" || choice === "cloudflare" ? (
          <form
            className="flex flex-col gap-2.5"
            onSubmit={(event) => {
              event.preventDefault();
              void save(choice);
            }}
          >
            <p className="text-[var(--ff-muted)]">
              {choice === "myDomain" ? (
                <>
                  {COPY.myDomain} <span className="font-mono">{COPY.port}</span>. {COPY.myDomainEnd}
                </>
              ) : (
                COPY.cloudflare
              )}{" "}
              <Guide href={choice === "myDomain" ? MY_DOMAIN_GUIDE : CLOUDFLARE_ASSISTANT_GUIDE}>How to set it up</Guide>
            </p>
            <Field label={COPY.address} value={url} onChange={setUrl} placeholder="https://mcp.example.com" disabled={busy} />
            {choice === "cloudflare" ? (
              <>
                <Field label="Team domain" value={teamDomain} onChange={setTeamDomain} placeholder="example.cloudflareaccess.com" disabled={busy} />
                <Field label="AUD tag" value={aud} onChange={setAud} disabled={busy} />
              </>
            ) : null}
            {dirty ? (
              <div className="flex flex-wrap justify-end gap-2">
                {applied ? (
                  <button type="button" className={CANCEL_BUTTON} disabled={busy} onClick={() => access && show(access)}>
                    Cancel
                  </button>
                ) : null}
                <button type="submit" className={PRIMARY_BUTTON} disabled={busy || !ready}>
                  {busy ? "Saving…" : "Use this address"}
                </button>
              </div>
            ) : null}
          </form>
        ) : null}

        {mcp && !blocker && !dirty ? (
          <div className="flex flex-col gap-1.5">
            <CopyRow label={COPY.mcp} value={mcp} testId="assistant-mcp-address" />
            <p className="text-[var(--ff-muted)]">{COPY.mcpHint}</p>
          </div>
        ) : null}
        {error ? <ErrorNote notice={error} style={{ fontWeight: "600" }} /> : null}
      </div>
    </section>
  );
}

function Field({ label, value, onChange, placeholder, disabled }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; disabled?: boolean }) {
  return (
    <label className="font-semibold text-[var(--ff-muted)]">
      {label}
      <input className={`${FIELD} font-mono`} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} disabled={disabled} />
    </label>
  );
}

function Guide({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)] underline">
      {children}
      <Icon name="arrow-square-out" size={14} />
    </a>
  );
}

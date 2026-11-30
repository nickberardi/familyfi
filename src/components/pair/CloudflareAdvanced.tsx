"use client";

import { useState } from "react";
import { CLOUDFLARE_ASSISTANT_GUIDE, CLOUDFLARE_GUIDE, ENDS_ASSISTANTS, endsAssistants } from "@/lib/connection-routes";
import type { ConnectionRoute } from "@/lib/types";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { Icon } from "@/components/ui/Icon";
import { RouteForm } from "./RouteForm";
import { FIELD } from "./SheetFrame";

/**
 * A Cloudflare Tunnel the household runs, pointed at FamilyFi's phone-only gateway, and
 * optionally behind Cloudflare Access. With Access on, Cloudflare turns away any request
 * without the service token; FamilyFi hands the token to phones in the pairing code and their
 * signed manifest. Editing a protected route leaves the token as it is unless both halves
 * are pasted again — pasting a different token replaces it.
 */
export function CloudflareAdvanced({
  route,
  hasToken = false,
  routes,
  onSaved,
  onCancel,
}: {
  /** The saved route being edited, if any. */
  route?: ConnectionRoute;
  /** Whether the route being edited already has an Access token. */
  hasToken?: boolean;
  routes: readonly ConnectionRoute[];
  onSaved: (route: ConnectionRoute) => Promise<void>;
  onCancel?: () => void;
}) {
  const [protect, setProtect] = useState(hasToken);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const pasted = Boolean(clientId.trim() && clientSecret.trim());
  const partial = Boolean(clientId.trim()) !== Boolean(clientSecret.trim());
  const [letAssistants, setLetAssistants] = useState(Boolean(route?.assistant));
  const [assistantUrl, setAssistantUrl] = useState(route?.assistant?.url ?? "");
  const [teamDomain, setTeamDomain] = useState(route?.assistant?.teamDomain ?? "");
  const [aud, setAud] = useState(route?.assistant?.aud ?? "");
  const assistantReady = Boolean(assistantUrl.trim() && teamDomain.trim() && aud.trim());

  let extraBody: Record<string, unknown> = {};
  if (protect) extraBody = pasted ? { edgeAuth: "serviceToken", serviceToken: { clientId: clientId.trim(), clientSecret: clientSecret.trim() } } : { edgeAuth: "serviceToken" };
  else if (hasToken) extraBody = { edgeAuth: "none" };
  // Assistants are let in beside Access, so turning Access off turns them off too.
  if (protect && letAssistants) extraBody = { ...extraBody, assistant: { url: assistantUrl.trim(), teamDomain: teamDomain.trim(), aud: aud.trim() } };
  else if (route?.assistant) extraBody = { ...extraBody, assistant: null };
  const ending = endsAssistants(route?.assistant, protect && letAssistants ? { teamDomain } : null);
  const confirmSave = ending
    ? () =>
        askConfirm({
          title: protect && letAssistants ? "Change the team domain?" : "Stop letting assistants in?",
          message: ENDS_ASSISTANTS,
          confirmLabel: "Save",
          destructive: true,
        })
    : undefined;

  return (
    <div data-testid="cloudflare-advanced" className="flex flex-col gap-3">
      <p className="text-[var(--ff-muted)]">
        A tunnel you run in your own Cloudflare account. Point its published application route at FamilyFi&rsquo;s remote access port,{" "}
        <span className="font-mono">http://app:7002</span> (<span className="font-mono">FAMILYFI_REMOTE_ACCESS_PORT</span>) — never at
        the app itself. <Guide />
      </p>
      <RouteForm
        transport="cloudflare"
        route={route}
        routes={routes}
        onSaved={onSaved}
        onCancel={onCancel}
        extraBody={extraBody}
        confirmSave={confirmSave}
        canSave={(!protect || pasted || (hasToken && !partial)) && (!protect || !letAssistants || assistantReady)}
        extra={
          <div className="flex flex-col gap-2.5">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={protect} onChange={(event) => setProtect(event.target.checked)} />
              Protect with Cloudflare Access
            </label>
            {protect ? (
              <div className="flex flex-col gap-2.5 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-3">
                <p className="leading-5 text-[var(--ff-muted)]">
                  Paste the service token from your Access application&rsquo;s Service Auth policy. Phones get it in the pairing code and
                  send it only to this address.
                  {hasToken ? " Leave both blank to keep the current token; paste a new one to replace it." : ""}
                </p>
                <label className="font-semibold text-[var(--ff-muted)]">
                  Client ID
                  <input
                    className={`${FIELD} font-mono`}
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="….access"
                  />
                </label>
                <label className="font-semibold text-[var(--ff-muted)]">
                  Client Secret
                  <input
                    className={`${FIELD} font-mono`}
                    type="password"
                    value={clientSecret}
                    onChange={(event) => setClientSecret(event.target.value)}
                    autoComplete="new-password"
                    spellCheck={false}
                  />
                </label>
              </div>
            ) : null}
            {protect ? (
              <LetAssistantsIn
                on={letAssistants}
                onToggle={setLetAssistants}
                url={assistantUrl}
                onUrl={setAssistantUrl}
                teamDomain={teamDomain}
                onTeamDomain={setTeamDomain}
                aud={aud}
                onAud={setAud}
              />
            ) : null}
          </div>
        }
      />
    </div>
  );
}

/**
 * Let assistants in: AI assistants can't hold the phones' service token, so they reach the MCP
 * address at a second hostname on the same tunnel, behind its own Cloudflare Access application with Managed
 * OAuth. FamilyFi needs that address, and the team domain and AUD tag to check Cloudflare's JWT.
 */
function LetAssistantsIn(props: {
  on: boolean;
  onToggle: (on: boolean) => void;
  url: string;
  onUrl: (value: string) => void;
  teamDomain: string;
  onTeamDomain: (value: string) => void;
  aud: string;
  onAud: (value: string) => void;
}) {
  return (
    <div data-testid="let-assistants-in" className="flex flex-col gap-2.5">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={props.on} onChange={(event) => props.onToggle(event.target.checked)} />
        Let assistants in
      </label>
      {props.on ? (
        <div className="flex flex-col gap-2.5 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-3">
          <p className="leading-5 text-[var(--ff-muted)]">
            For AI assistants. Add a second hostname to this tunnel, pointed at the same port, with its own Cloudflare Access application and Managed
            OAuth turned on. Cloudflare signs the assistant in; it then connects once with a Rules only or Read only code. <AssistantGuide />
          </p>
          <label className="font-semibold text-[var(--ff-muted)]">
            Assistant address
            <input
              className={`${FIELD} font-mono`}
              value={props.url}
              onChange={(event) => props.onUrl(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              inputMode="url"
              placeholder="https://mcp.example.com"
            />
          </label>
          <label className="font-semibold text-[var(--ff-muted)]">
            Team domain
            <input
              className={`${FIELD} font-mono`}
              value={props.teamDomain}
              onChange={(event) => props.onTeamDomain(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="example.cloudflareaccess.com"
            />
          </label>
          <label className="font-semibold text-[var(--ff-muted)]">
            AUD tag
            <input
              className={`${FIELD} font-mono`}
              value={props.aud}
              onChange={(event) => props.onAud(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}

function AssistantGuide() {
  return (
    <a href={CLOUDFLARE_ASSISTANT_GUIDE} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)] underline">
      How to set it up
      <Icon name="arrow-square-out" size={14} />
    </a>
  );
}

function Guide() {
  return (
    <a href={CLOUDFLARE_GUIDE} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)] underline">
      Set up the tunnel
      <Icon name="arrow-square-out" size={14} />
    </a>
  );
}

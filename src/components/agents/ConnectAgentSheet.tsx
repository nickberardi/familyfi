"use client";

import { useEffect, useState } from "react";
import { AGENT_KINDS, AGENT_SCOPES, agentPrompt, HOME_ASSISTANT_ADD_URL, HOME_ASSISTANT_MARKETPLACE_URL } from "@/lib/agent-prompt";
import { api } from "@/lib/api";
import { homeAddress, type HomeAccess } from "@/lib/connection-routes";
import { countdown } from "@/lib/connection-routes";
import { CopyRow } from "@/components/ui/CopyRow";
import { Segmented } from "@/components/ui/Segmented";
import { useAppData } from "@/components/AppDataProvider";
import { Icon } from "@/components/ui/Icon";
import { usePairingCode } from "@/components/pair/pairing-code-session";
import { CANCEL_BUTTON, FIELD, PRIMARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";

/**
 * Connect an agent: Home Assistant, or an AI agent named and given a scope. Home Assistant always has
 * full access and gets the bare pairing code, with a link that opens its Add FamilyFi screen; an AI
 * agent gets a prompt to paste. Either code is single-use; closing the sheet or making a new one
 * cancels a code nobody claimed.
 */
export function ConnectAgentSheet({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  // An agent acts as whoever connects it, and nothing acts as the built-in admin.
  const recovery = useAppData().session?.kind === "recovery";
  const [kind, setKind] = useState<"home-assistant" | "ai">("ai");
  const homeAssistant = kind === "home-assistant";
  const [name, setName] = useState("AI agent");
  const [scope, setScope] = useState<"agent:full" | "agent:readOnly">("agent:full");
  const { issued, state, expired, claimed, remaining, error, busy, generate } = usePairingCode({
    body: () => (homeAssistant ? { clientType: "agent", displayName: "Home Assistant", scope: "agent:full" } : { clientType: "agent", displayName: name.trim(), scope }),
    onClaimed: onConnected,
  });

  // Home access says whether there is an address an agent can reach without a sign-in page.
  const [home, setHome] = useState<HomeAccess | null>(null);
  useEffect(() => {
    api<{ home: HomeAccess }>("/api/v1/connection/home")
      .then((result) => setHome(result.home))
      .catch(() => setHome(null));
  }, []);
  const unsafe = home !== null && homeAddress(home) === null;
  const homeLink = <span className="font-semibold">Home access</span>;
  const warning = unsafe ? (
    <p data-testid="agent-home-warning" role="status" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px]">
      <span className="font-semibold">Set your home network address.</span> This page isn&rsquo;t on your home network, so the agent may not get
      through it, for example behind a sign-in such as Cloudflare Access. Close this, set the address under {homeLink}, then connect the agent again.
    </p>
  ) : null;

  // A link out to Home Assistant opens another site in a new tab: accent text with the out-arrow, on its
  // own line, drawn as Pair Device's other links out are (RemoteAccessCard's guide). Not the shared
  // ExternalLink: the unit tests render this sheet without react-native-web's .web files, where it fails.
  const outLink = (href: string, label: string, testId: string) => (
    <p className="text-[14px]">
      <a href={href} target="_blank" rel="noreferrer" data-testid={testId} className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)]">
        {label}
        <Icon name="arrow-square-out" size={14} />
      </a>
    </p>
  );

  const recoveryNote = recovery ? (
    <p data-testid="agent-recovery-note" role="status" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px]">
      <span className="font-semibold">Sign in as yourself to connect an agent.</span> An agent acts as the adult who connects it, and nothing
      acts as the built-in admin. Sign out, then sign in with your own administrator account.
    </p>
  ) : null;

  const errorLine = error ? (
    <p role="alert" className="text-[14px] font-semibold text-[var(--ff-danger)]">
      {error}
    </p>
  ) : null;

  if (!issued) {
    return (
      <SheetFrame
        title="Connect an agent"
        size="form"
        sub={
          homeAssistant
            ? "Makes a code for Home Assistant on your home network. It has full access: it can block and unblock, answer asks and install updates, and you can revoke it here. It never sees your password."
            : "Makes a prompt for an AI agent on your home network, such as Claude Desktop, Claude Code or Codex. The agent gets its own access, which you can revoke here. It never sees your password."
        }
        onClose={onClose}
        footer={
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy || recovery || (!homeAssistant && !name.trim())} onClick={() => void generate()}>
              {homeAssistant ? "Show code" : "Show prompt"}
            </button>
          </>
        }
      >
        <div className="text-[14px] font-semibold text-[var(--ff-muted)]">
          What to connect
          <div className="mt-1">
            <Segmented name="What to connect" value={kind} segments={AGENT_KINDS} onChange={setKind} grow />
          </div>
        </div>
        {homeAssistant ? (
          <>
            <p className="text-[14px] text-[var(--ff-muted)]">Install the FamilyFi integration in Home Assistant first.</p>
            {outLink(HOME_ASSISTANT_MARKETPLACE_URL, "FamilyFi in the Marketplace", "agent-ha-marketplace")}
          </>
        ) : (
          <>
            <label className="text-[14px] font-semibold text-[var(--ff-muted)]">
              Agent
              <input className={FIELD} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
            </label>
            <div className="text-[14px] font-semibold text-[var(--ff-muted)]">
              What it may do
              <div className="mt-1">
                <Segmented name="What the agent may do" value={scope} segments={AGENT_SCOPES} onChange={setScope} grow />
              </div>
              <p className="mt-1.5 font-normal">{AGENT_SCOPES.find((option) => option.value === scope)?.detail}</p>
            </div>
          </>
        )}
        <p className="text-[14px] text-[var(--ff-muted)]">
          {homeAssistant ? "Home Assistant can't" : "No agent can"} change accounts, gateway settings, remote access or paired devices.
        </p>
        {recoveryNote ?? warning}
        {errorLine}
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      size="form"
      title={claimed ? (homeAssistant ? "Home Assistant connected" : "Agent connected") : homeAssistant ? "Paste this code into Home Assistant" : "Paste this into your agent"}
      sub={
        claimed
          ? `${state?.device?.displayName ?? "The agent"} is connected. It acts as you, ${homeAssistant ? "with full access" : "within its scope"}.`
          : homeAssistant
            ? "Open Home Assistant, add FamilyFi and paste the code. This sheet updates when it connects."
            : "The agent reads the guide, then connects with the code. This sheet updates when it does."
      }
      onClose={onClose}
      footer={
        claimed ? (
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={() => void generate()}>
              New code
            </button>
          </>
        )
      }
    >
      {claimed ? (
        <p data-testid="agent-connected" className="rounded-[9px] bg-[var(--ff-on-tint)] px-3 py-2.5 text-[14px] font-semibold text-[var(--ff-on-ink)]">
          Connected {state?.device?.displayName ?? ""} ✓
        </p>
      ) : (
        <>
          {homeAssistant ? (
            <>
              <CopyRow label="Pairing code" value={issued.code} testId="agent-code" />
              {outLink(HOME_ASSISTANT_ADD_URL, "Open Home Assistant", "agent-ha-open")}
            </>
          ) : (
            <>
              <p data-testid="agent-claude-desktop" className="text-[14px] text-[var(--ff-muted)]">
                Using Claude Desktop?{" "}
                <a href="/mcp/familyfi.mcpb" download="FamilyFi.mcpb" className="font-semibold text-[var(--ff-accent)] underline">
                  Download the FamilyFi extension
                </a>
                , open the file to install it, then paste the prompt into a new chat.
              </p>
              <CopyRow label="Prompt" value={agentPrompt(issued.url ?? window.location.origin, issued.code)} testId="agent-prompt" />
            </>
          )}
          <p data-testid="agent-address" className="text-[14px] text-[var(--ff-muted)]">
            {homeAssistant ? "Home Assistant" : "The agent"} connects at <span className="font-mono break-all">{issued.url ?? window.location.origin}</span>. Change it under {homeLink}.
          </p>
          {warning}
          <p data-testid="agent-countdown" className="text-[14px] text-[var(--ff-muted)]">
            {expired ? "This code expired. Make a new one." : `The code works once and expires in ${countdown(remaining)}.`}
          </p>
        </>
      )}
      {errorLine}
    </SheetFrame>
  );
}

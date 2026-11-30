"use client";

import { useEffect, useState } from "react";
import { AGENT_SCOPES, agentPrompt } from "@/lib/agent-prompt";
import { agentMayUseRemoteAccess, type AgentScope } from "@/lib/client-type";
import { api } from "@/lib/api";
import { assistantBlocker, assistantMcpUrl, assistantBlockerNotice, type AssistantAccess, AI_ASSISTANTS_GUIDE, CLOUDFLARE_ASSISTANT_GUIDE, homeAddress, type HomeAccess } from "@/lib/connection-routes";
import { publishedRoute } from "@/lib/pair-device";
import type { ConnectionRoute } from "@/lib/types";
import { countdown } from "@/lib/connection-routes";
import { CopyRow } from "@/components/ui/CopyRow";
import { Icon } from "@/components/ui/Icon";
import { Alert } from "@/ui/Alert";
import { Segmented } from "@/components/ui/Segmented";
import { useAppData } from "@/components/AppDataProvider";
import { usePairingCode } from "@/components/pair/pairing-code-session";
import { CANCEL_BUTTON, FIELD, PRIMARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";

/**
 * Connect an agent: name it and choose its scope, then show the prompt to paste into it. The prompt
 * carries a single-use pairing code; closing the sheet or making a new one cancels a code nobody claimed.
 */
export function ConnectAgentSheet({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  // An agent acts as whoever connects it, and nothing acts as the built-in admin.
  const recovery = useAppData().session?.kind === "recovery";
  const [name, setName] = useState("AI agent");
  const [scope, setScope] = useState<AgentScope>("agent:full");
  const { issued, state, expired, claimed, remaining, error, busy, generate } = usePairingCode({
    body: () => ({ clientType: "agent", displayName: name.trim(), scope }),
    onClaimed: onConnected,
  });

  // In-home access says whether there is an address an agent can reach without a sign-in page.
  const [home, setHome] = useState<HomeAccess | null>(null);
  const [remote, setRemote] = useState<string | null>(null);
  const [blocker, setBlocker] = useState<"tailscale" | "access" | null>(null);
  // Remote access for AI assistants, on Pair Agent: Off, the devices' route, or an address of their own.
  const [access, setAccess] = useState<AssistantAccess | null>(null);
  useEffect(() => {
    api<{ home: HomeAccess }>("/api/v1/connection/home")
      .then((result) => setHome(result.home))
      .catch(() => setHome(null));
    api<{ assistant: AssistantAccess }>("/api/v1/connection/assistant")
      .then((result) => setAccess(result.assistant))
      .catch(() => setAccess(null));
    // Remote access's address, where an assistant in its own cloud finds the MCP address when it uses
    // the devices' route, and whether that route lets an assistant through at all.
    Promise.all([
      api<{ tunnel: { status: string; url: string | null; endpointId: string | null } }>("/api/v1/connection/tunnel"),
      api<{ endpoints: ConnectionRoute[] }>("/api/v1/connection/endpoints").catch(() => ({ endpoints: [] })),
    ])
      .then(([{ tunnel }, { endpoints }]) => {
        setRemote(tunnel.status === "running" ? tunnel.url : null);
        const published = publishedRoute(tunnel, endpoints);
        setBlocker(assistantBlocker(published));
      })
      .catch(() => setRemote(null));
  }, []);
  const mode = access?.mode ?? "devices";
  const mcp = assistantMcpUrl({ mode, url: access?.url ?? null }, remote);
  const unsafe = home !== null && homeAddress(home) === null;
  // In-home access is edited in Settings › Household.
  const homeLink = <span className="font-semibold">Settings › Household › In-home access</span>;
  const warning = unsafe ? (
    <p data-testid="agent-home-warning" role="status" className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 text-[14px]">
      <span className="font-semibold">Set your home network address.</span> This page isn&rsquo;t on your home network, so the agent may not get
      through it, for example behind a sign-in such as Cloudflare Access. Close this, set the address in {homeLink}, then connect the agent again.
    </p>
  ) : null;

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
        sub="Makes a prompt for an AI agent on your home network, or an AI assistant through remote access. The agent gets its own access, which you can revoke here. It never sees your password."
        onClose={onClose}
        footer={
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy || recovery || !name.trim()} onClick={() => void generate()}>
              Show prompt
            </button>
          </>
        }
      >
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
          <p className="mt-1.5 font-normal">No agent can change accounts, gateway settings, remote access or paired devices.</p>
        </div>
        {recoveryNote ?? warning}
        {errorLine}
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      size="form"
      title={claimed ? "Agent connected" : "Paste this into your agent"}
      sub={
        claimed
          ? `${state?.device?.displayName ?? "The agent"} is connected. It acts as you, within its scope.`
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
          <p data-testid="agent-claude-desktop" className="text-[14px] text-[var(--ff-muted)]">
            Using Claude Desktop?{" "}
            <a href="/mcp/familyfi.mcpb" download="FamilyFi.mcpb" className="font-semibold text-[var(--ff-accent)] underline">
              Download the FamilyFi extension
            </a>
            , open the file to install it, then paste the prompt into a new chat.
          </p>
          <CopyRow label="Prompt" value={agentPrompt(issued.url ?? window.location.origin, issued.code)} testId="agent-prompt" />
          {!agentMayUseRemoteAccess(scope) ? (
            <Alert tone="warning" title="Not for AI assistants" testID="agent-mcp">
              Full access works on your home network only, and AI assistants connect from the internet. To connect one, cancel and connect again with Rules only or Read only.
            </Alert>
          ) : mode === "off" ? (
            <p data-testid="agent-mcp" className="text-[14px] text-[var(--ff-muted)]">
              AI assistants can&rsquo;t connect from the internet: <span className="font-semibold">Remote access for AI assistants</span> is off on this page.
            </p>
          ) : mode === "devices" && remote && blocker ? (
            <Alert tone="warning" title={assistantBlockerNotice(blocker).title} testID="agent-mcp">
              {assistantBlockerNotice(blocker).body}
              {blocker === "access" ? (
                <>
                  {" "}
                  <AssistantGuide>How to let assistants in</AssistantGuide>
                </>
              ) : null}
            </Alert>
          ) : mode === "cloudflare" && mcp ? (
            <>
              <p data-testid="agent-mcp" className="text-[14px] text-[var(--ff-muted)]">
                Using an AI assistant? Add this address as a custom connector and sign in with Cloudflare, then paste the prompt into a chat.
                It connects once and stays connected until you disconnect it. <AssistantGuide>Step-by-step guide</AssistantGuide>
              </p>
              <CopyRow label="MCP address" value={mcp} testId="agent-mcp-address" />
            </>
          ) : mcp ? (
            <>
              <p data-testid="agent-mcp" className="text-[14px] text-[var(--ff-muted)]">
                Using an AI assistant? Add this address as a custom connector, then paste the prompt when FamilyFi asks for a pairing code.{" "}
                <AssistantGuide href={AI_ASSISTANTS_GUIDE}>Supported assistants</AssistantGuide>
              </p>
              <CopyRow label="MCP address" value={mcp} testId="agent-mcp-address" />
            </>
          ) : (
            <p data-testid="agent-mcp" className="text-[14px] text-[var(--ff-muted)]">
              To connect an AI assistant, turn on <span className="font-semibold">Remote access</span> first. They connect from the internet, not your home network.
            </p>
          )}
          <p data-testid="agent-address" className="text-[14px] text-[var(--ff-muted)]">
            The agent connects at <span className="font-mono break-all">{issued.url ?? window.location.origin}</span>. Change it in {homeLink}.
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

/** A wiki guide for AI assistants, opened beside FamilyFi: by default, letting them through Cloudflare Access. */
function AssistantGuide({ children, href = CLOUDFLARE_ASSISTANT_GUIDE }: { children: string; href?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" data-testid="agent-assistant-guide" className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)] underline">
      {children}
      <Icon name="arrow-square-out" size={14} />
    </a>
  );
}

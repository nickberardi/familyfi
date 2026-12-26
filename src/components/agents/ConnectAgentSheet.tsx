"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AGENT_PLACES, agentPrompt, agentScopesFor, assistantMessage, type AgentPlace } from "@/lib/agent-prompt";
import type { AgentScope } from "@/lib/client-type";
import { api } from "@/lib/api";
import { ASSISTANT_COPY, assistantBlocker, assistantMcpUrl, assistantBlockerNotice, type AssistantAccess, AI_ASSISTANTS_GUIDE, CLOUDFLARE_ASSISTANT_GUIDE, homeAddress, type HomeAccess } from "@/lib/connection-routes";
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
 * Connect an agent: choose where it runs (an AI assistant from the internet, or an app on a computer
 * at home), name it and choose its scope, then show the steps for that place. The steps carry a
 * single-use pairing code; closing the sheet or making a new one cancels a code nobody claimed.
 */
export function ConnectAgentSheet({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  // An agent acts as whoever connects it, and nothing acts as the built-in admin.
  const recovery = useAppData().session?.kind === "recovery";
  const [place, setPlace] = useState<AgentPlace>("assistant");
  // Null until the person types a name: until then it is the place's own.
  const [typedName, setName] = useState<string | null>(null);
  const name = typedName ?? (place === "assistant" ? "AI assistant" : "AI agent");
  const [scope, setScope] = useState<AgentScope>("agent:rulesOnly");
  const scopes = agentScopesFor(place);
  const choosePlace = (next: AgentPlace) => {
    setPlace(next);
    // Full access works on the home network only; each place starts on its widest scope.
    setScope(next === "home" ? "agent:full" : "agent:rulesOnly");
  };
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
  // Both reads settled, so the sheet can say whether an assistant can get in at all.
  const [assistantRead, setAssistantRead] = useState(false);
  const [routeRead, setRouteRead] = useState(false);
  useEffect(() => {
    api<{ home: HomeAccess }>("/api/v1/connection/home")
      .then((result) => setHome(result.home))
      .catch(() => setHome(null));
    api<{ assistant: AssistantAccess }>("/api/v1/connection/assistant")
      .then((result) => setAccess(result.assistant))
      .catch(() => setAccess(null))
      .finally(() => setAssistantRead(true));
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
      .catch(() => setRemote(null))
      .finally(() => setRouteRead(true));
  }, []);
  const mode = access?.mode ?? "devices";
  const mcp = assistantMcpUrl({ mode, url: access?.url ?? null }, remote);
  const unsafe = home !== null && homeAddress(home) === null;
  // In-home access is edited in Settings › Household.
  const homeLink = <span className="font-semibold">Settings › Household › In-home access</span>;
  // The home address matters only to an agent on the home network.
  const warning =
    place === "home" && unsafe ? (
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

  // Why an AI assistant can't connect from the internet yet, if it can't: shown before a code is made,
  // which it could never use.
  const assistantNotice = !assistantRead || !routeRead || (mcp && !(mode === "devices" && remote && blocker)) ? null : mode === "devices" && remote && blocker ? (
    <Alert
      tone="warning"
      title={assistantBlockerNotice(blocker).title}
      testID="agent-mcp"
      action={blocker === "access" ? { label: "How to let assistants in", href: CLOUDFLARE_ASSISTANT_GUIDE, testID: "agent-assistant-guide" } : undefined}
    >
      {assistantBlockerNotice(blocker).body}
    </Alert>
  ) : (
    <Alert tone="warning" title="AI assistants can’t connect yet" testID="agent-mcp">
      {`${mode === "off" ? ASSISTANT_COPY.sheetOff : ASSISTANT_COPY.sheetNoRemote} For an agent at home, choose Home computer.`}
    </Alert>
  );
  // Until both reads settle, an assistant's code waits too, so none is made that it can't use.
  const blocked = place === "assistant" && (!assistantRead || !routeRead || assistantNotice !== null);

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
        onClose={onClose}
        footer={
          <>
            <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={PRIMARY_BUTTON} disabled={busy || recovery || blocked || !name.trim()} onClick={() => void generate()}>
              Continue
            </button>
          </>
        }
      >
        <div>
          <Segmented name="Where the agent runs" value={place} segments={AGENT_PLACES} onChange={choosePlace} grow />
          <p data-testid="agent-place" className="mt-1.5 text-[14px] text-[var(--ff-muted)]">
            {AGENT_PLACES.find((option) => option.value === place)?.detail}
          </p>
        </div>
        <label className="text-[14px] font-semibold text-[var(--ff-muted)]">
          Name
          <input className={FIELD} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="text-[14px] font-semibold text-[var(--ff-muted)]">
          What it may do
          <div className="mt-1">
            <Segmented name="What the agent may do" value={scope} segments={scopes} onChange={setScope} grow />
          </div>
          <p className="mt-1.5 font-normal">{scopes.find((option) => option.value === scope)?.detail}</p>
        </div>
        {recoveryNote ?? (place === "assistant" ? assistantNotice : warning)}
        {errorLine}
      </SheetFrame>
    );
  }

  const homeUrl = issued.url ?? window.location.origin;
  const expiry = expired ? "This code expired. Make a new one." : `The code works once and expires in ${countdown(remaining)}.`;
  const muted = "text-[14px] text-[var(--ff-muted)]";

  // Where an AI assistant connects from the internet, or why it can't yet.
  const assistantSteps = assistantNotice ?? (
    mcp ? (
      <Steps>
        <Step n={1}>
          <p data-testid="agent-mcp" className={muted}>
            {mode === "cloudflare" ? (
              <>
                Add FamilyFi as a custom connector with this address, then sign in with Cloudflare. <AssistantGuide>Step-by-step guide</AssistantGuide>
              </>
            ) : (
              <>
                Add FamilyFi as a custom connector with this address. <AssistantGuide href={AI_ASSISTANTS_GUIDE}>Supported assistants</AssistantGuide>
              </>
            )}
          </p>
          <CopyRow label="MCP address" value={mcp} testId="agent-mcp-address" hideLabel />
        </Step>
        {mode === "cloudflare" ? (
          <Step n={2}>
            <p className={muted}>In a new chat with FamilyFi turned on, send this.</p>
            <CopyRow label="Message" value={assistantMessage(issued.code)} testId="agent-message" hideLabel />
          </Step>
        ) : (
          <Step n={2}>
            <p className={muted}>When FamilyFi&rsquo;s sign-in page opens, paste this code.</p>
            <CopyRow label="Pairing code" value={issued.code} testId="agent-message" hideLabel />
          </Step>
        )}
      </Steps>
    ) : (
      <p data-testid="agent-mcp" className={muted}>
        {ASSISTANT_COPY.sheetNoRemote}
      </p>
    )
  );

  return (
    <SheetFrame
      size="form"
      title={claimed ? "Agent connected" : place === "assistant" ? "Connect your AI assistant" : "Connect your home computer"}
      sub={claimed ? `${state?.device?.displayName ?? "The agent"} is connected. It acts as you, within its scope.` : "This sheet updates when it connects."}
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
      ) : place === "assistant" ? (
        <>
          {assistantSteps}
          <p data-testid="agent-countdown" className={muted}>
            {expiry}
          </p>
        </>
      ) : (
        <>
          <Steps>
          <Step n={1}>
            <p data-testid="agent-claude-desktop" className={muted}>
              Using Claude Desktop?{" "}
              <a href="/mcp/familyfi.mcpb" download="FamilyFi.mcpb" className="font-semibold text-[var(--ff-accent)] underline">
                Download the FamilyFi extension
              </a>{" "}
              and open the file to install it.
            </p>
          </Step>
          <Step n={2}>
            <p className={muted}>Paste this into a new chat.</p>
            <CopyRow label="Prompt" value={agentPrompt(homeUrl, issued.code)} testId="agent-prompt" hideLabel />
          </Step>
          </Steps>
          <p className={muted}>
            <span data-testid="agent-address">
              It connects at <span className="font-mono break-all">{homeUrl}</span>. Change it in {homeLink}.
            </span>{" "}
            <span data-testid="agent-countdown">{expiry}</span>
          </p>
          {warning}
        </>
      )}
      {errorLine}
    </SheetFrame>
  );
}

/** One numbered step on the second screen, inside `Steps`: the list gives a screen reader the order. */
function Steps({ children }: { children: ReactNode }) {
  return <ol className="m-0 flex list-none flex-col gap-3.5 p-0">{children}</ol>;
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span aria-hidden className="mt-px h-[22px] w-[22px] flex-none rounded-full bg-[var(--ff-field)] text-center text-[14px] leading-[22px] font-semibold">
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </li>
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

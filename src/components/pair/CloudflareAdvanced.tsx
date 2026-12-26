"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { CLOUDFLARE_GUIDE } from "@/lib/connection-routes";
import type { ConnectionRoute } from "@/lib/types";
import { Icon } from "@/components/ui/Icon";
import { Marked } from "@/ui/Marked";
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
  const { t } = useWords();
  const [protect, setProtect] = useState(hasToken);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const pasted = Boolean(clientId.trim() && clientSecret.trim());
  const partial = Boolean(clientId.trim()) !== Boolean(clientSecret.trim());

  let extraBody: Record<string, unknown> = {};
  if (protect) extraBody = pasted ? { edgeAuth: "serviceToken", serviceToken: { clientId: clientId.trim(), clientSecret: clientSecret.trim() } } : { edgeAuth: "serviceToken" };
  else if (hasToken) extraBody = { edgeAuth: "none" };

  return (
    <div data-testid="cloudflare-advanced" className="flex flex-col gap-3">
      <p className="text-[var(--ff-muted)]">
        <Marked text={t("connect.advancedNote")} mark={(text) => <span className="font-mono">{text}</span>} /> <Guide />
      </p>
      <RouteForm
        transport="cloudflare"
        route={route}
        routes={routes}
        onSaved={onSaved}
        onCancel={onCancel}
        extraBody={extraBody}
        canSave={!protect || pasted || (hasToken && !partial)}
        extra={
          <div className="flex flex-col gap-2.5">
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={protect} onChange={(event) => setProtect(event.target.checked)} />
              {t("connect.accessProtect")}
            </label>
            {protect ? (
              <div className="flex flex-col gap-2.5 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-3">
                <p className="leading-5 text-[var(--ff-muted)]">
                  {t("connect.accessPaste")}
                  {hasToken ? ` ${t("connect.accessKeep")}` : ""}
                </p>
                <label className="font-semibold text-[var(--ff-muted)]">
                  {t("connect.clientId")}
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
                  {t("connect.clientSecret")}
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
          </div>
        }
      />
    </div>
  );
}

function Guide() {
  const { t } = useWords();
  return (
    <a href={CLOUDFLARE_GUIDE} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--ff-accent)] underline">
      {t("connect.advancedGuide")}
      <Icon name="arrow-square-out" size={14} />
    </a>
  );
}

"use client";

import { useState, type ReactNode } from "react";
import { ErrorNote } from "@/ui/ErrorNote";
import { api, ApiError } from "@/lib/api";
import { apiErrorNotice, type ErrorNotice } from "@/lib/api-client";
import { addressConflict, canPin, routeForAddress } from "@/lib/connection-routes";
import type { ConnectionRoute, CertificatePin, ConnectionTransport } from "@/lib/types";
import { Segmented } from "@/components/ui/Segmented";
import { CANCEL_BUTTON, FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from "./SheetFrame";

type Trust = "system" | "pinned";

const PLACEHOLDER: Record<ConnectionTransport, string> = {
  lan: "https://192.168.1.10:8443",
  tailscale: "https://familyfi.your-tailnet.ts.net",
  cloudflare: "https://familyfi.example.com",
};

function expiry(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/**
 * The address of a route the household runs, and for a home-network route how the phone
 * trusts its certificate. A pinned route is for a certificate the phone would not
 * otherwise trust; FamilyFi reads the pin from the address (or a pasted certificate) so
 * nobody computes it by hand, and the field stays editable as the override.
 *
 * Saving stores the route switched off; `onSaved` then publishes it through Remote access.
 * `extra` renders more fields above the actions, and `extraBody` sends them with the route.
 */
export function RouteForm({
  transport,
  route,
  routes,
  onSaved,
  onCancel,
  extra,
  extraBody,
  canSave = true,
  confirmSave,
}: {
  transport: ConnectionTransport;
  /** The saved route being edited, if any. */
  route?: ConnectionRoute;
  routes: readonly ConnectionRoute[];
  onSaved: (route: ConnectionRoute) => Promise<void>;
  onCancel?: () => void;
  extra?: ReactNode;
  /** More fields saved with the route in the same request. */
  extraBody?: Record<string, unknown>;
  /** False while `extra` is incomplete. */
  canSave?: boolean;
  /** Asked before saving, for a save that ends something; false keeps the form open, unsaved. */
  confirmSave?: () => Promise<boolean>;
}) {
  const [url, setUrl] = useState(route?.url ?? "");
  const [trust, setTrust] = useState<Trust>(route?.trustMode ?? "system");
  const [pin, setPin] = useState(route?.spkiSha256 ?? "");
  const [read, setRead] = useState<CertificatePin | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pem, setPem] = useState("");
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<ErrorNotice | null>(null);
  const [error, setError] = useState<ErrorNotice | null>(null);
  const [saving, setSaving] = useState(false);
  const pinned = trust === "pinned" && canPin(transport);
  const pinDiffers = pinned && read !== null && pin.trim() !== read.spkiSha256;

  async function readPin(body: { url: string } | { certificate: string }) {
    setReadError(null);
    setReading(true);
    try {
      const result = await api<{ pin: CertificatePin }>("/api/v1/connection/pins", { method: "POST", body: JSON.stringify(body) });
      setRead(result.pin);
      setPin(result.pin.spkiSha256);
      setPasting(false);
    } catch (caught) {
      setRead(null);
      setReadError(apiErrorNotice(caught, "Could not read the certificate."));
    } finally {
      setReading(false);
    }
  }

  async function update(id: string, body: object) {
    return (await api<{ endpoint: ConnectionRoute }>(`/api/v1/connection/endpoints/${id}`, { method: "PUT", body: JSON.stringify(body) })).endpoint;
  }

  async function save() {
    if (confirmSave && !(await confirmSave())) return;
    setError(null);
    setSaving(true);
    const trustMode: Trust = pinned ? "pinned" : "system";
    const body = { url: url.trim(), transport, trustMode, spkiSha256: pinned ? pin.trim() : null, ...extraBody };
    try {
      let saved: ConnectionRoute;
      if (route) {
        saved = await update(route.id, body);
      } else {
        try {
          const { spkiSha256, ...rest } = body;
          saved = (
            await api<{ endpoint: ConnectionRoute }>("/api/v1/connection/endpoints", {
              method: "POST",
              body: JSON.stringify({ ...rest, ...(spkiSha256 ? { spkiSha256 } : {}), priority: 0, enabled: false }),
            })
          ).endpoint;
        } catch (caught) {
          // The address is already saved: reuse a route of this transport, but never take one over from another choice.
          const existing = caught instanceof ApiError && caught.code === "endpoint_exists" ? routeForAddress(routes, url, transport) : null;
          if (!existing) throw caught;
          if ("conflict" in existing) {
            setError({ text: addressConflict(existing.conflict) });
            return;
          }
          saved = await update(existing.reuse.id, body);
        }
      }
      await onSaved(saved);
    } catch (caught) {
      setError(apiErrorNotice(caught, "Could not save the route."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="font-semibold text-[var(--ff-muted)]">
        Address
        <input
          className={`${FIELD} font-mono`}
          value={url}
          onChange={(event) => {
            setUrl(event.target.value);
            setRead(null);
          }}
          autoComplete="off"
          spellCheck={false}
          placeholder={PLACEHOLDER[transport]}
        />
        <span className="mt-1 block font-normal">HTTPS origin only — no path. Devices must type it exactly as saved.</span>
      </label>

      {canPin(transport) ? (
        <div className="flex flex-col gap-2">
          <div className="font-semibold text-[var(--ff-muted)]">Certificate</div>
          <Segmented
            name="Certificate trust"
            value={trust}
            grow
            onChange={setTrust}
            segments={[
              { value: "system", label: "Trusted by devices" },
              { value: "pinned", label: "Pin this certificate" },
            ]}
          />
        </div>
      ) : null}

      {pinned ? (
        <div className="flex flex-col gap-2.5 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-3">
          <p className="leading-5 text-[var(--ff-muted)]">
            For a self-signed certificate. The phone accepts only this exact key, so a certificate renewed with a new key
            stops phones until you update the pin here.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={SECONDARY_BUTTON} disabled={reading || !url.trim()} onClick={() => void readPin({ url: url.trim() })}>
              {reading ? "Reading…" : "Read certificate from this address"}
            </button>
            <button type="button" className="text-[14px] font-semibold text-[var(--ff-accent)]" onClick={() => setPasting((value) => !value)}>
              {pasting ? "Hide paste box" : "Paste certificate instead"}
            </button>
          </div>
          {pasting ? (
            <div className="flex flex-col gap-2">
              <textarea
                aria-label="Certificate (PEM)"
                className={`${FIELD} mt-0 h-28 font-mono text-[14px]`}
                value={pem}
                onChange={(event) => setPem(event.target.value)}
                placeholder="-----BEGIN CERTIFICATE-----"
                spellCheck={false}
              />
              <button type="button" className={SECONDARY_BUTTON} disabled={reading || !pem.trim()} onClick={() => void readPin({ certificate: pem })}>
                Use this certificate
              </button>
            </div>
          ) : null}
          {readError ? <ErrorNote notice={readError} style={{ fontWeight: "600" }} /> : null}
          {read ? (
            <p data-testid="certificate-read" className="leading-5">
              {read.subject} · issued by {read.issuer} · expires {expiry(read.validTo)}
            </p>
          ) : null}
          {read?.systemTrusted ? (
            <p className="font-semibold text-[var(--ff-paused)]">
              This certificate is already trusted by devices. Choose Trusted by devices instead, so renewals don&rsquo;t break
              the pin.
            </p>
          ) : null}
          <label className="font-semibold text-[var(--ff-muted)]">
            SPKI SHA-256 pin
            <input
              className={`${FIELD} font-mono`}
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="43 characters, base64url"
            />
          </label>
          {pinDiffers ? (
            <p className="font-semibold text-[var(--ff-paused)]">
              This pin differs from the certificate FamilyFi just read. Phones will refuse the route unless the pin matches.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5 leading-5 text-[var(--ff-muted)]">
          The phone checks this address&rsquo;s certificate the ordinary way, so it needs a certificate phones already trust.
        </p>
      )}
      {extra}
      {error ? <ErrorNote notice={error} style={{ fontWeight: "600" }} /> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel ? (
          <button type="button" className={CANCEL_BUTTON} onClick={onCancel}>
            Cancel
          </button>
        ) : null}
        <button type="button" className={PRIMARY_BUTTON} disabled={saving || !canSave || !url.trim() || (pinned && !pin.trim())} onClick={() => void save()}>
          {saving ? "Saving…" : "Use this address"}
        </button>
      </div>
    </div>
  );
}

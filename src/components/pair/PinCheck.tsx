"use client";

import { useWords } from "@/i18n/WordsProvider";
import type { Words } from "@/i18n/words";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { shortPin } from "@/lib/connection-routes";
import type { CertificatePin, ConnectionRoute } from "@/lib/types";

type Check = { tone: "ok" | "bad" | "unknown"; text: string };

/** Compares a pinned route against the certificate it serves right now, from FamilyFi's side. */
async function checkPin(route: ConnectionRoute, { t }: Words): Promise<Check> {
  try {
    const { pin } = await api<{ pin: CertificatePin }>("/api/v1/connection/pins", { method: "POST", body: JSON.stringify({ url: route.url }) });
    return pin.spkiSha256 === route.spkiSha256
      ? { tone: "ok", text: t("connect.pinMatches") }
      : { tone: "bad", text: t("connect.pinDiffers", { pin: shortPin(pin.spkiSha256) }) };
  } catch (caught) {
    // Could not look is not the same as fine: say so, never imply a match.
    return { tone: "unknown", text: caught instanceof ApiError ? t("connect.pinCheckFailed", { reason: caught.message }) : t("connect.pinCheckFailedUnknown") };
  }
}

const CHECK_INK: Record<Check["tone"], string> = { ok: "var(--ff-on-ink)", bad: "var(--ff-danger)", unknown: "var(--ff-muted)" };

/** A "Check" link for a pinned route and the verdict it comes back with. */
export function PinCheck({ route }: { route: ConnectionRoute }) {
  const words = useWords();
  const { t } = words;
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  return (
    <>
      <button
        type="button"
        className="text-[14px] font-semibold text-[var(--ff-accent)] disabled:opacity-40"
        disabled={checking}
        onClick={() => {
          setChecking(true);
          void checkPin(route, words).then((result) => {
            setCheck(result);
            setChecking(false);
          });
        }}
      >
        {checking ? t("connect.checking") : t("connect.check")}
      </button>
      {check ? (
        <div data-testid="pin-check" role="status" className="w-full text-[14px] font-semibold" style={{ color: CHECK_INK[check.tone] }}>
          {check.text}
        </div>
      ) : null}
    </>
  );
}

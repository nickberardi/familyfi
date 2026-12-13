"use client";

import { useEffect, useState } from "react";
import { NoRouteAlert } from "@/components/pair/NoRouteAlert";
import {
  CANCEL_BUTTON,
  FIELD,
  PRIMARY_BUTTON,
  SheetFrame,
} from "@/components/pair/SheetFrame";
import { api, ApiError, request } from "@/lib/api";
import {
  inviteTv,
  NO_ROUTE_COPY,
  pairingTvGroups,
  TV_PAIR_COPY as COPY,
} from "@/lib/pair-device";
import { normalizeTvCode, TV_CODE_INVALID, TvCodeError } from "@/lib/tv-code";
import { transportLabel } from "@/lib/connection-routes";
import type { ConnectionRoute, Group, PairingState } from "@/lib/types";
import { Alert } from "@/ui/Alert";

type Issued = { id: string; expiresAt: string };

/**
 * Pair FamilyFi Me › Pair a TV: the code the TV shows, the Things group it asks for and its name.
 * FamilyFi hands the TV its pairing code through the lookup service (`src/lib/tv-pairing.ts`); the
 * sheet waits until the TV claims it.
 */
export function PairTvSheet({
  groups,
  route,
  home,
  canPair,
  onClose,
  onPaired,
}: {
  groups: readonly Group[];
  /** The route the TV pairs over, as a phone does: the one Remote access publishes, or else the home route. */
  route: ConnectionRoute | null;
  /** `route` is the home route, so the TV must be on home Wi-Fi. */
  home: boolean;
  /** False while no route reaches FamilyFi. */
  canPair: boolean;
  onClose: () => void;
  onPaired: () => void;
}) {
  const things = pairingTvGroups(groups);
  const [code, setCode] = useState("");
  const [groupId, setGroupId] = useState(things[0]?.id ?? "");
  // The TV is named for the group it asks for until someone types a name of their own.
  const [typedName, setName] = useState<string | null>(null);
  const chosen = things.find((group) => group.id === groupId);
  const name = typedName ?? chosen?.name ?? COPY.defaultName;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [state, setState] = useState<PairingState | null>(null);

  const claimed = state?.status === "claimed";
  const expired = state?.status === "expired";

  useEffect(() => {
    if (!issued || claimed || expired) return;
    const poll = setInterval(() => {
      void api<{ invite: PairingState }>(
        `/api/v1/paired/invites/${encodeURIComponent(issued.id)}`,
      )
        .then(({ invite }) => {
          setState(invite);
          if (invite.status === "claimed") onPaired();
        })
        .catch(() => undefined);
    }, 2000);
    return () => clearInterval(poll);
  }, [issued, claimed, expired, onPaired]);

  async function pair() {
    setError("");
    let tvCode: string;
    try {
      tvCode = normalizeTvCode(code);
    } catch (caught) {
      setError(
        caught instanceof TvCodeError ? caught.message : TV_CODE_INVALID,
      );
      return;
    }
    if (!route) return;
    setBusy(true);
    try {
      const { invite } = await inviteTv<{ invite: Issued }>(request, {
        groupId,
        displayName: name.trim(),
        tvCode,
        endpointId: route.id,
      });
      setIssued(invite);
    } catch (caught) {
      setError(
        caught instanceof ApiError || caught instanceof Error
          ? caught.message
          : String(caught),
      );
    } finally {
      setBusy(false);
    }
  }

  const cancel = (
    <button
      type="button"
      className={CANCEL_BUTTON}
      onClick={onClose}
      disabled={busy}
    >
      {COPY.cancel}
    </button>
  );

  if (issued) {
    // Ends on what happened: a lone Done once paired; after a code ran out, a way to enter the new one.
    const footer = claimed ? (
      <button
        type="button"
        className={PRIMARY_BUTTON}
        onClick={onClose}
        data-testid="pair-tv-done"
      >
        {COPY.done}
      </button>
    ) : expired ? (
      <>
        {cancel}
        <button
          type="button"
          className={PRIMARY_BUTTON}
          onClick={() => {
            setIssued(null);
            setState(null);
            setCode("");
          }}
          data-testid="pair-tv-new-code"
        >
          {COPY.enterNewCode}
        </button>
      </>
    ) : (
      cancel
    );
    return (
      <SheetFrame
        title={COPY.title}
        size="form"
        onClose={onClose}
        footer={footer}
        testID="pair-tv-sheet"
      >
        <p
          data-testid="pair-tv-status"
          className="text-[14px] leading-5"
          role="status"
        >
          {claimed
            ? COPY.paired(state?.device?.displayName ?? name.trim())
            : expired
              ? COPY.expired
              : COPY.waiting}
        </p>
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      title={COPY.title}
      sub={COPY.sub}
      size="form"
      onClose={busy ? () => {} : onClose}
      testID="pair-tv-sheet"
      footer={
        <>
          {cancel}
          <button
            type="submit"
            form="pair-tv-form"
            className={PRIMARY_BUTTON}
            disabled={
              busy ||
              !canPair ||
              !route ||
              !things.length ||
              !code.trim() ||
              !name.trim()
            }
            data-testid="pair-tv-submit"
          >
            {busy ? COPY.pairing : COPY.pair}
          </button>
        </>
      }
    >
      {!canPair || !route ? (
        <NoRouteAlert testID="pair-tv-no-route">
          {NO_ROUTE_COPY.me}
        </NoRouteAlert>
      ) : null}
      {!things.length ? <Alert tone="warning">{COPY.noThings}</Alert> : null}
      <form
        id="pair-tv-form"
        className="flex flex-col gap-3 text-[14px] leading-5"
        onSubmit={(event) => {
          event.preventDefault();
          void pair();
        }}
      >
        {route ? (
          <div data-testid="pair-tv-route">
            <p className="font-semibold text-[var(--ff-muted)]">{COPY.route}</p>
            <p className="mt-1">
              <span className="font-mono">{route.url}</span> ·{" "}
              {transportLabel(route.transport)}
            </p>
            <p className="mt-1 text-[var(--ff-muted)]">
              {COPY.routeNote(home)}
            </p>
          </div>
        ) : null}
        <label className="font-semibold text-[var(--ff-muted)]">
          {COPY.code}
          <input
            className={`${FIELD} font-mono tracking-[0.2em] uppercase`}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setError("");
            }}
            placeholder="K7M-2XP"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={40}
            disabled={busy}
            data-testid="pair-tv-code"
          />
        </label>
        <div>
          <label className="font-semibold text-[var(--ff-muted)]">
            {COPY.group}
            <select
              className={FIELD}
              value={groupId}
              onChange={(event) => setGroupId(event.target.value)}
              disabled={busy || !things.length}
              aria-describedby="pair-tv-group-hint"
              data-testid="pair-tv-group"
            >
              {things.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>
          <p id="pair-tv-group-hint" className="mt-1 text-[var(--ff-muted)]">
            {chosen ? COPY.groupHintFor(chosen.name) : COPY.groupHint}
          </p>
        </div>
        <label className="font-semibold text-[var(--ff-muted)]">
          {COPY.name}
          <input
            className={FIELD}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            disabled={busy}
            data-testid="pair-tv-name"
          />
        </label>
      </form>
      {/* A failed pairing shows above the footer, as any failed save does. */}
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
    </SheetFrame>
  );
}

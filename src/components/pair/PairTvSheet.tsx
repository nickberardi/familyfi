"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useEffect, useState } from "react";
import { NoRouteAlert } from "@/components/pair/NoRouteAlert";
import {
  CANCEL_BUTTON,
  FIELD,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  SheetFrame,
} from "@/components/pair/SheetFrame";
import { api, ApiError, request } from "@/lib/api";
import {
  cancelTvCode,
  inviteTv,
  noRouteCopy,
  pairingTvGroups,
  tvCodeCheck,
  tvPairCopy,
} from "@/lib/pair-device";
import { normalizeTvCode, TV_CODE_INVALID } from "@/lib/tv-code";
import { transportLabel } from "@/lib/connection-routes";
import type { ConnectionRoute, Group, PairingState } from "@/lib/types";
import { Alert } from "@/ui/Alert";
import { TvCheckCard } from "@/ui/TvCheckCard";

/** FamilyFi Me's child on the check step's card, rendered from `brand/kid-phone.svg` (`brand/assets.json`). */
const KID_PHONE = { uri: "/brand/kid-phone-card.png" };

type Issued = { id: string; expiresAt: string };
/** The check step: the code entered and the check number of the TV showing it. */
type Checking = { tvCode: string; check: string };

/**
 * Pair FamilyFi Me › Pair a TV: the code the TV shows, the Things group it asks for and its name.
 * Then the check step: "Does the TV show 4821?". Only Yes makes the invite, and FamilyFi hands the TV
 * its pairing code through the lookup service (`src/lib/tv-pairing.ts`); the sheet waits until the TV
 * claims it. No, or closing the step, sends nothing and cancels the code, and the TV shows a new one.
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
  const words = useWords();
  const copy = tvPairCopy(words);
  const things = pairingTvGroups(groups);
  const [code, setCode] = useState("");
  const [groupId, setGroupId] = useState(things[0]?.id ?? "");
  // The TV is named for the group it asks for until someone types a name of their own.
  const [typedName, setName] = useState<string | null>(null);
  const chosen = things.find((group) => group.id === groupId);
  const name = typedName ?? chosen?.name ?? copy.defaultName;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState<Checking | null>(null);
  const [saidNo, setSaidNo] = useState(false);
  const [cancelFailed, setCancelFailed] = useState(false);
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
    } catch {
      setError(words.t(TV_CODE_INVALID));
      return;
    }
    if (!route) return;
    setBusy(true);
    try {
      setChecking({ tvCode, check: await tvCodeCheck(request, tvCode) });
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

  async function yes(chosen: Checking) {
    if (!route) return;
    setError("");
    setCancelFailed(false);
    setBusy(true);
    try {
      const { invite } = await inviteTv<{ invite: Issued }>(request, {
        groupId,
        displayName: name.trim(),
        tvCode: chosen.tvCode,
        check: chosen.check,
        endpointId: route.id,
      });
      setChecking(null);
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

  /**
   * No, or closing the check step: nothing was sealed, and the lookup service forgets the code. The
   * sheet says the TV shows a new code only once it does; a failed cancel stays on the check step
   * with its error, where No tries again. Closing after a failed cancel closes the sheet, and the
   * TV's code runs out on its own.
   */
  async function no(chosen: Checking) {
    setError("");
    setBusy(true);
    try {
      await cancelTvCode(request, chosen.tvCode);
      setChecking(null);
      setCancelFailed(false);
      setSaidNo(true);
    } catch (caught) {
      setCancelFailed(true);
      setError(
        caught instanceof ApiError || caught instanceof Error
          ? caught.message
          : String(caught),
      );
    } finally {
      setBusy(false);
    }
  }

  function enterNewCode() {
    setIssued(null);
    setState(null);
    setSaidNo(false);
    setCode("");
  }

  const cancel = (
    <button
      type="button"
      className={CANCEL_BUTTON}
      onClick={onClose}
      disabled={busy}
    >
      {copy.cancel}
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
        {copy.done}
      </button>
    ) : expired ? (
      <>
        {cancel}
        <button
          type="button"
          className={PRIMARY_BUTTON}
          onClick={enterNewCode}
          data-testid="pair-tv-new-code"
        >
          {copy.enterNewCode}
        </button>
      </>
    ) : (
      cancel
    );
    return (
      <SheetFrame
        title={copy.title}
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
            ? copy.paired(state?.device?.displayName ?? name.trim())
            : expired
              ? copy.expired
              : copy.waiting}
        </p>
      </SheetFrame>
    );
  }

  if (checking) {
    return (
      <SheetFrame
        title={copy.checkTitle(checking.check)}
        sub={copy.checkSub}
        size="form"
        onClose={
          busy ? () => {} : cancelFailed ? onClose : () => void no(checking)
        }
        testID="pair-tv-check"
        footer={
          <>
            <button
              type="button"
              className={SECONDARY_BUTTON}
              onClick={() => void no(checking)}
              disabled={busy}
              data-testid="pair-tv-no"
            >
              {copy.no}
            </button>
            <button
              type="button"
              className={PRIMARY_BUTTON}
              onClick={() => void yes(checking)}
              disabled={busy}
              data-testid="pair-tv-yes"
            >
              {busy ? copy.pairing : copy.yes(name.trim())}
            </button>
          </>
        }
      >
        <TvCheckCard
          check={checking.check}
          code={checking.tvCode}
          name={name.trim()}
          art={KID_PHONE}
        />
        <p className="text-[14px] leading-5 text-[var(--ff-muted)]">
          {copy.checkNote}
        </p>
        {error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}
      </SheetFrame>
    );
  }

  if (saidNo) {
    return (
      <SheetFrame
        title={copy.title}
        size="form"
        onClose={onClose}
        testID="pair-tv-sheet"
        footer={
          <>
            {cancel}
            <button
              type="button"
              className={PRIMARY_BUTTON}
              onClick={enterNewCode}
              data-testid="pair-tv-new-code"
            >
              {copy.enterNewCode}
            </button>
          </>
        }
      >
        <p
          data-testid="pair-tv-status"
          className="text-[14px] leading-5"
          role="status"
        >
          {copy.afterNo}
        </p>
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      title={copy.title}
      sub={copy.sub}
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
            {busy ? copy.pairing : copy.pair}
          </button>
        </>
      }
    >
      {!canPair || !route ? (
        <NoRouteAlert testID="pair-tv-no-route">
          {noRouteCopy(words).me}
        </NoRouteAlert>
      ) : null}
      {!things.length ? <Alert tone="warning">{copy.noThings}</Alert> : null}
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
            <p className="font-semibold text-[var(--ff-muted)]">{copy.route}</p>
            <p className="mt-1">
              <span className="font-mono">{route.url}</span> ·{" "}
              {transportLabel(route.transport, words)}
            </p>
            <p className="mt-1 text-[var(--ff-muted)]">
              {copy.routeNote(home)}
            </p>
          </div>
        ) : null}
        <label className="font-semibold text-[var(--ff-muted)]">
          {copy.code}
          <input
            className={`${FIELD} font-mono tracking-[0.2em] uppercase`}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setError("");
            }}
            placeholder="K7M-2XP" // not shown: an example code, the same in every language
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
            {copy.group}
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
            {chosen ? copy.groupHintFor(chosen.name) : copy.groupHint}
          </p>
        </div>
        <label className="font-semibold text-[var(--ff-muted)]">
          {copy.name}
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

"use client";

import { useWords } from "@/i18n/WordsProvider";
import Link from "next/link";
import { useState } from "react";
import { PairPhoneSheet } from "@/components/pair/PairPhoneSheet";
import { CANCEL_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { request } from "@/lib/api";
import { childPhonesCopy, pairCopy } from "@/lib/pair-device";
import { Alert } from "@/ui/Alert";
import { usePairDevice } from "@/ui/use-pair-device";

/**
 * Pair FamilyFi Me, as a lesser header action (the Family page's): it reads remote access only once
 * pressed, then opens the pairing sheet, which asks which person, or says remote access comes first.
 */
export function PairMeButton() {
  const copy = pairCopy(useWords());
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={SECONDARY_BUTTON} onClick={() => setOpen(true)} data-testid="family-pair-me">
        {copy.pairMe}
      </button>
      {open ? <PairMeFlow onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function PairMeFlow({ onClose }: { onClose: () => void }) {
  const words = useWords();
  const copy = pairCopy(words);
  const child = childPhonesCopy(words);
  const { loaded, pairingRoute, pairsAtHome, load, error, forbidden } = usePairDevice(request);
  if (loaded && pairingRoute) return <PairPhoneSheet route={pairingRoute} home={pairsAtHome} child={{}} onClose={onClose} onPaired={() => void load()} />;
  // Until remote access has loaded the sheet says so; a failed read is a danger Alert with Try again.
  const failed = !loaded && (forbidden || Boolean(error));
  const cancel = (
    <button type="button" className={CANCEL_BUTTON} onClick={onClose}>
      {copy.cancel}
    </button>
  );
  return (
    <SheetFrame
      title={copy.pairMe}
      size="confirm"
      sub={loaded ? child.remoteFirst : failed ? undefined : child.loading}
      onClose={onClose}
      footer={
        loaded ? (
          <>
            {cancel}
            <Link href="/pair" className={PRIMARY_BUTTON} onClick={onClose}>
              {copy.openPairDevice}
            </Link>
          </>
        ) : (
          cancel
        )
      }
    >
      {failed ? (
        <Alert tone="danger" role="alert" action={forbidden ? undefined : { label: child.tryAgain, onPress: () => void load() }}>
          {forbidden ? copy.adminOnly : error}
        </Alert>
      ) : null}
    </SheetFrame>
  );
}

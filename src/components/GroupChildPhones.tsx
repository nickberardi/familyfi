"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { PairPhoneSheet } from "@/components/pair/PairPhoneSheet";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { useWords } from "@/i18n/WordsProvider";
import { request } from "@/lib/api";
import { asPhoneGroup } from "@/lib/device-overrides";
import { childPhonesOf, revokeConfirm, revokePhone } from "@/lib/pair-device";
import { routinePatternOf } from "@/lib/routine-pattern";
import { routineCardView } from "@/lib/routine-status";
import type { Rule } from "@/lib/rules";
import { screenTimeDevice, screenTimeHref } from "@/lib/screen-time-profiles";
import type { Device, Group } from "@/lib/types";
import { Alert } from "@/ui/Alert";
import { ChildPhonesCard } from "@/ui/ChildPhonesCard";
import { ScreenTimeCard } from "@/ui/ScreenTimeCard";
import { usePairDevice } from "@/ui/use-pair-device";
import { useScreenTime } from "@/ui/use-screen-time";

/**
 * A family member's FamilyFi Me phones on their page, with Pair FamilyFi Me for them and Revoke, and
 * under it their Screen Time: the apps those phones turn off while a rule is on.
 */
export function GroupChildPhones({ group, rules, members, timezone, alertsOff }: { group: Group; rules: Rule[]; members: Device[]; timezone: string; alertsOff: boolean }) {
  const router = useRouter();
  const words = useWords();
  const { screenTime, status: screenTimeStatus, load: loadScreenTime } = useScreenTime(request, group.id);
  const { phones, error, loaded, forbidden, load, run, pairingRoute, pairsAtHome, canPair } = usePairDevice(request);
  const [pairing, setPairing] = useState(false);
  const mine = childPhonesOf(phones, group.id);
  const now = new Date();
  // What reached the child's phones of their routine, against the routine as FamilyFi has it now.
  // A phone blocked or unblocked on its own is judged by its own.
  const phonesNow = mine.map((phone) => {
    const device = members.find((member) => member.overrides && member.mac === phone.networkMac);
    return device && screenTime ? { ...phone, pattern: routinePatternOf({ ...asPhoneGroup(device, group, rules, now), screenTime, now }) } : phone;
  });
  const routine = screenTime ? routineCardView({ child: group.name, phones: phonesNow, pattern: routinePatternOf({ group, rules, screenTime, now }), now, timeZone: timezone, alertsOff, words }) : null;
  return (
    <>
      {/* A change that failed; a failed load is the card's own. */}
      {error && loaded ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <ChildPhonesCard
        group={group}
        phones={mine}
        canPair={canPair}
        status={loaded ? "ready" : error || forbidden ? "failed" : "loading"}
        onRetry={() => void load()}
        onPair={() => setPairing(true)}
        onRevoke={async (phone) => {
          if (!(await askConfirm({ ...revokeConfirm(phone, words), destructive: true }))) return;
          void run(() => revokePhone(request, phone));
        }}
      />
      {loaded && screenTimeStatus !== "missing" ? (
        <ScreenTimeCard
          group={group}
          screenTime={screenTime}
          status={screenTimeStatus}
          device={screenTimeDevice(mine)}
          rules={rules}
          routine={routine}
          onRetry={() => void loadScreenTime()}
          onNew={() => router.push(screenTimeHref.newProfile(group.id))}
          onOpenProfile={(profile) => router.push(screenTimeHref.profile(group.id, profile.id))}
          onOpenAlwaysAllowed={() => router.push(screenTimeHref.alwaysAllowed(group.id))}
        />
      ) : null}
      {pairing && pairingRoute ? (
        <PairPhoneSheet
          route={pairingRoute}
          home={pairsAtHome}
          child={{ groupId: group.id }}
          onClose={() => {
            setPairing(false);
            void load();
          }}
          onPaired={() => void load()}
        />
      ) : null}
    </>
  );
}

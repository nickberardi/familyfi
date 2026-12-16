"use client";

import { useState } from "react";
import { useAppData } from "@/components/AppDataProvider";
import { PageHeader } from "@/components/PageHeader";
import { AppStoresCard } from "@/components/pair/AppStoresCard";
import { NoRouteAlert } from "@/components/pair/NoRouteAlert";
import { PairPhoneSheet } from "@/components/pair/PairPhoneSheet";
import { PairTvSheet } from "@/components/pair/PairTvSheet";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { request } from "@/lib/api";
import { NO_ROUTE_COPY, ME_PAGE_COPY as COPY, mePhones, PAIR_COPY, revokeConfirm, revokePhone, TV_PAIR_COPY, type AppStore } from "@/lib/pair-device";
import { Alert } from "@/ui/Alert";
import { DeviceFilters, useDeviceFilter } from "@/ui/DeviceFilters";
import { MePhonesCard, SharedThingsCard } from "@/ui/PairMeCards";
import { CardMenuButton } from "@/ui/CardActions";
import { AsksCard } from "@/ui/SettingsCards";
import { usePairDevice } from "@/ui/use-pair-device";

const CARD = "overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]";

/**
 * System › Pair FamilyFi Me: where to get FamilyFi Me, the FamilyFi Me phones paired, how long an ask
 * waits, and the Things FamilyFi Me shows. The header's Pair FamilyFi Me asks which person in the sheet;
 * its dropdown's Pair a TV pairs FamilyFi Me on a TV by the code the TV shows. `stores` comes from the
 * server, which knows whether it runs a pre-release.
 */
export function PairMePage({ stores }: { stores: readonly AppStore[] }) {
  const { groups, household, store } = useAppData();
  const { phones, error, loaded, forbidden, load, run, pairingRoute, pairsAtHome, canPair } = usePairDevice(request);
  const [pairing, setPairing] = useState(false);
  const [pairingTv, setPairingTv] = useState(false);
  const devices = useDeviceFilter(mePhones(phones));

  if (forbidden) {
    return (
      <>
        <PageHeader title={COPY.title} sub={COPY.sub} />
        <div className="p-4 md:p-6">
          <div className={`${CARD} px-[18px] py-4 text-[14px]`}>{PAIR_COPY.adminOnly}</div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={COPY.title}
        sub={COPY.sub}
        // The page's action, in the secondary slot because it can be disabled; the notice below says why.
        // A TV pairs over the same route as a phone: without one, its sheet says so before anything is typed.
        secondary={
          <div className="flex basis-full justify-end md:basis-auto">
            <CardMenuButton
              action={{ label: PAIR_COPY.pairMe, onPress: () => setPairing(true), disabled: !canPair, testID: "pair-me-header" }}
              menu={[{ label: TV_PAIR_COPY.menu, onPress: () => setPairingTv(true), testID: "pair-tv" }]}
              menuLabel={PAIR_COPY.moreWays}
              menuAlwaysEnabled
            />
          </div>
        }
      />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {/* A change that failed; a failed load is the paired devices card's own. */}
        {error && loaded ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}
        {loaded && !canPair ? <NoRouteAlert testID="pair-me-no-route">{NO_ROUTE_COPY.me}</NoRouteAlert> : null}

        <AppStoresCard stores={stores} title={COPY.getApp} sub={COPY.getAppSub} testId="me-app-stores" />

        <DeviceFilters choices={devices.choices} filter={devices.filter} onChange={devices.setFilter} />

        <MePhonesCard
          phones={phones}
          filter={devices.matches}
          canPair={canPair}
          explained
          status={loaded ? "ready" : error ? "failed" : "loading"}
          onRetry={() => void load()}
          onRevoke={async (phone) => {
            if (!(await askConfirm({ ...revokeConfirm(phone), destructive: true }))) return;
            void run(() => revokePhone(request, phone));
          }}
        />

        {household?.askTimeoutMinutes !== undefined && household.askWaitMinutes !== undefined ? (
          <AsksCard timeout={household.askTimeoutMinutes} wait={household.askWaitMinutes} ahead={household.askAheadMinutes} mutate={store.mutate} />
        ) : null}

        <SharedThingsCard groups={groups} mutate={store.mutate} />
      </div>

      {pairing && pairingRoute ? (
        <PairPhoneSheet
          route={pairingRoute}
          home={pairsAtHome}
          child={{}}
          onClose={() => {
            setPairing(false);
            void load();
          }}
          onPaired={() => void load()}
        />
      ) : null}

      {pairingTv ? (
        <PairTvSheet
          groups={groups}
          route={pairingRoute}
          home={pairsAtHome}
          canPair={!loaded || canPair}
          onClose={() => {
            setPairingTv(false);
            void load();
          }}
          onPaired={() => void load()}
        />
      ) : null}
    </>
  );
}

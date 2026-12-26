"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAppData } from "@/components/AppDataProvider";
import { AppStoresCard } from "@/components/pair/AppStoresCard";
import { HomeAssistantSetupSheet } from "@/components/home-assistant/HomeAssistantSetupSheet";
import { ConnectHomeAssistantSheet } from "@/components/home-assistant/ConnectHomeAssistantSheet";
import { PageHeader } from "@/components/PageHeader";
import { HomeAccessCard } from "@/components/pair/HomeAccessCard";
import { NoRouteAlert } from "@/components/pair/NoRouteAlert";
import { PairPhoneSheet } from "@/components/pair/PairPhoneSheet";
import { RemoteAccessCard } from "@/components/pair/RemoteAccessCard";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { request } from "@/lib/api";
import { HOME_ASSISTANT_STORES, homeAssistantGuideCopy, type HomeAssistantSetupKind } from "@/lib/home-assistant";
import { noRouteCopy, pairCopy, type AppStore, type PairConnectFlow, pairDeviceList, removeAllConfirm, removeConfirm, removeEachRevoked, removePhone, revokeConfirm, revokePhone } from "@/lib/pair-device";
import type { PairedPhone } from "@/lib/types";
import { Alert } from "@/ui/Alert";
import { CardMenuButton } from "@/ui/CardActions";
import { DeviceFilters, useDeviceFilter } from "@/ui/DeviceFilters";
import { PairedDevicesCard } from "@/ui/PairedDevices";
import { usePairDevice } from "@/ui/use-pair-device";

const CARD = "overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]";

/**
 * Pairing → Pair Device. `stores` comes from the server, which knows whether it runs a pre-release.
 * `connect` is the flow a link opened the page for (`?connect=`, `pairConnectLink`): it opens once,
 * and closing it takes the parameter off the address, so a reload or Back does not open it again.
 * Pairing a device waits for a route to pair over (the published one, or the home route), so that link opens nothing until there is one.
 * AI agents are on Pair Agent; Home Assistant, a device, stays here. In-home access is shown here and
 * on Pair Agent, and edited in Settings › Household.
 */
export function PairDevicePage({ stores, connect = null, homeAssistant = "server" }: { stores: readonly AppStore[]; connect?: PairConnectFlow | null; homeAssistant?: HomeAssistantSetupKind }) {
  const words = useWords();
  const copy = pairCopy(words);
  const { tunnel, setTunnel, routes, phones, remote, forbidden, error, loaded, load, run, pairingRoute, pairsAtHome, canPair, pairedThrough } = usePairDevice(request);
  const { household } = useAppData();
  const router = useRouter();
  const pathname = usePathname();
  const [pairingChosen, setPairing] = useState(false);
  const [replacing, setReplacing] = useState<PairedPhone | null>(null);
  const [connectingHomeAssistant, setConnectingHomeAssistant] = useState(connect === "home-assistant");
  const [linked, setLinked] = useState(connect);
  const devices = useDeviceFilter(pairDeviceList(phones, { agents: false }));
  // Once Home Assistant is signed in, its card says so instead of how to add it.
  const homeAssistantConnected = phones.some((device) => device.clientType === "home-assistant" && !device.revokedAt);
  // A link to Pair a device opens it once remote access lets it.
  const pairing = pairingChosen || (linked === "device" && canPair);
  /** Closes a flow, and forgets the link that opened it. */
  const closed = () => {
    if (!linked) return;
    setLinked(null);
    router.replace(pathname, { scroll: false });
  };

  if (forbidden) {
    return (
      <>
        <PageHeader title={copy.title} sub={copy.sub} />
        <div className="p-4 md:p-6">
          <div className={`${CARD} px-[18px] py-4 text-[14px]`}>{copy.adminOnly}</div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={copy.title}
        sub={copy.sub}
        secondary={
          <div className="flex basis-full justify-end md:basis-auto">
            {/* Phones pair through the published route or the home route; with neither there is nothing to pair through; the dropdown still works. */}
            <CardMenuButton
              action={{ label: copy.pairPhone, onPress: () => setPairing(true), disabled: !canPair, testID: "pair-device" }}
              menu={[
                { label: copy.connectHomeAssistant, onPress: () => setConnectingHomeAssistant(true), testID: "pair-connect-home-assistant" },
              ]}
              menuLabel={copy.moreWays}
              menuAlwaysEnabled
            />
          </div>
        }
      />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}
        {loaded && !canPair ? <NoRouteAlert testID="pair-device-no-route">{noRouteCopy(words).device}</NoRouteAlert> : null}

        <AppStoresCard stores={stores} />

        <AppStoresCard
          stores={HOME_ASSISTANT_STORES}
          title={copy.getHomeAssistant}
          sub={homeAssistantConnected ? homeAssistantGuideCopy(words).connected : copy.getHomeAssistantSub}
          testId="home-assistant-store"
          steps={(close) => (
            <HomeAssistantSetupSheet
              kind={homeAssistant}
              onClose={close}
              onConnect={() => {
                close();
                setConnectingHomeAssistant(true);
              }}
            />
          )}
        />

        <HomeAccessCard summary />

        <RemoteAccessCard tunnel={tunnel} routes={routes} phones={remote} pairedThrough={pairedThrough} onTunnel={setTunnel} onChange={load} routeLookup={household?.routeLookup} />

        <DeviceFilters choices={devices.choices} filter={devices.filter} onChange={devices.setFilter} />

        <PairedDevicesCard
          list="devices"
          phones={phones}
          filter={devices.matches}
          canPair={canPair}
          explained
          onRevoke={async (phone) => {
            if (!(await askConfirm({ ...revokeConfirm(phone, words), destructive: true }))) return;
            void run(() => revokePhone(request, phone));
          }}
          onRepair={(phone) => {
            setReplacing(phone);
            setPairing(true);
          }}
          onRemove={async (phone) => {
            if (!(await askConfirm({ ...removeConfirm(phone, words), destructive: true }))) return;
            void run(() => removePhone(request, phone));
          }}
          onRemoveAllRevoked={async (count, shown) => {
            if (!(await askConfirm({ ...removeAllConfirm(count, words), destructive: true }))) return;
            // Only the revoked devices listed here: revoked agents are Pair Agent's to remove.
            void run(() => removeEachRevoked(request, shown));
          }}
        />
      </div>

      {connectingHomeAssistant ? (
        <ConnectHomeAssistantSheet
          onClose={() => {
            setConnectingHomeAssistant(false);
            closed();
          }}
          onConnected={() => void load()}
        />
      ) : null}

      {pairing && pairingRoute ? (
        <PairPhoneSheet
          route={pairingRoute}
          home={pairsAtHome}
          replacing={replacing}
          onClose={() => {
            setPairing(false);
            setReplacing(null);
            closed();
            void load();
          }}
          onPaired={() => void load()}
        />
      ) : null}
    </>
  );
}

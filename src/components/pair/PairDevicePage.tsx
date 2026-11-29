"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AppStoresCard } from "@/components/pair/AppStoresCard";
import { ConnectAgentSheet } from "@/components/agents/ConnectAgentSheet";
import { ConnectHomeAssistantSheet } from "@/components/home-assistant/ConnectHomeAssistantSheet";
import { PageHeader } from "@/components/PageHeader";
import { HomeAccessCard } from "@/components/pair/HomeAccessCard";
import { PairPhoneSheet } from "@/components/pair/PairPhoneSheet";
import { RemoteAccessCard } from "@/components/pair/RemoteAccessCard";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { request } from "@/lib/api";
import { PAIR_COPY, type AppStore, type PairConnectFlow, removeAllConfirm, removeConfirm, removePhone, removeRevokedPhones, revokeConfirm, revokePhone } from "@/lib/pair-device";
import type { PairedPhone } from "@/lib/types";
import { Alert } from "@/ui/Alert";
import { CardMenuButton } from "@/ui/CardActions";
import { PairedDevicesCard } from "@/ui/PairedDevices";
import { usePairDevice } from "@/ui/use-pair-device";

const CARD = "overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]";
const TITLE = PAIR_COPY.title;
const SUB = PAIR_COPY.sub;

/**
 * Pairing → Pair Device. `stores` comes from the server, which knows the release track it runs.
 * `connect` is the flow a link opened the page for (`?connect=`, `pairConnectLink`): it opens once,
 * and closing it takes the parameter off the address, so a reload or Back does not open it again.
 * Pairing a device waits for remote access, so that link opens nothing until a route is published.
 */
export function PairDevicePage({ stores, connect = null }: { stores: readonly AppStore[]; connect?: PairConnectFlow | null }) {
  const { tunnel, setTunnel, routes, phones, remote, forbidden, error, load, run, published, canPair, pairedThrough } = usePairDevice(request);
  const router = useRouter();
  const pathname = usePathname();
  const [pairing, setPairing] = useState(false);
  const [replacing, setReplacing] = useState<PairedPhone | null>(null);
  const [connecting, setConnecting] = useState(connect === "agent");
  const [connectingHomeAssistant, setConnectingHomeAssistant] = useState(connect === "home-assistant");
  const [linked, setLinked] = useState(connect);
  useEffect(() => {
    if (linked === "device" && canPair) setPairing(true);
  }, [linked, canPair]);
  /** Closes a flow, and forgets the link that opened it. */
  const closed = () => {
    if (!linked) return;
    setLinked(null);
    router.replace(pathname, { scroll: false });
  };

  if (forbidden) {
    return (
      <>
        <PageHeader title={TITLE} sub={SUB} />
        <div className="p-4 md:p-6">
          <div className={`${CARD} px-[18px] py-4 text-[14px]`}>{PAIR_COPY.adminOnly}</div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={TITLE}
        sub={SUB}
        secondary={
          <div className="flex basis-full justify-end md:basis-auto">
            {/* Phones pair through the published route, so there is nothing to pair through while remote access is Off; the dropdown still works. */}
            <CardMenuButton
              action={{ label: PAIR_COPY.pairPhone, onPress: () => setPairing(true), disabled: !canPair, testID: "pair-device" }}
              menu={[
                { label: PAIR_COPY.connectAgent, onPress: () => setConnecting(true), testID: "pair-connect-agent" },
                { label: PAIR_COPY.connectHomeAssistant, onPress: () => setConnectingHomeAssistant(true), testID: "pair-connect-home-assistant" },
              ]}
              menuLabel={PAIR_COPY.moreWays}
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

        <AppStoresCard stores={stores} />

        <HomeAccessCard />

        <RemoteAccessCard tunnel={tunnel} routes={routes} phones={remote} pairedThrough={pairedThrough} onTunnel={setTunnel} onChange={load} />

        <PairedDevicesCard
          phones={phones}
          canPair={canPair}
          onRevoke={async (phone) => {
            if (!(await askConfirm({ ...revokeConfirm(phone), destructive: true }))) return;
            void run(() => revokePhone(request, phone));
          }}
          onRepair={(phone) => {
            setReplacing(phone);
            setPairing(true);
          }}
          onRemove={async (phone) => {
            if (!(await askConfirm({ ...removeConfirm(phone), destructive: true }))) return;
            void run(() => removePhone(request, phone));
          }}
          onRemoveAllRevoked={async (count) => {
            if (!(await askConfirm({ ...removeAllConfirm(count), destructive: true }))) return;
            void run(() => removeRevokedPhones(request));
          }}
        />
      </div>

      {connecting ? (
        <ConnectAgentSheet
          onClose={() => {
            setConnecting(false);
            closed();
          }}
          onConnected={() => void load()}
        />
      ) : null}
      {connectingHomeAssistant ? (
        <ConnectHomeAssistantSheet
          onClose={() => {
            setConnectingHomeAssistant(false);
            closed();
          }}
          onConnected={() => void load()}
        />
      ) : null}

      {pairing && published ? (
        <PairPhoneSheet
          route={published}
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

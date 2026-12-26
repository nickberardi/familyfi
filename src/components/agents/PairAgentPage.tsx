"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AssistantAccessCard } from "@/components/agents/AssistantAccessCard";
import { ConnectAgentSheet } from "@/components/agents/ConnectAgentSheet";
import { PageHeader } from "@/components/PageHeader";
import { HomeAccessCard } from "@/components/pair/HomeAccessCard";
import { PRIMARY_BUTTON } from "@/components/pair/SheetFrame";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { request } from "@/lib/api";
import { agentList, agentPageCopy, pairCopy, removeConfirm, removeEachRevoked, removePhone, revokeConfirm, revokePhone } from "@/lib/pair-device";
import { Alert } from "@/ui/Alert";
import { DeviceFilters, useDeviceFilter } from "@/ui/DeviceFilters";
import { PairedDevicesCard } from "@/ui/PairedDevices";
import { usePairDevice } from "@/ui/use-pair-device";

const CARD = "overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]";

/**
 * Pairing › Pair Agent, on the web only: Connect an agent in the header, In-home access (where agents on
 * a home computer connect), and the agents connected, which Pair Device leaves out. `connect` opens
 * Connect an agent once, from a link (`pairConnectLink`); closing it takes the parameter off the address.
 */
export function PairAgentPage({ connect = false }: { connect?: boolean }) {
  const words = useWords();
  const copy = agentPageCopy(words);
  const pair = pairCopy(words);
  const { phones, error, forbidden, load, run } = usePairDevice(request);
  const router = useRouter();
  const pathname = usePathname();
  const [connecting, setConnecting] = useState(connect);
  // Whose agents, and what they may do: the chips Pair Device and the Rules page use.
  const agents = useDeviceFilter(agentList(phones));

  if (forbidden) {
    return (
      <>
        <PageHeader title={copy.title} sub={copy.sub} />
        <div className="p-4 md:p-6">
          <div className={`${CARD} px-[18px] py-4 text-[14px]`}>{pair.adminOnly}</div>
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
          <button type="button" className={PRIMARY_BUTTON} onClick={() => setConnecting(true)} data-testid="pair-connect-agent">
            {pair.connectAgent}
          </button>
        }
      />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}

        <HomeAccessCard summary />

        <AssistantAccessCard />

        <DeviceFilters choices={agents.choices} filter={agents.filter} onChange={agents.setFilter} />

        <PairedDevicesCard
          list="agents"
          phones={phones}
          filter={agents.matches}
          canPair
          onRevoke={async (agent) => {
            if (!(await askConfirm({ ...revokeConfirm(agent, words), destructive: true }))) return;
            void run(() => revokePhone(request, agent));
          }}
          // Agents are never re-paired from the list: a new one connects with a new code.
          onRepair={() => undefined}
          onRemove={async (agent) => {
            if (!(await askConfirm({ ...removeConfirm(agent, words), destructive: true }))) return;
            void run(() => removePhone(request, agent));
          }}
          onRemoveAllRevoked={async (count, shown) => {
            if (!(await askConfirm({ ...copy.removeAllConfirm(count), destructive: true }))) return;
            void run(() => removeEachRevoked(request, shown));
          }}
        />
      </div>

      {connecting ? (
        <ConnectAgentSheet
          onClose={() => {
            setConnecting(false);
            if (connect) router.replace(pathname, { scroll: false });
          }}
          onConnected={() => void load()}
        />
      ) : null}
    </>
  );
}

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PairDevicePage } from "@/components/pair/PairDevicePage";
import { appStoresFor, pairConnect, pairConnectLink } from "@/lib/pair-device";
import { demoModeEnabled } from "@/server/env";
import { runsAsHomeAssistantApp } from "@/server/home-assistant-app";
import { pairingStoreRelease } from "@/server/store-release";

/** `?connect=device` or `home-assistant` opens that flow on arrival (`pairConnectLink`); an older `agent` link goes on to Pair Agent. */
export default async function Page({ searchParams }: { searchParams: Promise<{ connect?: string | string[] }> }) {
  // Read per request: FAMILYFI_MODE says whether this is the hosted demo.
  await connection();
  const { connect } = await searchParams;
  if (pairConnect(connect) === "agent") redirect(pairConnectLink("agent"));
  return <PairDevicePage stores={appStoresFor(pairingStoreRelease())} connect={pairConnect(connect)} homeAssistant={demoModeEnabled() ? "demo" : runsAsHomeAssistantApp() ? "app" : "server"} />;
}

import { connection } from "next/server";
import { PairDevicePage } from "@/components/pair/PairDevicePage";
import { appStoresFor, pairConnect } from "@/lib/pair-device";
import { demoModeEnabled } from "@/server/env";
import { runsAsHomeAssistantApp } from "@/server/home-assistant-app";
import { updateTrack } from "@/server/update-check";

/** `?connect=device`, `agent` or `home-assistant` opens that flow on arrival (`pairConnectLink`). */
export default async function Page({ searchParams }: { searchParams: Promise<{ connect?: string | string[] }> }) {
  // Read per request: the image is the same on every track, and FAMILYFI_UPDATE_TAG says which one this is.
  await connection();
  const { connect } = await searchParams;
  return <PairDevicePage stores={appStoresFor(updateTrack())} connect={pairConnect(connect)} homeAssistant={demoModeEnabled() ? "demo" : runsAsHomeAssistantApp() ? "app" : "server"} />;
}

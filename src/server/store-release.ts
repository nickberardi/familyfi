import { storeReleaseFor, type StoreRelease } from "@/lib/pair-device";
import { APP_VERSION } from "@/lib/version";
import { demoModeEnabled } from "./env";

/**
 * Which app links the pairing pages show: TestFlight on a server running a pre-release (an odd minor
 * since 2.0), the App Store listings on a full release. The hosted demo always shows the App Store's,
 * whatever it runs, since only a server someone installed from a pre-release sends people to TestFlight.
 */
export function pairingStoreRelease(version: string = APP_VERSION, source: Record<string, string | undefined> = process.env): StoreRelease {
  return demoModeEnabled(source) ? "full" : storeReleaseFor(version);
}

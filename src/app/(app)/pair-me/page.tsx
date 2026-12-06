import { connection } from "next/server";
import { PairMePage } from "@/components/pair/PairMePage";
import { meAppStoresFor } from "@/lib/pair-device";
import { pairingStoreRelease } from "@/server/store-release";

export default async function Page() {
  // Read per request: FAMILYFI_MODE says whether this is the hosted demo.
  await connection();
  return <PairMePage stores={meAppStoresFor(pairingStoreRelease())} />;
}

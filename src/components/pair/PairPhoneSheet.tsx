"use client";

import { request } from "@/lib/api";
import type { ConnectionRoute, PairedPhone } from "@/lib/types";
import { PairingActions, PairingBody } from "@/ui/PairingSheet";
import { usePairing } from "@/ui/use-pairing";
import { useAppData } from "@/components/AppDataProvider";
import { SheetFrame } from "./SheetFrame";

/**
 * Pair a device through the published route, or the home route while none is: name the device and choose the administrator it signs in
 * as (or, for FamilyFi Me on a child's phone, the family member it is for), then show the single-use pairing code,
 * as a QR and as text to copy. Both are the same string, the only one the app accepts. Closing the sheet or
 * regenerating cancels a code nobody claimed, so a QR left on screen dies with it.
 */
export function PairPhoneSheet({
  route,
  home,
  replacing,
  child,
  onClose,
  onPaired,
}: {
  /** The address the phone pairs over: the route Remote access publishes, or else the home route. */
  route: ConnectionRoute;
  /** `route` is the home route, so the phone must be on home Wi-Fi. */
  home?: boolean;
  /** Re-pairing: the phone, active or revoked, this pairing replaces once it is claimed. */
  replacing?: PairedPhone | null;
  /** FamilyFi Me on a child's phone, first for this family member when given. */
  child?: { groupId?: string };
  onClose: () => void;
  onPaired: () => void;
}) {
  const { session, groups } = useAppData();
  const pairing = usePairing({ request, route, home, replacing, username: session?.username ?? null, onPaired, ...(child ? { child: { groups, groupId: child.groupId } } : {}) });
  return (
    <SheetFrame size="form" title={pairing.heading.title} sub={pairing.heading.sub} onClose={onClose} footer={<PairingActions pairing={pairing} onClose={onClose} />}>
      <PairingBody pairing={pairing} />
    </SheetFrame>
  );
}

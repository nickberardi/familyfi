"use client";

import { useRouter } from "next/navigation";
import { NO_ROUTE_COPY } from "@/lib/pair-device";
import { Alert } from "@/ui/Alert";
import { HOME_ACCESS_ANCHOR, HOME_ACCESS_SETTINGS } from "./HomeAccessCard";

/**
 * Why a pairing page's header button is off: no phone can reach FamilyFi until In-home access has a
 * saved address or remote access publishes a route. It sits under the header, where a touch screen
 * shows it too, and opens In-home access in Settings.
 */
export function NoRouteAlert({
  children,
  title = NO_ROUTE_COPY.title,
  testID,
}: {
  children: string;
  title?: string;
  testID: string;
}) {
  const router = useRouter();
  return (
    <Alert
      tone="warning"
      role="status"
      title={title}
      action={{
        label: NO_ROUTE_COPY.openHomeAccess,
        onPress: () =>
          router.push(`${HOME_ACCESS_SETTINGS}#${HOME_ACCESS_ANCHOR}`),
        testID: `${testID}-home-access`,
      }}
      testID={testID}
    >
      {children}
    </Alert>
  );
}

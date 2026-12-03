"use client";

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { DEVICE_FILTERS, deviceFilterLabel, type DeviceFilterId } from "@/lib/device-list";

import type { ApiRequest, ErrorNotice } from "@/lib/api-client";

import { AssignNeededBanner } from "./AssignNeededBanner";
import { MeDeviceCard } from "./MeDeviceCard";
import { PrivateAddressNotice } from "./PrivateAddress";
import { QuarantineCard } from "./QuarantineCard";
import { useUI } from "./UIContext";
import type { DeviceList } from "./use-device-list";

/**
 * What sits above the Devices list on every client: the group a link asked devices for, the device
 * FamilyFi Me runs on when Checkup's link asks for it (with `request`), quarantine's
 * switch, the private-address notice, and the filter. The filter is the platform's segmented control
 * unless the client passes its own row, as the web does to keep its search beside it.
 */
export function DevicesHeader({
  list,
  disabled,
  filter,
  request,
  getError,
}: {
  list: DeviceList;
  /** Reads the paired app Checkup's "Choose it on Devices" names; without it that choice isn't offered. */
  request?: ApiRequest;
  /** The household's error, and its link, after a write that did not land. */
  getError?: () => ErrorNotice | null;
  /** While a write is under way or the household is stale. */
  disabled?: boolean;
  filter?: ReactNode;
}) {
  const ui = useUI();
  const { quarantine } = list;
  return (
    <View style={styles.header}>
      {list.needsDevices ? <AssignNeededBanner group={list.needsDevices} /> : null}
      {list.me && request ? (
        <MeDeviceCard
          pairedId={list.me.pairedId}
          devices={list.devices}
          now={list.me.now}
          request={request}
          mutate={list.me.mutate}
          reload={list.me.reload}
          getError={getError}
          disabled={disabled}
        />
      ) : null}
      {quarantine ? <QuarantineCard enforced={quarantine.enforced} disabled={disabled} onToggle={quarantine.toggle} pausedLine={quarantine.pausedLine} onResume={quarantine.resume} /> : null}
      {list.privates.length ? <PrivateAddressNotice count={list.privates.length} showing={list.privateOnly} onShow={list.togglePrivateOnly} /> : null}
      {filter ?? (
        <ui.Segmented
          name="Show"
          value={list.filter}
          segments={DEVICE_FILTERS.map((item) => ({ value: item.id, label: deviceFilterLabel(item, list.devices) }))}
          onChange={(next) => list.setFilter(next as DeviceFilterId)}
          testID="device-filter"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: 16 },
});

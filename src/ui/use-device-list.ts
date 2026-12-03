"use client";

import { useMemo, useState } from "react";

import { privateAddressDevices } from "@/lib/checkup";
import { groupNeedingDevices } from "@/lib/device-assign";
import { DEVICE_FILTERS, DEVICES_COPY, deviceRemoveCopy, deviceSuggestions, filterDevices, quarantineTurnOnCopy, type DeviceFilterId } from "@/lib/device-list";
import { deleteDevice, setQuarantineEnforced } from "@/lib/device-writes";
import { assignDevices, runRuleAction } from "@/lib/group-writes";
import type { HouseholdPublic } from "@/lib/household-state";
import type { HouseholdStore } from "@/lib/household-store";
import { ruleStateLine } from "@/lib/rule-actions";
import { QUARANTINE_RULE_ID, type Rule } from "@/lib/rules";
import type { Device, Group } from "@/lib/types";

import { useUI } from "./UIContext";

/** The Devices list as `DevicesHeader` draws it and each client's own rows list it. */
export type DeviceList = ReturnType<typeof useDeviceList>;

const isFilter = (value: string | null | undefined): value is DeviceFilterId => DEVICE_FILTERS.some((item) => item.id === value);

/**
 * The Devices list behind each client's own rows: which devices show (the filter, the search and
 * Checkup's private-address filter), the group a link asked devices for, quarantine's switch and
 * its paused line, and removing a device after asking. The page's parameters are the web's:
 * `?assign=<group>` shows the Unassigned devices for a group with none, `?private=1` those with a
 * private Wi-Fi address, `?filter=` opens on one filter, and `?me=<paired device>` asks which device
 * FamilyFi Me runs on (Checkup's "Choose it on Devices"). A link that arrives while the list is
 * already showing applies again, on every client.
 *
 * On Unassigned it also offers the groups devices look like they belong to (`suggestions`, by name
 * only, each one until Not now), and ticking several to put in one group: a group's link picks that
 * group to start with.
 */
export function useDeviceList({
  devices,
  groups,
  rules,
  household,
  mutate,
  reload,
  now,
  params,
}: {
  devices: Device[];
  groups: Group[];
  rules: readonly Rule[];
  household: Pick<HouseholdPublic, "timezone" | "quarantineEnforced"> | null;
  mutate: HouseholdStore["mutate"];
  /** Reads the household again after putting several devices in a group fails part way. */
  reload?: HouseholdStore["reload"];
  now: Date;
  params: { assign?: string | null; private?: string | null; filter?: string | null; me?: string | null };
}) {
  const ui = useUI();
  const assignGroup = groups.find((group) => group.id === params.assign) ?? null;
  // Only a group that still has no devices is told it needs one; any group's link opens Unassigned.
  const needsDevices = groupNeedingDevices(groups, devices, params.assign);
  const [filter, setFilter] = useState<DeviceFilterId>(isFilter(params.filter) ? params.filter : assignGroup ? "loose" : "all");
  // The list can stay open while a link arrives (the navigation's "needs a device" link on the
  // web, a tab behind another screen in the app): a group's link shows the Unassigned devices again.
  // A filter link does the same: an alert's "familyfi://devices?filter=loose" shows Unassigned
  // even when the list was already open on Everything.
  const [shownFilter, setShownFilter] = useState(params.filter);
  if (params.filter !== shownFilter) {
    setShownFilter(params.filter);
    if (isFilter(params.filter)) setFilter(params.filter);
  }
  const [shownAssign, setShownAssign] = useState(params.assign);
  if (params.assign !== shownAssign) {
    setShownAssign(params.assign);
    if (params.assign) setFilter("loose");
  }
  // Checkup's "Show on Devices" too: back to All (a group's link may have left it on Unassigned),
  // so every device the notice counts is listed. A search stays, since its text shows in the field.
  const [privateOnly, setPrivateOnly] = useState(params.private === "1");
  const [shownPrivate, setShownPrivate] = useState(params.private);
  if (params.private !== shownPrivate) {
    setShownPrivate(params.private);
    if (params.private === "1") {
      setPrivateOnly(true);
      setFilter("all");
    }
  }
  const [query, setQuery] = useState("");

  const privates = useMemo(() => privateAddressDevices(devices), [devices]);
  const privateMacs = useMemo(() => new Set(privates.map((device) => device.mac)), [privates]);
  const rows = useMemo(() => {
    const listed = filterDevices(devices, groups, filter, query);
    // The filter needs the notice that clears it: with no private addresses it does nothing.
    return privateOnly && privates.length ? listed.filter((device) => privates.includes(device)) : listed;
  }, [devices, filter, groups, query, privateOnly, privates]);

  // Suggestions and ticking belong to Unassigned. A suggestion put away with Not now stays away
  // while the list is open; the devices stay on the list.
  const unassigned = filter === "loose";
  const [dismissed, setDismissed] = useState<string[]>([]);
  const suggestions = useMemo(
    () => (unassigned && !query.trim() && !privateOnly ? deviceSuggestions(devices, groups).filter((item) => !dismissed.includes(item.group.id)) : []),
    [devices, groups, unassigned, query, privateOnly, dismissed],
  );
  const [picked, setPicked] = useState<string[]>([]);
  // Only devices still on the list stay ticked: one assigned elsewhere, or filtered away, drops out.
  const selected = unassigned ? rows.filter((device) => picked.includes(device.mac) && !device.runsFamilyFi) : [];
  const [target, setTarget] = useState<string | null>(assignGroup?.id ?? null);
  const [shownTarget, setShownTarget] = useState(assignGroup?.id ?? null);
  if ((assignGroup?.id ?? null) !== shownTarget) {
    setShownTarget(assignGroup?.id ?? null);
    if (assignGroup) setTarget(assignGroup.id);
  }
  const targetGroup = groups.find((group) => group.id === target) ?? null;
  const put = (list: Device[], group: Pick<Group, "id" | "name">) => assignDevices({ mutate, reload: reload ?? (async () => {}) }, list, group);

  const enforced = household?.quarantineEnforced === true;
  // Quarantine is also the built-in rule on Rules: while it is paused, the card says until when.
  const quarantineRule = rules.find((rule) => rule.id === QUARANTINE_RULE_ID);
  const pausedLine = quarantineRule && enforced ? ruleStateLine(quarantineRule, household?.timezone ?? "UTC", now) : null;

  return {
    devices,
    needsDevices,
    /** FamilyFi Me that a Checkup link asks to choose the device of, and what choosing it needs. */
    me: params.me ? { pairedId: params.me, now, mutate, reload } : null,
    filter,
    setFilter,
    query,
    setQuery,
    privates,
    privateMacs,
    privateOnly,
    togglePrivateOnly: () => setPrivateOnly((showing) => !showing),
    rows,
    /** Unassigned devices whose names have a group's name in them, by group. */
    suggestions,
    /** Puts a suggestion's devices, or the ones still ticked in it, in its group. */
    acceptSuggestion: (suggestion: (typeof suggestions)[number], only?: string[]) =>
      put(only ? suggestion.devices.filter((device) => only.includes(device.mac)) : suggestion.devices, suggestion.group),
    dismissSuggestion: (groupId: string) => setDismissed((list) => [...list, groupId]),
    /** Ticking rows on Unassigned, and the group they go to. */
    selection: {
      enabled: unassigned,
      devices: selected,
      isSelected: (device: Pick<Device, "mac">) => selected.some((item) => item.mac === device.mac),
      toggle: (device: Pick<Device, "mac">) =>
        setPicked((list) => (list.includes(device.mac) ? list.filter((mac) => mac !== device.mac) : [...list, device.mac])),
      selectAll: () => setPicked(rows.filter((device) => !device.runsFamilyFi).map((device) => device.mac)),
      clear: () => setPicked([]),
      target: targetGroup,
      setTarget,
      /** Puts every ticked device in the chosen group, or `group` when given, then clears the ticks; true once it landed. */
      put: async (group: Pick<Group, "id" | "name"> | null = targetGroup) => {
        if (!group || !selected.length) return false;
        // Ticks stay until the write lands, so a failed one can be sent again as it was.
        if (!(await put(selected, group))) return false;
        setPicked([]);
        return true;
      },
    },
    /** Why the list is empty: no devices at all, or none that match. */
    emptyText: devices.length === 0 ? DEVICES_COPY.noDevices : DEVICES_COPY.noMatch,
    /** Null until the household is known, so the switch never shows a state it has not read. */
    quarantine: household
      ? {
          enforced,
          pausedLine,
          // Turning it on asks first while devices aren't in a group.
          toggle: () =>
            void (async () => {
              const ask = enforced ? null : quarantineTurnOnCopy(devices);
              if (ask && !(await ui.confirm(ask))) return;
              await setQuarantineEnforced(mutate, !enforced);
            })(),
          resume: quarantineRule ? () => void runRuleAction(mutate, quarantineRule, "resume") : undefined,
        }
      : null,
    /** Asks first, saying what removing it does while quarantine keeps unassigned devices offline. */
    remove: async (device: Device) => {
      const copy = deviceRemoveCopy(device, enforced && !pausedLine);
      if (await ui.confirm({ title: copy.title, message: copy.message, confirmLabel: copy.confirm, destructive: true })) void deleteDevice(mutate, device);
    },
  };
}

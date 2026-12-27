"use client";

import { useState } from "react";
import Link from "next/link";
import { useWindowDimensions } from "react-native";

import { useWords } from "@/i18n/WordsProvider";
import { DeviceLink } from "@/components/DeviceLink";
import { Icon } from "@/components/ui/Icon";
import { deviceStatus } from "@/lib/device-actions";
import { deviceName, knownDeviceName } from "@/lib/device-assign";
import { deviceKindLabel } from "@/lib/display";
import { groupDetailColor } from "@/lib/group-actions";
import { groupDetailCopy, rulesNeedDevice } from "@/lib/group-form";
import type { Device, Group } from "@/lib/types";

import { blockable, DeviceBlockButton, type DeviceBlock } from "./DeviceBlockButton";
import { DeviceMark } from "./DeviceMark";
import { StatusBadge } from "./StatusBadge";

/**
 * The width at which a row's columns start, beside the 232px sidebar: narrower, they leave a device's
 * name, badge and state line too little room, so the row stacks as on a phone. The same width as
 * `.ff-group-device-grid` in globals.css and the `min-[1152px]:` classes here.
 */
const COLUMNS_FROM = 1152;

/**
 * The group's devices as the Devices page lists them: type, name and kind, then their addresses, each row opening the device.
 * With `block`, a row also says what blocks the device and has its button.
 */
export function GroupDevicesCard({
  group,
  members,
  timezone,
  now,
  block,
}: {
  group: Group;
  members: Device[];
  timezone: string;
  now: Date;
  block?: DeviceBlock;
}) {
  const words = useWords();
  const copy = groupDetailCopy(words);
  const assignHref = `/devices?assign=${group.id}`;
  return (
    // Not clipped, and over the cards after it, since a row's dropdown can hang past its edge.
    <section className="relative z-10 rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
      <div className="flex items-center gap-2.5 border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
        <h2 className="flex-1 text-[14px] font-semibold">{copy.devices[group.kind]}</h2>
        <Link href={assignHref} className="text-[14px] font-semibold text-[var(--ff-accent)]">
          {copy.assignDevices}
        </Link>
      </div>
      {members.length === 0 ? (
        <p className="px-[18px] py-4 text-[14px] text-[var(--ff-muted)]">
          {copy.noDevices}
          {rulesNeedDevice(group) ? (
            <>
              {" "}
              {copy.rulesNeedDevice.before}
              <Link href={assignHref} className="font-semibold text-[var(--ff-accent)]">
                {copy.rulesNeedDevice.link}
              </Link>
              {copy.rulesNeedDevice.after}
            </>
          ) : null}
        </p>
      ) : (
        <>
          <div className="ff-group-device-grid grid items-center gap-3.5 bg-[var(--ff-field-soft)] px-[18px] py-2.5 text-[14px] font-semibold text-[var(--ff-muted)]">
            <div>{copy.deviceColumns.device}</div>
            <div className="hidden min-[1152px]:block">{copy.deviceColumns.address}</div>
            <div className="hidden min-[1152px]:block">{copy.deviceColumns.hardware}</div>
            <div aria-hidden="true" className="hidden min-[1152px]:block" />
            <div aria-hidden="true" />
          </div>
          {members.map((device) => (
            <DeviceRow key={device.mac} device={device} group={group} timezone={timezone} now={now} block={block} />
          ))}
        </>
      )}
    </section>
  );
}

/**
 * One device: the link that opens it reaches over the whole row, and its button sits above that link
 * rather than in it, so neither is inside the other. While its dropdown is open the row is over the
 * rows after it.
 */
function DeviceRow({ device, group, timezone, now, block }: { device: Device; group: Group; timezone: string; now: Date; block?: DeviceBlock }) {
  const words = useWords();
  const columns = useWindowDimensions().width >= COLUMNS_FROM;
  const [menuOpen, setMenuOpen] = useState(false);
  const own = block && blockable(device, group) ? block : null;
  const status = own ? deviceStatus(device, group, own.rules, timezone, now, words) : null;
  return (
    <div
      data-testid={`device-row-${device.mac}`}
      className={`ff-group-device-grid relative isolate grid items-center gap-2 border-t border-[var(--ff-hairline)] px-[18px] py-2.5 text-[var(--ff-ink)] last:rounded-b-[11px] hover:bg-[var(--ff-field-soft)] min-[1152px]:gap-3.5 ${menuOpen ? "z-10" : ""}`}
    >
      <DeviceLink device={device} fromGroupId={group.id} className="flex min-w-0 items-start gap-2.5 after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ff-accent)] min-[1152px]:items-center">
        <DeviceMark hostname={knownDeviceName(device)} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[14px]">
            <div className="min-w-0 truncate">{deviceName(device, words)}</div>
            {status?.badge ? <StatusBadge badge={status.badge} testID={`device-badge-${device.mac}`} /> : null}
          </div>
          {/* Not blocked, a row says nothing: its group's line is above the list, and on the device's page. */}
          {status?.badge && status.detail ? (
            <div className="text-[14px]" style={{ color: groupDetailColor(status.change) }}>
              {status.detail}
            </div>
          ) : null}
          <div className="text-[14px] text-[var(--ff-muted)] min-[1152px]:truncate">
            {deviceKindLabel(knownDeviceName(device), words)}
            {/* The address columns hide when the row stacks, so the MAC tells unnamed devices apart there: it goes
                under a longer type rather than being cut. */}
            <span className="font-mono min-[1152px]:hidden">
              {" "}
              <span className="whitespace-nowrap">· {device.mac.toUpperCase()}</span>
            </span>
          </div>
        </div>
      </DeviceLink>
      <div className="hidden min-w-0 truncate font-mono text-[14px] text-[var(--ff-muted)] min-[1152px]:block">{device.ip ?? "—"}</div>
      <div className="hidden min-w-0 truncate font-mono text-[14px] text-[var(--ff-muted)] min-[1152px]:block">{device.mac.toUpperCase()}</div>
      {/* Stacked, it lines up with the name, past the 28px mark and its gap. */}
      <div className={own ? "relative z-10 col-start-1 row-start-2 justify-self-start pl-[38px] min-[1152px]:col-auto min-[1152px]:row-auto min-[1152px]:justify-self-end min-[1152px]:pl-0" : "hidden min-[1152px]:block"}>
        {own ? <DeviceBlockButton device={device} group={group} block={own} timezone={timezone} now={now} align={columns ? "right" : "left"} onOpenChange={setMenuOpen} /> : null}
      </div>
      <span aria-hidden="true" className={`flex text-[var(--ff-chevron)] ${own ? "col-start-2 row-span-2 row-start-1 min-[1152px]:col-auto min-[1152px]:row-auto" : ""}`}>
        <Icon name="caret-right" size={14} />
      </span>
    </div>
  );
}

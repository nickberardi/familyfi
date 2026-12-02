"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { DeviceLink } from "@/components/DeviceLink";
import { useSearchParams } from "next/navigation";
import { DeviceAssignSelect } from "@/components/DeviceAssign";
import { deviceName } from "@/lib/device-assign";
import {
  DEVICE_FILTERS,
  DEVICES_COPY as COPY,
  deviceAddressSuffix,
  deviceFilterLabel,
  deviceRemoveCopy,
  FAMILYFI_COMPUTER_COPY,
} from "@/lib/device-list";
import { dismissFamilyfiNotice } from "@/lib/device-writes";
import { FamilyfiComputerDialog } from "@/components/FamilyfiComputerDialog";
import { PairedAppDialog } from "@/components/PairedAppDialog";
import { PAIRED_APP_COPY, pairedAppLocked } from "@/lib/paired-app";
import { PairedAppMark } from "@/ui/PairedAppMark";
import { Icon } from "@/components/ui/Icon";
import { FamilyfiComputerMark, FamilyfiComputerNotice } from "@/ui/FamilyfiComputer";
import { PageHeader } from "@/components/PageHeader";
import { useAppData } from "@/components/AppDataProvider";
import { deviceKindLabel } from "@/lib/display";
import { DeviceIdentity } from "@/ui/DeviceIdentity";
import { DeviceMark } from "@/ui/DeviceMark";
import { DevicesHeader } from "@/ui/DevicesHeader";
import { PrivateAddressMark } from "@/ui/PrivateAddress";
import { useDeviceList } from "@/ui/use-device-list";

/** How long the notice must have shown before leaving Devices puts it away: longer than StrictMode's remount. */
const NOTICE_READ_MS = 1000;

export default function DevicesPage() {
  return (
    <Suspense fallback={<p className="px-6 py-4 text-[14px] text-[var(--ff-muted)]">{COPY.loading}</p>}>
      <DevicesBody />
    </Suspense>
  );
}

function DevicesBody() {
  const { devices, groups, rules, unifi, household, store, busy } = useAppData();
  const searchParams = useSearchParams();
  const [now, setNow] = useState(() => new Date(0));
  useEffect(() => {
    const first = window.setTimeout(() => setNow(new Date()), 0);
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);
  // Checkup's "Show on Devices" arrives with `?private=1`, and a group with no devices with `?assign=`.
  const list = useDeviceList({
    devices,
    groups,
    rules,
    household,
    mutate: store.mutate,
    now,
    params: { assign: searchParams.get("assign"), private: searchParams.get("private"), filter: searchParams.get("filter") },
  });
  const { rows, filter, setFilter, query, setQuery, privateMacs } = list;
  const networks = unifi?.networks ?? [];
  // The computer FamilyFi runs on: its ? and the notice's check open the same question.
  const [asking, setAsking] = useState(false);
  // A device running a person's paired app: its ? asks whether to move it anyway.
  const [moving, setMoving] = useState<string | null>(null);
  const movingDevice = moving ? (devices.find((device) => device.mac === moving) ?? null) : null;
  const computer = devices.find((device) => device.runsFamilyFi) ?? null;
  const notice = household?.familyfiComputer?.notice;
  // The notice is said once: leaving the page after it showed puts it away. A second's grace keeps a
  // development remount (React's StrictMode) from putting it away before anyone read it.
  const noticeShown = useRef(0);
  const showingNotice = Boolean(notice && computer);
  useEffect(() => {
    noticeShown.current = showingNotice ? Date.now() : 0;
  }, [showingNotice]);
  const mutate = store.mutate;
  useEffect(
    () => () => {
      if (noticeShown.current && Date.now() - noticeShown.current > NOTICE_READ_MS) void dismissFamilyfiNotice(mutate);
    },
    [mutate],
  );

  return (
    <>
      <PageHeader title={COPY.title} sub={COPY.subtitle} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {notice && computer ? (
          <FamilyfiComputerNotice name={deviceName(computer)} movedFromGroup={notice.movedFromGroup} onCheck={() => setAsking(true)} />
        ) : null}
        <DevicesHeader
          list={list}
          disabled={busy}
          filter={
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex gap-0.5 rounded-lg bg-[var(--ff-field)] p-0.5">
                {DEVICE_FILTERS.map((item) => {
                  const on = filter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      className="rounded-md px-2.5 py-1.5 text-[14px] md:px-3.5"
                      style={{
                        fontWeight: on ? 600 : 500,
                        background: on ? "var(--ff-ink-on-fill)" : "transparent",
                        color: on ? "var(--ff-ink)" : "var(--ff-muted)",
                        boxShadow: on ? "var(--ff-shadow-knob)" : "none",
                      }}
                    >
                      {deviceFilterLabel(item, devices)}
                    </button>
                  );
                })}
              </div>
              <div className="flex-1" />
              <input
                className="w-full max-w-[260px] rounded-[7px] border border-[var(--ff-input-line)] px-2.5 py-2 text-[16px] md:text-[14px]"
                placeholder={COPY.search}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          }
        />

        {rows.length === 0 ? (
          <p className="rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)] p-[18px] text-[14px] text-[var(--ff-muted)]">
            {list.emptyText}
          </p>
        ) : (
          <div className="overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
            <div>
              <div className="ff-device-grid grid items-center gap-3.5 bg-[var(--ff-field-soft)] px-[18px] py-2.5 text-[14px] font-semibold text-[var(--ff-muted)]">
                <div>Device</div>
                <div className="hidden xl:block">Address</div>
                <div className="hidden lg:block">Hardware</div>
                <div>Belongs to</div>
                <div aria-hidden="true" />
              </div>
              {rows.map((device) => {
                const name = deviceName(device);
                return (
                  <div
                    key={device.mac}
                    className={`ff-device-grid grid items-center gap-3.5 border-t border-[var(--ff-hairline)] px-[18px] py-2.5 hover:bg-[var(--ff-field-soft)] ${device.runsFamilyFi ? "bg-[var(--ff-row-network)]" : ""}`}
                  >
                    <DeviceLink device={device} className="flex min-w-0 items-center gap-2.5">
                      <DeviceMark hostname={device.hostname} />
                      <DeviceIdentity
                        device={device}
                        networks={networks}
                        name={name}
                        timezone={household?.timezone ?? "UTC"}
                        now={now}
                        inline={<span className="lg:hidden">{deviceAddressSuffix(device)}</span>}
                        below={
                          device.runsFamilyFi ? (
                            <div className="mt-0.5 flex items-center gap-2">
                              <span className="hidden text-[14px] text-[var(--ff-muted)] lg:inline">{deviceKindLabel(device.hostname)}</span>
                              <FamilyfiComputerMark />
                            </div>
                          ) : device.pairedApp ? (
                            <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2">
                              <PairedAppMark app={device.pairedApp} />
                              {privateMacs.has(device.mac) ? <PrivateAddressMark /> : null}
                            </div>
                          ) : privateMacs.has(device.mac) ? (
                            <div className="mt-0.5">
                              <PrivateAddressMark />
                            </div>
                          ) : (
                            <div className="mt-0.5 hidden truncate text-[14px] text-[var(--ff-muted)] lg:block">{deviceKindLabel(device.hostname)}</div>
                          )
                        }
                      />
                    </DeviceLink>
                    <div className="hidden min-w-0 truncate font-mono text-[14px] text-[var(--ff-muted)] xl:block">
                      {device.ip ?? "—"}
                    </div>
                    <div className="hidden min-w-0 truncate font-mono text-[14px] text-[var(--ff-muted)] lg:block">
                      {device.mac.toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <DeviceAssignSelect device={device} groups={groups} />
                    </div>
                    {device.runsFamilyFi ? (
                      <button
                        type="button"
                        onClick={() => setAsking(true)}
                        aria-label={FAMILYFI_COMPUTER_COPY.ask}
                        title={FAMILYFI_COMPUTER_COPY.ask}
                        className="-m-1.5 flex h-8 w-8 items-center justify-center rounded-md"
                        style={{ color: "var(--ff-accent)" }}
                        data-testid="familyfi-computer-ask-button"
                      >
                        <Icon name="question" size={18} />
                      </button>
                    ) : pairedAppLocked(device) && device.pairedApp?.person ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setMoving(device.mac)}
                        aria-label={PAIRED_APP_COPY.ask(device.pairedApp.person)}
                        title={PAIRED_APP_COPY.ask(device.pairedApp.person)}
                        className="-m-1.5 flex h-8 w-8 items-center justify-center rounded-md disabled:opacity-40"
                        style={{ color: "var(--ff-accent)" }}
                        data-testid={`paired-app-ask-${device.mac}`}
                      >
                        <Icon name="question" size={18} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void list.remove(device)}
                        aria-label={deviceRemoveCopy(device).label}
                        className="flex h-5 w-5 items-center justify-center rounded-md text-[14px] leading-none disabled:opacity-40"
                        style={{ color: "var(--ff-danger)" }}
                      >
                        &times;
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {devices.length > 0 && !computer ? (
          <p className="text-[14px] leading-[21px] text-[var(--ff-muted)]" data-testid="familyfi-computer-unknown">
            {FAMILYFI_COMPUTER_COPY.unknown}{" "}
            <button type="button" className="font-semibold text-[var(--ff-accent)] hover:underline" onClick={() => setAsking(true)} data-testid="familyfi-computer-choose-button">
              {FAMILYFI_COMPUTER_COPY.chooseIt}
            </button>
          </p>
        ) : null}
      </div>
      {asking ? <FamilyfiComputerDialog device={computer} now={now} onClose={() => setAsking(false)} /> : null}
      {movingDevice ? <PairedAppDialog device={movingDevice} onClose={() => setMoving(null)} /> : null}
    </>
  );
}

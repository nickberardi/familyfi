"use client";

import { useWords } from "@/i18n/WordsProvider";
import { Suspense, useEffect, useRef, useState } from "react";
import { DeviceLink } from "@/components/DeviceLink";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { DeviceAssignSelect } from "@/components/DeviceAssign";
import { deviceName, knownDeviceName } from "@/lib/device-assign";
import {
  DEVICE_FILTERS,
  deviceAddressSuffix,
  deviceBulkCopy,
  deviceFilterLabel,
  deviceGroupOptions,
  deviceJoinedLine,
  deviceRemoveCopy,
  devicesCopy,
  familyfiComputerCopy,
} from "@/lib/device-list";
import { dismissFamilyfiNotice } from "@/lib/device-writes";
import { FamilyfiComputerDialog } from "@/components/FamilyfiComputerDialog";
import { PairedAppDialog } from "@/components/PairedAppDialog";
import { Modal } from "@/components/ui/Modal";
import { ME_DEVICE_TITLE_ID, MeDeviceSheet } from "@/ui/MeDeviceSheet";
import { pairedAppCopy, pairedAppLocked } from "@/lib/paired-app";
import { PairedAppMark } from "@/ui/PairedAppMark";
import { Icon } from "@/components/ui/Icon";
import { FamilyfiComputerMark, FamilyfiComputerNotice } from "@/ui/FamilyfiComputer";
import { PageHeader } from "@/components/PageHeader";
import { useAppData } from "@/components/AppDataProvider";
import { request } from "@/lib/api";
import { deviceKindLabel } from "@/lib/display";
import { DeviceIdentity } from "@/ui/DeviceIdentity";
import { DeviceMark } from "@/ui/DeviceMark";
import { DevicesHeader } from "@/ui/DevicesHeader";
import { PrivateAddressMark } from "@/ui/PrivateAddress";
import { DeviceSuggestionCard } from "@/ui/DeviceSuggestionCard";
import { Tick } from "@/ui/Tick";
import { useUI } from "@/ui/UIContext";
import { useDeviceList } from "@/ui/use-device-list";
import { PRIMARY_BUTTON } from "@/components/ui/buttons";

/** How long the notice must have shown before leaving Devices puts it away: longer than StrictMode's remount. */
const NOTICE_READ_MS = 1000;

export default function DevicesPage() {
  const words = useWords();
  return (
    <Suspense fallback={<p className="px-6 py-4 text-[14px] text-[var(--ff-muted)]">{devicesCopy(words).loading}</p>}>
      <DevicesBody />
    </Suspense>
  );
}

function DevicesBody() {
  const words = useWords();
  const copy = devicesCopy(words);
  const bulk = deviceBulkCopy(words);
  const computerCopy = familyfiComputerCopy(words);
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
    reload: store.reload,
    now,
    params: { assign: searchParams.get("assign"), private: searchParams.get("private"), filter: searchParams.get("filter") },
  });
  // Checkup's "Choose it on Devices" arrives with `?me=<paired device>` and opens a sheet over the
  // list. Closing it drops the parameter, so coming back to Devices doesn't open it again.
  const router = useRouter();
  const pathname = usePathname();
  const choosingMe = searchParams.get("me");
  const closeMe = () => {
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete("me");
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const getError = () => {
    const { error: text, errorLink } = store.getState();
    return text ? { text, ...(errorLink ? { link: errorLink } : {}) } : null;
  };
  const { rows, filter, setFilter, query, setQuery, privateMacs, selection } = list;
  const tickable = selection.enabled ? rows.filter((device) => !device.runsFamilyFi) : [];
  const ticking = tickable.length > 0;
  const allTicked = ticking && selection.devices.length === tickable.length;
  const ui = useUI();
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
      <PageHeader title={copy.title} sub={copy.subtitle} />
      <div className="flex flex-col gap-4 p-4 md:p-6">
        {notice && computer ? (
          <FamilyfiComputerNotice name={deviceName(computer, words)} movedFromGroup={notice.movedFromGroup} onCheck={() => setAsking(true)} />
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
                      {deviceFilterLabel(item, devices, words)}
                    </button>
                  );
                })}
              </div>
              <div className="flex-1" />
              <input
                className="w-full max-w-[260px] rounded-[7px] border border-[var(--ff-input-line)] px-2.5 py-2 text-[16px] md:text-[14px]"
                placeholder={copy.search}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          }
        />

        {list.suggestions.map((suggestion) => (
          <DeviceSuggestionCard
            key={suggestion.group.id}
            suggestion={suggestion}
            now={now}
            disabled={busy}
            onPut={(macs) => void list.acceptSuggestion(suggestion, macs)}
            onDismiss={() => list.dismissSuggestion(suggestion.group.id)}
          />
        ))}

        {rows.length === 0 ? (
          <p className="rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)] p-[18px] text-[14px] text-[var(--ff-muted)]">
            {list.emptyText}
          </p>
        ) : (
          // Clipped rather than hidden, so the selection bar sticks to the bottom of the window.
          <div className="overflow-clip rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
            <div>
              <div className={`ff-device-grid ${ticking ? "ff-device-grid-select" : ""} grid items-center gap-3.5 bg-[var(--ff-field-soft)] px-[18px] py-2.5 text-[14px] font-semibold text-[var(--ff-muted)]`}>
                {ticking ? (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={allTicked ? true : selection.devices.length ? "mixed" : false}
                    aria-label={bulk.selectAll}
                    onClick={() => (selection.devices.length ? selection.clear() : selection.selectAll())}
                    className="flex"
                    data-testid="device-select-all"
                  >
                    <Tick on={allTicked} mixed={!allTicked && selection.devices.length > 0} />
                  </button>
                ) : null}
                <div>{words.t("devices.columnDevice")}</div>
                <div className="hidden xl:block">{words.t("devices.columnAddress")}</div>
                <div className="hidden lg:block">{words.t("devices.columnHardware")}</div>
                <div className={ticking ? "hidden md:block" : undefined}>{words.t("devices.columnBelongsTo")}</div>
                <div aria-hidden="true" />
              </div>
              {rows.map((device) => {
                const name = deviceName(device, words);
                const ticked = selection.isSelected(device);
                const joined = selection.enabled ? deviceJoinedLine(device, now, words) : null;
                return (
                  <div
                    key={device.mac}
                    className={`ff-device-grid ${ticking ? "ff-device-grid-select" : ""} grid items-center gap-3.5 border-t border-[var(--ff-hairline)] px-[18px] py-2.5 hover:bg-[var(--ff-field-soft)] ${device.runsFamilyFi ? "bg-[var(--ff-row-network)]" : ticked ? "bg-[var(--ff-accent-wash)]" : ""}`}
                  >
                    {ticking ? (
                      device.runsFamilyFi ? (
                        <div aria-hidden="true" />
                      ) : (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={ticked}
                          aria-label={bulk.checkLabel(name)}
                          onClick={() => selection.toggle(device)}
                          className="-m-2 flex p-2"
                          data-testid={`device-select-${device.mac}`}
                        >
                          <Tick on={ticked} />
                        </button>
                      )
                    ) : null}
                    <DeviceLink device={device} className="flex min-w-0 items-center gap-2.5">
                      <DeviceMark hostname={knownDeviceName(device)} />
                      <DeviceIdentity
                        device={device}
                        networks={networks}
                        name={name}
                        timezone={household?.timezone ?? "UTC"}
                        now={now}
                        inline={<span className="lg:hidden">{deviceAddressSuffix(device)}</span>}
                        below={
                          device.runsFamilyFi ? (
                            <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2">
                              <span className="hidden text-[14px] text-[var(--ff-muted)] lg:inline">{deviceKindLabel(knownDeviceName(device), words)}</span>
                              <FamilyfiComputerMark />
                              {device.pairedApp ? <PairedAppMark app={device.pairedApp} /> : null}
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
                          ) : joined ? (
                            <div className="mt-0.5 truncate text-[14px] text-[var(--ff-muted)]" data-testid={`device-joined-${device.mac}`}>
                              {joined}
                            </div>
                          ) : (
                            <div className="mt-0.5 hidden truncate text-[14px] text-[var(--ff-muted)] lg:block">{deviceKindLabel(knownDeviceName(device), words)}</div>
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
                    <div className={`min-w-0 ${ticking ? "ff-device-owner" : ""}`}>
                      <DeviceAssignSelect device={device} groups={groups} />
                    </div>
                    {device.runsFamilyFi ? (
                      <button
                        type="button"
                        onClick={() => setAsking(true)}
                        aria-label={computerCopy.ask}
                        title={computerCopy.ask}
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
                        aria-label={pairedAppCopy(device.pairedApp.clientType, words).ask(device.pairedApp.person)}
                        title={pairedAppCopy(device.pairedApp.clientType, words).ask(device.pairedApp.person)}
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
                        aria-label={deviceRemoveCopy(device, false, words).label}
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
            {selection.devices.length ? (
              <div
                className="sticky bottom-0 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--ff-hairline-card)] bg-[var(--ff-card)] px-[18px] py-3 text-[14px]"
                role="region"
                aria-label={bulk.selected(selection.devices.length)}
                data-testid="device-selection-bar"
              >
                <span className="font-semibold text-[var(--ff-ink)]">{bulk.selected(selection.devices.length)}</span>
                <button type="button" className="font-semibold text-[var(--ff-accent)] hover:underline" onClick={selection.clear} data-testid="device-selection-clear">
                  {bulk.clear}
                </button>
                {/* The group and the button stay together, right-most, and wrap as one onto their own line. */}
                <div className="ml-auto flex min-w-0 items-center gap-2">
                  <span className="whitespace-nowrap text-[var(--ff-muted)]" aria-hidden="true">
                    {bulk.putPrompt}
                  </span>
                  <ui.Select
                    label={bulk.menuTitle(selection.devices.length)}
                    value={selection.target?.id ?? ""}
                    placeholder={bulk.choose}
                    options={deviceGroupOptions(groups, words).filter((option) => option.value)}
                    onChange={(next) => selection.setTarget(next || null)}
                    testID="device-selection-group"
                  />
                <button
                  type="button"
                  className={`${PRIMARY_BUTTON} whitespace-nowrap`}
                  disabled={busy || !selection.target}
                  onClick={() => void selection.put()}
                  data-testid="device-selection-put"
                >
                  {bulk.put(selection.devices.length, selection.target)}
                </button>
                </div>
              </div>
            ) : null}
          </div>
        )}
        {devices.length > 0 && !computer ? (
          <p className="text-[14px] leading-[20px] text-[var(--ff-muted)]" data-testid="familyfi-computer-unknown">
            {computerCopy.unknown}{" "}
            <button type="button" className="font-semibold text-[var(--ff-accent)] hover:underline" onClick={() => setAsking(true)} data-testid="familyfi-computer-choose-button">
              {computerCopy.chooseIt}
            </button>
          </p>
        ) : null}
      </div>
      {asking ? <FamilyfiComputerDialog device={computer} now={now} onClose={() => setAsking(false)} /> : null}
      {movingDevice ? <PairedAppDialog device={movingDevice} onClose={() => setMoving(null)} /> : null}
      {choosingMe ? (
        <Modal labelledBy={ME_DEVICE_TITLE_ID} size="form" onClose={closeMe} testID="me-device-dialog">
          <MeDeviceSheet
            key={choosingMe}
            pairedId={choosingMe}
            devices={devices}
            now={now}
            timezone={household?.timezone ?? "UTC"}
            request={request}
            mutate={store.mutate}
            reload={store.reload}
            getError={getError}
            disabled={busy}
            onClose={closeMe}
          />
        </Modal>
      ) : null}
    </>
  );
}

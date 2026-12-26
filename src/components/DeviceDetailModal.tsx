"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAppData } from "@/components/AppDataProvider";
import { useDeviceBlock } from "@/components/DeviceBlockSheet";
import { deviceModalHistory } from "@/components/DeviceLink";
import { PRIMARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { privateAddressDevices } from "@/lib/checkup";
import { DEVICE_MODAL_PARAM, deviceDetail, deviceHref, deviceModalSearch } from "@/lib/device-detail";
import { devicesCopy } from "@/lib/device-list";
import { renameDevice } from "@/lib/device-writes";
import { DeviceDetailContent } from "@/ui/DeviceDetailContent";
import { useDeviceReading } from "@/ui/use-device-reading";
import { PrivateAddressCard } from "@/ui/PrivateAddress";

/** The device modal a wide screen opens over any page with `?device=<mac>`; its page is `/devices/<mac>`. */
export function DeviceDetailModal() {
  const mac = useSearchParams().get(DEVICE_MODAL_PARAM);
  useEffect(() => {
    // Back, or any other way the param goes, closes the modal; the next one starts fresh.
    if (!mac) deviceModalHistory.pushed = false;
  }, [mac]);
  const router = useRouter();
  const narrow = useSyncExternalStore(subscribeNarrow, isNarrow, () => false);
  useEffect(() => {
    // A phone opens a device as its page, as the design does, even from a shared modal link.
    if (mac && narrow) router.replace(deviceHref({ mac }));
  }, [mac, narrow, router]);
  return mac && !narrow ? <DeviceModal key={mac} mac={mac} /> : null;
}

const NARROW = "(max-width: 767px)";
function subscribeNarrow(onChange: () => void) {
  const media = window.matchMedia(NARROW);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
const isNarrow = () => window.matchMedia(NARROW).matches;

function DeviceModal({ mac }: { mac: string }) {
  const words = useWords();
  const copy = devicesCopy(words);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { devices, groups, unifi, household, loading, error, store, busy } = useAppData();
  const [now, setNow] = useState(() => new Date(0));
  useEffect(() => {
    const first = window.setTimeout(() => setNow(new Date()), 0);
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);

  // Focus goes back to the row that opened the modal, which stays on the page beneath it. It moves only
  // once the address no longer opens this device, so Strict Mode's rehearsal of the effect leaves it be.
  const [opener] = useState(() => deviceModalHistory.opener);
  useEffect(
    () => () => {
      const open = new URLSearchParams(window.location.search).get(DEVICE_MODAL_PARAM) === mac;
      if (!open && opener?.isConnected) opener.focus();
    },
    [opener, mac],
  );

  // A second Escape or Done before the first close lands must not step back twice.
  const closing = useRef(false);
  function close() {
    if (closing.current) return;
    closing.current = true;
    deviceModalHistory.opener = null;
    if (deviceModalHistory.pushed) {
      deviceModalHistory.pushed = false;
      router.back();
    } else {
      router.replace(`${pathname}${deviceModalSearch(searchParams.toString(), null)}`, { scroll: false });
    }
  }

  const device = useDeviceReading(store, devices.find((item) => item.mac.toLowerCase() === mac.toLowerCase()));
  const group = device?.groupId ? groups.find((item) => item.id === device.groupId) : null;
  const timezone = household?.timezone ?? "UTC";
  const { block, sheet, failed } = useDeviceBlock(timezone);
  const networks = unifi?.networks ?? [];
  const title = device ? deviceDetail(device, group, networks, timezone, now, words).name : copy.title;

  return (
    <>
      <SheetFrame
        title={title}
        size="form"
        onClose={() => {
          // Escape closes the device's open dropdown (`CardMenuButton`), and only the next one the modal.
          const open = `[role="dialog"] [data-testid="device-block-${device?.mac}"] [aria-expanded="true"]`; // not shown: a selector
          if (!document.querySelector(open)) close();
        }}
        footer={
          <button type="button" autoFocus onClick={close} className={PRIMARY_BUTTON}>
            {copy.detailDone}
          </button>
        }
      >
        {!device ? (
          <p className="text-[14px]">{loading ? copy.detailLoading : error ? copy.detailUnavailable : copy.detailNotFound}</p>
        ) : (
          <div className="flex flex-col gap-4">
            {privateAddressDevices([device]).length ? <PrivateAddressCard compact /> : null}
            <DeviceDetailContent
              device={device}
              group={group}
              networks={networks}
              timezone={timezone}
              now={now}
              compact
              onRename={(name) => renameDevice(store.mutate, device, name)}
              disabled={busy}
              // Its state depends on the time, which the first render does not have yet.
              block={now.getTime() ? block : undefined}
              blockFailed={failed}
            />
          </div>
        )}
      </SheetFrame>
      {sheet}
    </>
  );
}

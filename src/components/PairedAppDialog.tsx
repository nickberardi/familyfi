"use client";

import { useState } from "react";

import { CANCEL_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { useAppData } from "@/components/AppDataProvider";
import { Alert } from "@/ui/Alert";
import { deviceName } from "@/lib/device-assign";
import { deviceGroupOptions } from "@/lib/device-list";
import { notPairedAppDevice } from "@/lib/device-writes";
import { assignDevice } from "@/lib/group-writes";
import { PAIRED_APP_COPY as COPY, pairedAppMark } from "@/lib/paired-app";
import type { Device } from "@/lib/types";

/**
 * The ? on a device that runs a person's paired app and is in their group: it belongs to them. An
 * administrator moves it anyway (the assignment's `override`), or says it isn't theirs, which stops
 * FamilyFi matching the app to it and unlocks its group; Checkup then asks for the right one.
 */
export function PairedAppDialog({ device, onClose }: { device: Device; onClose: () => void }) {
  const { groups, store, busy, error } = useAppData();
  const app = device.pairedApp;
  const options = deviceGroupOptions(groups).filter((option) => option.value !== device.groupId);
  const [target, setTarget] = useState(options[0]?.value ?? "");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  if (!app?.person) return null;
  const person = app.person;

  async function run(write: () => Promise<unknown>) {
    setSaving(true);
    setFailure("");
    const saved = await write();
    setSaving(false);
    if (saved === undefined) {
      setFailure(store.getState().error || error);
      return;
    }
    onClose();
  }

  const locked = busy || saving;
  return (
    <SheetFrame
      title={COPY.title(deviceName(device), person)}
      sub={COPY.body(pairedAppMark({ clientType: app.clientType }), person)}
      size="confirm"
      onClose={onClose}
      testID="paired-app-dialog"
      footer={
        <>
          <button type="button" className={CANCEL_BUTTON} disabled={saving} onClick={onClose}>
            {COPY.cancel}
          </button>
          <button type="button" className={SECONDARY_BUTTON} disabled={locked} onClick={() => void run(() => notPairedAppDevice(store.mutate, device))} data-testid="paired-app-not-theirs">
            {COPY.notTheirsAction}
          </button>
          <button type="button" className={PRIMARY_BUTTON} disabled={locked} onClick={() => void run(() => assignDevice(store.mutate, device, target || null, true))} data-testid="paired-app-move">
            {saving ? COPY.saving : COPY.move}
          </button>
        </>
      }
    >
      <label className="flex flex-col gap-1 text-[14px] leading-[21px] text-[var(--ff-muted)]">
        {COPY.moveTo}
        <select
          className="rounded-[7px] border border-[var(--ff-input-line)] px-2.5 py-2 text-[16px] text-[var(--ff-ink)] md:text-[14px]"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          data-testid="paired-app-target"
        >
          {options.map((option) => (
            <option key={option.value || "none"} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[14px] leading-[21px] text-[var(--ff-muted)]">{COPY.notTheirs(person)}</p>
      {failure ? (
        <Alert tone="danger" role="alert" testID="paired-app-error">
          {failure}
        </Alert>
      ) : null}
    </SheetFrame>
  );
}

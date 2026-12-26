"use client";

import { useWords } from "@/i18n/WordsProvider";
import { useState } from "react";

import { FIELD, SheetFrame } from "@/components/pair/SheetFrame";
import { Field } from "@/components/ui/Controls";
import { useAppData } from "@/components/AppDataProvider";
import { Alert } from "@/ui/Alert";
import { DialogFooter } from "@/ui/DialogParts";
import { deviceName } from "@/lib/device-assign";
import { deviceGroupOptions } from "@/lib/device-list";
import { notPairedAppDevice } from "@/lib/device-writes";
import { assignDevice } from "@/lib/group-writes";
import { pairedAppCopy, pairedAppMark } from "@/lib/paired-app";
import type { Device } from "@/lib/types";

/**
 * The ? on a device that runs a person's paired app and is in their group: it belongs to them. An
 * administrator moves it anyway (the assignment's `override`), or says it isn't theirs, which stops
 * FamilyFi matching the app to it and unlocks its group; Checkup then asks for the right one.
 */
export function PairedAppDialog({ device, onClose }: { device: Device; onClose: () => void }) {
  const { groups, store, busy, error } = useAppData();
  const app = device.pairedApp;
  const words = useWords();
  const options = deviceGroupOptions(groups, words).filter((option) => option.value !== device.groupId);
  // A group first: Unassigned takes the device offline while quarantine is on.
  const [target, setTarget] = useState((options.find((option) => option.value) ?? options[0])?.value ?? "");
  const [saving, setSaving] = useState<"move" | "notTheirs" | null>(null);
  const [failure, setFailure] = useState("");
  if (!app?.person) return null;
  const person = app.person;
  const COPY = pairedAppCopy(app.clientType, words);

  async function run(action: "move" | "notTheirs", write: () => Promise<unknown>) {
    setSaving(action);
    setFailure("");
    const saved = await write();
    setSaving(null);
    if (saved === undefined) {
      setFailure(store.getState().error || error);
      return;
    }
    onClose();
  }

  const locked = busy || saving !== null;
  return (
    <SheetFrame
      title={COPY.title(deviceName(device, words), person)}
      sub={COPY.body(pairedAppMark({ clientType: app.clientType }, words), person)}
      size="confirm"
      onClose={onClose}
      testID="paired-app-dialog"
      footer={
        // Full width, so the three actions stack full-width as in shared dialogs.
        <div className="w-full">
          <DialogFooter
            cancelLabel={COPY.cancel}
            onCancel={onClose}
            cancelDisabled={saving !== null}
            actions={[
              { label: saving === "notTheirs" ? COPY.saving : COPY.notTheirsAction, kind: "secondary", disabled: locked, onPress: () => void run("notTheirs", () => notPairedAppDevice(store.mutate, device)), testID: "paired-app-not-theirs" },
              { label: saving === "move" ? COPY.saving : COPY.move, disabled: locked, onPress: () => void run("move", () => assignDevice(store.mutate, device, target || null, true)), testID: "paired-app-move" },
            ]}
          />
        </div>
      }
    >
      <Field label={COPY.moveTo}>
        <select className={FIELD} value={target} onChange={(event) => setTarget(event.target.value)} data-testid="paired-app-target">
          {options.map((option) => (
            <option key={option.value || "none"} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      {target ? null : <p className="text-[14px] leading-[20px] text-[var(--ff-muted)]">{COPY.unassigned}</p>}
      <p className="text-[14px] leading-[20px] text-[var(--ff-muted)]">{COPY.notTheirs(person)}</p>
      {failure ? (
        <Alert tone="danger" role="alert" testID="paired-app-error">
          {failure}
        </Alert>
      ) : null}
    </SheetFrame>
  );
}

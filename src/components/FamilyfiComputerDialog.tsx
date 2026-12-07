"use client";

import { useState } from "react";

import { CANCEL_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON, SheetFrame } from "@/components/pair/SheetFrame";
import { useAppData } from "@/components/AppDataProvider";
import { Alert } from "@/ui/Alert";
import { deviceName } from "@/lib/device-assign";
import { connectionLabel } from "@/lib/device-presence";
import { DEVICES_COPY, FAMILYFI_COMPUTER_COPY as COPY, familyfiCandidates, matchesDeviceSearch } from "@/lib/device-list";
import { chooseFamilyfiComputer, dismissFamilyfiNotice } from "@/lib/device-writes";
import type { Device } from "@/lib/types";

/** The choice for "It isn't on this list". */
const NONE = "";
/** More computers than this, and the chooser offers a search above its list. */
const SEARCH_FROM = 8;

/**
 * The ? on the computer FamilyFi runs on, and the notice's "Check it's the right one": is this the
 * one, and if not, which is. Yes leaves it as it is. Choosing another puts this one back with every
 * other unassigned device; "It isn't on this list" stops FamilyFi looking.
 */
export function FamilyfiComputerDialog({ device, now, onClose }: { device: Device | null; now: Date; onClose: () => void }) {
  const { devices, household, store, busy, error } = useAppData();
  const [step, setStep] = useState<"ask" | "choose">(device ? "ask" : "choose");
  const candidates = familyfiCandidates(devices, now);
  const [picked, setPicked] = useState<string>(device?.mac ?? candidates[0]?.mac ?? NONE);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState("");
  // Why the last save failed, kept in the dialog rather than only in the toast behind it.
  const [failure, setFailure] = useState("");
  const source = household?.familyfiComputer?.source ?? "address";

  function close() {
    // Read, whichever way the question was answered.
    if (household?.familyfiComputer?.notice) void dismissFamilyfiNotice(store.mutate);
    onClose();
  }

  if (step === "ask" && device) {
    const facts: [string, string, boolean?][] = [
      [COPY.facts.device, deviceName(device)],
      [COPY.facts.address, device.ip ?? "—", Boolean(device.ip)],
      [COPY.facts.hardware, device.mac.toUpperCase(), true],
      [COPY.facts.connected, connectionLabel(device.connectionType) ?? "—"],
    ];
    return (
      <SheetFrame
        title={COPY.ask}
        sub={COPY.askBody[source]}
        size="confirm"
        onClose={close}
        testID="familyfi-computer-ask"
        footer={
          <>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setStep("choose")}>
              {COPY.no}
            </button>
            <button type="button" autoFocus className={PRIMARY_BUTTON} onClick={close}>
              {COPY.yes}
            </button>
          </>
        }
      >
        <dl className="overflow-hidden rounded-[10px] border border-[var(--ff-hairline-card)]">
          {facts.map(([label, value, mono], index) => (
            <div key={label} className={`flex gap-3 px-3.5 py-2 text-[14px] leading-[20px] ${index ? "border-t border-[var(--ff-hairline)]" : ""}`}>
              <dt className="w-[110px] flex-none text-[var(--ff-muted)]">{label}</dt>
              <dd className={`min-w-0 flex-1 text-[var(--ff-ink)] ${mono ? "truncate font-mono" : "break-words"}`}>{value}</dd>
            </div>
          ))}
        </dl>
      </SheetFrame>
    );
  }

  const choice = candidates.find((item) => item.mac === picked) ?? null;
  // The chosen one stays listed whatever the search, so the choice never disappears from view.
  const shown = candidates.filter((item) => item.mac === picked || matchesDeviceSearch(item, query));
  const nothingFound = query.trim() !== "" && !candidates.some((item) => item.mac !== picked && matchesDeviceSearch(item, query));
  const changing = picked !== (device?.mac ?? NONE);
  const consequence = [device ? COPY.goesBack(deviceName(device)) : null, choice ? null : COPY.notListedLine].filter(Boolean).join(" ");
  async function save() {
    setSaving(true);
    setFailure("");
    const saved = await chooseFamilyfiComputer(store.mutate, choice?.mac ?? null);
    setSaving(false);
    if (saved === undefined) {
      setFailure(store.getState().error || error);
      return;
    }
    close();
  }
  const locked = busy || saving;
  return (
    <SheetFrame
      title={COPY.chooseTitle}
      sub={COPY.chooseBody}
      size="form"
      onClose={close}
      testID="familyfi-computer-choose"
      footer={
        <>
          <button type="button" className={CANCEL_BUTTON} disabled={saving} onClick={close}>
            {COPY.cancel}
          </button>
          <button type="button" className={PRIMARY_BUTTON} disabled={locked || !changing} onClick={() => void save()}>
            {saving ? COPY.saving : choice ? COPY.pick(deviceName(choice)) : COPY.pickNone}
          </button>
        </>
      }
    >
      {candidates.length > SEARCH_FROM ? (
        <input
          type="search"
          aria-label={DEVICES_COPY.search}
          className="w-full rounded-[7px] border border-[var(--ff-input-line)] px-2.5 py-2 text-[16px] md:text-[14px]"
          placeholder={DEVICES_COPY.search}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          data-testid="familyfi-computer-search"
        />
      ) : null}
      {nothingFound ? <p className="text-[14px] leading-[20px] text-[var(--ff-muted)]">{COPY.noMatch}</p> : null}
      {/* A long list scrolls here, so the question above and the buttons below stay in view. */}
      <fieldset className="max-h-[min(360px,45dvh)] overflow-y-auto rounded-[10px] border border-[var(--ff-hairline-card)]">
        <legend className="sr-only">{COPY.chooseTitle}</legend>
        {[...shown, null].map((item, index) => {
          const value = item?.mac ?? NONE;
          return (
            <label key={value || "none"} className={`flex cursor-pointer items-center gap-2.5 px-3.5 py-2 text-[14px] leading-[20px] ${index ? "border-t border-[var(--ff-hairline)]" : ""}`}>
              <input type="radio" name="familyfi-computer" value={value} checked={picked === value} onChange={() => setPicked(value)} className="accent-[var(--ff-accent)]" />
              <span className="min-w-0 flex-1 truncate text-[var(--ff-ink)]">{item ? deviceName(item) : COPY.notListed}</span>
              {item ? <span className={`flex-none text-[var(--ff-muted)] ${item.runsFamilyFi ? "" : "font-mono"}`}>{item.runsFamilyFi ? COPY.chosenNow : (item.ip ?? "")}</span> : null}
            </label>
          );
        })}
      </fieldset>
      {changing && consequence ? <p className="text-[14px] leading-[20px] text-[var(--ff-muted)]">{consequence}</p> : null}
      {failure ? (
        <Alert tone="danger" role="alert" testID="familyfi-computer-error">
          {failure}
        </Alert>
      ) : null}
    </SheetFrame>
  );
}

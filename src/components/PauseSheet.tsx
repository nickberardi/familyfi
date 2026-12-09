"use client";

import { groupSheet, type GroupPauseSheetTarget, type GroupSheetTarget } from "@/lib/group-pause-sheet";
import { askSheetBody, askSheetChoices, askSheetCustom, askSheetTitle, waitingAsk } from "@/lib/group-ask";
import { answerAsk, applyGroupSheet, applyRulePause, liftGroupItem } from "@/lib/group-writes";
import { request as apiRequest } from "@/lib/api";
import { askedItem, itemName, itemOverlapPrompt, itemUnblockCustom, itemUnblockSheet } from "@/lib/item-lifts";
import { useItemCatalog } from "@/ui/use-item-names";
import { DialogHeader } from "@/ui/DialogParts";
import { useFilterCatalog } from "./GroupGrid";
import {
  CUSTOM_PAUSE_MAX_MINUTES,
  RECENT_CUSTOM_PAUSE_KEY,
  customPauseLabel,
  parseCustomPause,
  rulePauseSheetBody,
  rulePauseSheetCustom,
  rulePauseSheetOptions,
  rulePauseSheetTitle,
  withCustomChoices,
  type CustomPause,
  type PauseSheetPicker,
  type PauseSheetRequest,
} from "@/lib/pause-sheet";
import { ruleInternetWindows, type Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";
import { useEffect, useRef, useState } from "react";
import { useAppData } from "./AppDataProvider";
import { PRIMARY_BUTTON } from "@/components/ui/buttons";
import { ChoiceRow, ChoiceSheetFooter } from "@/components/ui/ChoiceRows";
import { Modal } from "@/components/ui/Modal";

/**
 * A group card's sheet: its block, its unblock, a rule area's pause for it alone (`groupSheet`), or
 * the answer to a child's ask, whose Unblock opens the card's own sheet in its place (`onOpen`).
 */
export function PauseSheet({
  group,
  target,
  timezone,
  onOpen,
  onClose,
}: {
  group: Group;
  target: GroupSheetTarget;
  timezone: string;
  onOpen: (target: GroupSheetTarget) => void;
  onClose: () => void;
}) {
  if (target.kind === "ask") return <AskSheet group={group} timezone={timezone} onOpen={onOpen} onClose={onClose} />;
  if (target.kind === "item") return <ItemUnblockSheet group={group} ruleId={target.ruleId} item={target.item} timezone={timezone} onClose={onClose} />;
  return <GroupPauseSheet group={group} target={target} timezone={timezone} onClose={onClose} />;
}

function GroupPauseSheet({
  group,
  target,
  timezone,
  onClose,
}: {
  group: Group;
  target: GroupPauseSheetTarget;
  timezone: string;
  onClose: () => void;
}) {
  const { store, rules, devices } = useAppData();
  const [recent, remember] = useRecentCustomPause();
  const sheet = groupSheet(group, rules, devices, target, timezone, new Date(), recent);

  async function run(request: PauseSheetRequest) {
    await applyGroupSheet(store.mutate, group, target, request, timezone);
  }

  return (
    <PauseSheetView
      title={sheet.title}
      body={sheet.body}
      confirm={sheet.confirm}
      choices={sheet.choices}
      recent={recent}
      // Resolved when it is tapped, so a sheet left open never sends an end already passed.
      custom={(choice) => sheet.custom(choice, new Date())}
      onPick={(option) => run(option.request)}
      onCustom={remember}
      onClose={onClose}
    />
  );
}

type Overlap = { title: string; text: string; both: string; one: string };
type OverlapStep = { prompt: Overlap; send: (overlaps: "lift" | "keep") => Promise<unknown> };

/**
 * Before a lift of an item that shares websites with others the rule blocks: the parent chooses to
 * lift both or just this one (`itemOverlapPrompt`), as the server asks with `item_overlaps`.
 */
function OverlapSheet({ step, onClose }: { step: OverlapStep; onClose: () => void }) {
  return (
    <Modal labelledBy="overlap-sheet-title" size="confirm" onClose={onClose}>
      <DialogHeader title={step.prompt.title} body={step.prompt.text} titleId="overlap-sheet-title" />
      <ChoiceRow label={step.prompt.both} note="" onPress={() => void step.send("lift").then(onClose)} />
      <ChoiceRow label={step.prompt.one} note="" onPress={() => void step.send("keep").then(onClose)} />
      <ChoiceSheetFooter onCancel={onClose} />
    </Modal>
  );
}

/**
 * The unblock sheet for one item of a filter rule, for this group alone (`itemUnblockSheet`): how
 * long, then, when it shares websites with others the rule blocks, whether to lift them too.
 */
function ItemUnblockSheet({ group, ruleId, item, timezone, onClose }: { group: Group; ruleId: string; item: string; timezone: string; onClose: () => void }) {
  const { store, rules } = useAppData();
  const { catalog, names } = useItemCatalog(apiRequest, useFilterCatalog({ upstream: false }).catalogNames);
  const [overlap, setOverlap] = useState<OverlapStep | null>(null);
  const rule = rules.find((candidate) => candidate.id === ruleId);
  if (!rule) return null;
  if (overlap) return <OverlapSheet step={overlap} onClose={onClose} />;
  const name = itemName(item, names);
  const sheet = itemUnblockSheet(group, rule, name, timezone, new Date());
  const prompt = itemOverlapPrompt(rule, item, catalog ?? null);
  const lift = (until: string | null, overlaps?: "lift" | "keep") => liftGroupItem(store.mutate, group, rule, item, name, until, timezone, overlaps);
  return (
    <PauseSheetView
      title={sheet.title}
      body={sheet.body}
      confirm="Unblock"
      choices={sheet.choices.map((choice) => ("picker" in choice ? choice : { label: choice.label, note: choice.note, request: choice.until }))}
      recent={null}
      custom={(choice) => {
        const option = itemUnblockCustom(choice, timezone, new Date());
        return option && { label: option.label, note: option.note, request: option.until };
      }}
      onPick={async (option) => {
        // A lift that shares websites asks first; the sheet then stays open as that question.
        if (!prompt) return void (await lift(option.request));
        setOverlap({ prompt, send: (overlaps) => lift(option.request, overlaps) });
        return "stay";
      }}
      onCustom={() => undefined}
      onClose={onClose}
    />
  );
}

/**
 * The answer to a child's waiting ask: yes as asked, yes for a time of the parent's own, or Not now
 * (`askSheetChoices`). An ask answered or closed while the sheet is open closes it.
 */
function AskSheet({ group, timezone, onOpen, onClose }: { group: Group; timezone: string; onOpen: (target: GroupSheetTarget) => void; onClose: () => void }) {
  const { store, rules, household } = useAppData();
  const { catalog, names } = useItemCatalog(apiRequest, useFilterCatalog({ upstream: false }).catalogNames);
  const [overlap, setOverlap] = useState<OverlapStep | null>(null);
  const now = new Date();
  const ask = waitingAsk(group, now);
  const closed = ask === null && overlap === null;
  // Unblock opens the card's own sheet once this one has closed.
  const next = useRef<GroupSheetTarget | null>(null);
  useEffect(() => {
    if (closed) onClose();
  }, [closed, onClose]);
  if (overlap) return <OverlapSheet step={overlap} onClose={onClose} />;
  if (!ask) return null;
  const rule = ask.about === "rule" ? rules.find((candidate) => candidate.id === ask.ruleId) : undefined;
  const ruleName = rule?.name;
  // An ask for one item that shares websites with others the rule blocks: the yes asks whether to lift them too.
  const asked = askedItem(ask.id, rules, names);
  const prompt = rule && asked ? itemOverlapPrompt(rule, asked.item, catalog ?? null) : null;
  return (
    <PauseSheetView
      title={askSheetTitle(group, ask, rules, names)}
      body={askSheetBody(ask, rules, timezone, now, household?.askAheadMinutes)}
      confirm="Allow"
      choices={askSheetChoices(ask, rules, timezone, now, household?.askWaitMinutes, group, household?.askAheadMinutes)}
      recent={null}
      // Resolved when it is tapped, so a sheet left open never sends an end already passed.
      custom={(choice) => askSheetCustom(choice, ask, rules, timezone, new Date(), household?.askAheadMinutes)}
      onPick={async (option) => {
        const answer = (overlaps?: "lift" | "keep") =>
          answerAsk(
            store.mutate,
            group,
            ask,
            option,
            ruleName,
            new Date(),
            (target) => {
              next.current = target;
            },
            timezone,
            asked ? { name: asked.name, ...(overlaps ? { overlaps } : {}) } : undefined,
          );
        if (prompt && option.request.kind !== "decline") {
          setOverlap({ prompt, send: answer });
          return "stay";
        }
        await answer();
      }}
      onCustom={() => undefined}
      onClose={() => (next.current ? onOpen(next.current) : onClose())}
    />
  );
}

/** The pause sheet for a rule: lifts it for every group it covers. */
export function RulePauseSheet({
  rule,
  mode,
  timezone,
  onClose,
}: {
  rule: Rule;
  mode: "pause" | "extend";
  timezone: string;
  onClose: () => void;
}) {
  const { store } = useAppData();
  const [recent, remember] = useRecentCustomPause();
  const now = new Date();
  const options = rulePauseSheetOptions(rule, ruleInternetWindows(rule), mode, timezone, now);
  // Resolved when it is tapped, so a sheet left open never sends an end already passed.
  const custom = (choice: CustomPause) => rulePauseSheetCustom(rule, choice, mode, timezone, new Date());

  async function run(request: PauseSheetRequest) {
    await applyRulePause(store.mutate, rule, request, timezone);
  }

  return (
    <PauseSheetView
      title={rulePauseSheetTitle(rule, mode)}
      body={rulePauseSheetBody(rule, mode)}
      confirm={mode === "extend" ? "Add time" : "Pause"}
      choices={withCustomChoices(options, recent && custom(recent))}
      recent={recent}
      custom={custom}
      onPick={(option) => run(option.request)}
      onCustom={remember}
      onClose={onClose}
    />
  );
}

/**
 * The last custom choice made in this browser, offered first next time. Storage can be missing or
 * refused (a private window), so the sheet works without it.
 */
function useRecentCustomPause(): [CustomPause | null, (choice: CustomPause) => void] {
  const [recent, setRecent] = useState<CustomPause | null>(() => {
    try {
      return parseCustomPause(window.localStorage.getItem(RECENT_CUSTOM_PAUSE_KEY));
    } catch {
      return null;
    }
  });
  function remember(choice: CustomPause) {
    setRecent(choice);
    try {
      window.localStorage.setItem(RECENT_CUSTOM_PAUSE_KEY, JSON.stringify(choice));
    } catch {
      // Not kept; the sheet still offered and applied it.
    }
  }
  return [recent, remember];
}

/** A choice on a sheet: what it says, and what it does when tapped. */
type SheetOption<R> = { label: string; note: string; request: R };

function isPicker<R>(choice: SheetOption<R> | PauseSheetPicker): choice is PauseSheetPicker {
  return "picker" in choice;
}

function PauseSheetView<R>({
  title,
  body,
  confirm,
  choices,
  recent,
  custom,
  onPick,
  onCustom,
  onClose,
}: {
  title: string;
  body: string;
  /** The picker's button: Block, Unblock, Pause, Add time or Allow. */
  confirm: string;
  choices: (SheetOption<R> | PauseSheetPicker)[];
  recent: CustomPause | null;
  custom: (choice: CustomPause) => SheetOption<R> | null;
  /** Resolves "stay" when the pick asks something more in this sheet's place, which then closes itself. */
  onPick: (option: SheetOption<R>) => Promise<void | "stay">;
  onCustom: (choice: CustomPause) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<PauseSheetPicker["picker"] | null>(null);
  // The last custom choice is worked out again at the tap, like the picker's.
  const resolve = (option: SheetOption<R>) =>
    (recent && option.label === customPauseLabel(recent) && custom(recent)) || option;
  return (
    <Modal labelledBy="pause-sheet-title" size="confirm" onClose={onClose}>
      <div className="px-[18px] pt-[18px] pb-3">
        <h2 id="pause-sheet-title" className="text-[17px] leading-[24px] font-semibold tracking-tight">
          {title}
        </h2>
        <p className="mt-1.5 text-[14px] leading-5 text-[var(--ff-ink-2)]">{body}</p>
      </div>
      {choices.map((choice) => (
        <div key={choice.label}>
          <ChoiceRow
            label={choice.label}
            note={choice.note}
            expanded={isPicker(choice) ? open === choice.picker : undefined}
            onPress={() => {
              if (isPicker(choice)) setOpen(open === choice.picker ? null : choice.picker);
              else void onPick(resolve(choice)).then((next) => (next === "stay" ? undefined : onClose()));
            }}
          />
          {isPicker(choice) && open === choice.picker ? (
            <CustomPausePicker
              picker={choice.picker}
              recent={recent}
              confirm={confirm}
              custom={custom}
              onDone={(picked, option) => {
                void onPick(option).then((next) => {
                  onCustom(picked);
                  if (next !== "stay") onClose();
                });
              }}
            />
          ) : null}
        </div>
      ))}
      <ChoiceSheetFooter onCancel={onClose} />
    </Modal>
  );
}

/** For…: hours and minutes. Until…: a time of day, the next time the clock reads it. */
function CustomPausePicker<R>({
  picker,
  recent,
  confirm,
  custom,
  onDone,
}: {
  picker: PauseSheetPicker["picker"];
  recent: CustomPause | null;
  confirm: string;
  custom: (choice: CustomPause) => SheetOption<R> | null;
  onDone: (choice: CustomPause, option: SheetOption<R>) => void;
}) {
  // Starts from the last custom choice of the same kind.
  const last = recent?.kind === "for" ? recent.minutes : 120;
  const [hours, setHours] = useState(String(Math.floor(last / 60)));
  const [minutes, setMinutes] = useState(String(last % 60));
  const [clock, setClock] = useState(recent?.kind === "until" ? recent.clock : "21:00");
  const total = Math.trunc(Number(hours) || 0) * 60 + Math.trunc(Number(minutes) || 0);
  const choice: CustomPause | null =
    picker === "for"
      ? total >= 1 && total <= CUSTOM_PAUSE_MAX_MINUTES
        ? { kind: "for", minutes: total }
        : null
      : clock
        ? { kind: "until", clock }
        : null;
  const option = choice ? custom(choice) : null;
  const field = "ff-input px-2 py-1";
  return (
    <form
      className="flex flex-wrap items-center gap-2.5 bg-[var(--ff-field-soft)] px-[18px] py-3"
      onSubmit={(event) => {
        event.preventDefault();
        const fresh = choice && custom(choice);
        if (choice && fresh) onDone(choice, fresh);
      }}
    >
      {picker === "for" ? (
        <>
          <label className="flex items-center gap-1.5 text-[14px] text-[var(--ff-muted)]">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={24}
              value={hours}
              onChange={(event) => setHours(event.target.value)}
              className={`${field} w-[64px]`}
              autoFocus
            />
            hr
          </label>
          <label className="flex items-center gap-1.5 text-[14px] text-[var(--ff-muted)]">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={59}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              className={`${field} w-[64px]`}
            />
            min
          </label>
        </>
      ) : (
        <label className="flex items-center gap-1.5 text-[14px] text-[var(--ff-muted)]">
          Until
          <input
            type="time"
            required
            value={clock}
            onChange={(event) => setClock(event.target.value)}
            className={`${field} w-auto`}
            autoFocus
          />
        </label>
      )}
      <span className="flex-1 text-right text-[14px] whitespace-nowrap text-[var(--ff-muted)]">{option ? option.note : picker === "for" ? "up to 24 hours" : ""}</span>
      <button
        type="submit"
        disabled={!option}
        className={PRIMARY_BUTTON}
      >
        {confirm}
      </button>
    </form>
  );
}

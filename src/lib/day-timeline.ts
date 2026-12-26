import { ENGLISH, type Words } from "@/i18n/words";
import { formatHhmm } from "./display";

/**
 * Today on a 24-hour bar: the time a group has no internet, and why. Every client draws the bar
 * from these: its bands, their order, their colours (as `--ff-*` token names), the hour labels,
 * and the legend. Internet windows are the accent, a pause the paused ink, and an allowance an
 * outlined gap over the window it lifts. Category, app and website windows use the rule
 * verdict's lighter treatment, with the internet windows faded behind them, so a category
 * schedule never reads as losing all internet. A group's schedule gives each such rule its own
 * colour instead (`tone`), and draws a rule lifted for now faintly (`dim`).
 */
export type TimelineBand = {
  kind: "window" | "pause" | "allowance" | "category" | "faded";
  from: number;
  to: number;
  label: string;
  source: string;
  /** A category band's own colour, `--ff-schedule-<tone + 1>-*`, in place of the rule verdict's. */
  tone?: number;
  /** Drawn faintly: the rule is paused or lifted now. */
  dim?: boolean;
  /** Its times in words, when its from and to don't tell them: a pause with no end, or one set before today. */
  times?: string;
};

/** How a band is filled: a token name for its fill, its opacity, and an optional inset outline. */
export type TimelineBandLook = { fill: string; opacity?: number; line?: string };

export const TIMELINE_BAND_LOOK: Record<TimelineBand["kind"], TimelineBandLook> = {
  window: { fill: "accent", opacity: 0.85 },
  pause: { fill: "paused" },
  allowance: { fill: "card", line: "accent-line" },
  category: { fill: "verdict-rule-fill", line: "verdict-rule-line" },
  faded: { fill: "accent", opacity: 0.22 },
};

/** How one band is drawn: its kind's look, its rule's colour when it has a `tone`, faint when `dim`. */
export function timelineBandLook(band: Pick<TimelineBand, "kind" | "tone" | "dim">): TimelineBandLook {
  const look =
    band.tone === undefined || band.kind !== "category"
      ? TIMELINE_BAND_LOOK[band.kind]
      : { fill: `schedule-${band.tone + 1}-fill`, line: `schedule-${band.tone + 1}-line` };
  return band.dim ? { ...look, opacity: (look.opacity ?? 1) * DIM_OPACITY } : look;
}

/** How much of its colour a lifted rule's band keeps. */
const DIM_OPACITY = 0.35;

/** The hour labels under the bar, left to right: "12 AM", "6 AM", "Noon", "6 PM", "12 AM", or "00:00" to "00:00" on a 24-hour clock. */
export function timelineHourLabels(words: Words = ENGLISH): readonly string[] {
  return [0, 6, 12, 18, 24].map((hour) => (hour === 12 && words.hour12 ? words.t("time.noon") : clock(hour * 60, words)));
}

/** The labels to try, fullest first, by position in `timelineHourLabels`: all five, the ends and noon, the ends. */
const HOUR_CHOICES = [[0, 1, 2, 3, 4], [0, 2, 4], [0, 4]] as const;

/**
 * The hour labels that fit under a bar `width` wide, given each label's own width at the current
 * text size and the least space between two labels. At large text sizes five labels are wider than
 * a phone's bar and run together, so the inner ones go: first 6 AM and 6 PM, then noon. Until the
 * bar and every label are measured, all five, as before.
 */
export function timelineHours(width: number, labelWidths: readonly number[], gap = 8, words: Words = ENGLISH): readonly string[] {
  const hours = timelineHourLabels(words);
  if (!(width > 0) || labelWidths.length !== hours.length || labelWidths.some((labelWidth) => !(labelWidth > 0))) return hours;
  const fits = (choice: readonly number[]) => choice.reduce((sum, index) => sum + labelWidths[index]!, 0) + gap * (choice.length - 1) <= width;
  const choice = HOUR_CHOICES.find(fits) ?? HOUR_CHOICES[HOUR_CHOICES.length - 1]!;
  return choice.map((index) => hours[index]!);
}

/** A band's share of the day, as a CSS/React Native percentage. */
export function timelinePercent(minutes: number): `${string}%` {
  return `${((minutes / 1440) * 100).toFixed(3)}%`;
}

function clock(minutes: number, words: Words): string {
  const whole = minutes % 1440;
  return formatHhmm(`${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`, words);
}

/** "9:30 PM–6:45 AM" for a band. */
export function bandTimes(band: Pick<TimelineBand, "from" | "to" | "times">, words: Words = ENGLISH): string {
  return band.times ?? `${clock(band.from, words)}–${clock(band.to, words)}`;
}

/** Drawing order: allowances and pauses last, over the windows they change. */
export function timelineRank(band: Pick<TimelineBand, "kind">): number {
  return { faded: 0, category: 1, window: 2, allowance: 3, pause: 4 }[band.kind];
}

/** One legend entry per window, joining its evening and morning pieces. */
export function timelineLegend(bands: TimelineBand[], words: Words = ENGLISH): { kind: TimelineBand["kind"]; tone?: number; label: string; source: string; times: string }[] {
  const items: { kind: TimelineBand["kind"]; tone?: number; label: string; source: string; times: string }[] = [];
  for (const band of bands) {
    if (band.kind === "faded") continue;
    // One entry per window: two rules may name a window alike, so the source tells them apart.
    if (items.some((item) => item.kind === band.kind && item.label === band.label && item.source === band.source)) continue;
    const same = bands.filter((other) => other.kind === band.kind && other.label === band.label && other.source === band.source);
    // Last night's tail and tonight's start of one window read as one span.
    const tail = same.find((other) => other.from === 0 && other.to < 1440);
    const evening = same.find((other) => other.to === 1440 && other.from > 0);
    const times = tail && evening ? `${clock(evening.from, words)}–${clock(tail.to, words)}` : same.map((band) => bandTimes(band, words)).join(", ");
    items.push({ kind: band.kind, tone: band.tone, label: band.label, source: band.source, times });
  }
  return items;
}

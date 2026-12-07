import { internetState, type InternetWindow } from "./rule-windows";
import { internetRulesForGroup, type Rule } from "./rules";
import type { Group } from "./types";

/**
 * What a group's internet rules are when none gives it a window today: none at all, all switched
 * off, or one on but paused or lifted for now.
 */
export type InternetRuleState = "none" | "off" | "lifted";

/** What the group's internet rules are, for its Internet mark when none gives a window today. */
export function internetRuleState(rules: Rule[], groupId: string): InternetRuleState {
  const internet = internetRulesForGroup(rules, groupId);
  if (internet.length === 0) return "none";
  return internet.every((rule) => !rule.enabled) ? "off" : "lifted";
}

/**
 * All internet as one mark in a closed card's row: Blocked while the group is paused (the paused
 * fill) or an internet window is on now (the accent fill), On while the internet is on, Off when
 * the group's internet rule is switched off, and No rule only when it has none. Colours are
 * `--ff-*` token names; `border: "dashed"` marks the no-rule outline.
 */
export type InternetMarkLook = {
  word: string;
  fill: string | null;
  ink: string;
  wordInk: string;
  border: "none" | "dashed";
};

export function internetMarkLook(
  group: Pick<Group, "suspension" | "allowance">,
  windows: InternetWindow[],
  timezone: string,
  now: Date,
  rule: InternetRuleState = "none",
): InternetMarkLook {
  const state = internetState(group, windows, now, timezone).state;
  if (state === "paused") return { word: "Blocked", fill: "paused", ink: "ink-on-fill", wordInk: "paused", border: "none" };
  if (state === "blocked") return { word: "Blocked", fill: "accent", ink: "ink-on-fill", wordInk: "accent", border: "none" };
  if (state === "no_rule" && rule === "off") return { word: "Off", fill: "field-soft", ink: "ink-3", wordInk: "ink-2", border: "none" };
  if (state === "no_rule" && rule === "none") return { word: "No rule", fill: null, ink: "ink-3", wordInk: "ink-2", border: "dashed" };
  return { word: "On", fill: "field", ink: "ink-2", wordInk: "ink-2", border: "none" };
}

/** The group's monogram as its card shows it: its own, else the first two letters of its name. */
export function groupMonogram(group: Pick<Group, "monogram" | "name">): string {
  return (group.monogram ?? group.name.slice(0, 2)).slice(0, 4);
}

/** A person's monogram on a stacked card: their own, else their initial. */
export function personMonogram(group: Pick<Group, "monogram" | "name">): string {
  return (group.monogram ?? group.name.trim().slice(0, 1).toUpperCase()).slice(0, 4);
}

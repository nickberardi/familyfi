import { dateLocale } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import type { GatewayDeviceHealth, GatewayHealth } from "./types";

/** Diagnostics: how hard the gateway and FamilyFi are working, apart from the household's settings. */
export function diagnosticsCopy({ t }: Words) {
  return {
    title: t("settings.diagnosticsTitle"),
    sub: t("settings.diagnosticsSub"),
    noGateway: t("settings.diagnosticsNoGateway"),
    gateway: t("settings.diagnosticsGateway"),
    yourGateway: t("settings.diagnosticsYourGateway"),
    check: t("settings.diagnosticsCheck"),
    checking: t("settings.diagnosticsChecking"),
    failed: t("settings.diagnosticsFailed"),
    notReported: t("settings.diagnosticsNotReported"),
    noDevices: t("settings.diagnosticsNoDevices"),
    noGatewayDevice: t("settings.diagnosticsNoGatewayDevice"),
    cpu: t("settings.diagnosticsCpu"),
    memory: t("settings.diagnosticsMemory"),
    others: t("settings.diagnosticsOthers"),
    requests: t("settings.diagnosticsRequests"),
  } as const;
}

/** A reading the console did not give is unknown, never zero. */
function reading(value: number | null, format: (value: number) => string): string {
  return value === null ? "—" : format(value);
}

/** A number with a set count of decimals, as the language writes it: "12.4". */
function decimals(value: number, places: number, words: Words): string {
  return Number(value.toFixed(places)).toLocaleString(dateLocale(words), { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: false });
}

export function formatUptime(seconds: number | null, { t }: Words): string {
  return reading(seconds, (value) => {
    const days = Math.floor(value / 86_400);
    const hours = Math.floor((value % 86_400) / 3600);
    const minutes = Math.floor((value % 3600) / 60);
    if (days > 0) return t("settings.diagnosticsUptimeDays", { days, hours });
    if (hours > 0) return t("settings.diagnosticsUptimeHours", { hours, minutes });
    return t("settings.diagnosticsUptimeMinutes", { minutes });
  });
}

export function formatPercent(value: number | null, { t }: Words): string {
  return reading(value, (v) => t("settings.diagnosticsPercent", { percent: Math.round(v) }));
}

/** The 1, 5 and 15 minute load averages, or a dash when the console gave none of them. */
export function formatLoad(device: GatewayDeviceHealth, words: Words): string {
  const load = [device.loadAverage1Min, device.loadAverage5Min, device.loadAverage15Min];
  return load.every((value) => value === null) ? "—" : load.map((value) => reading(value, (v) => decimals(v, 2, words))).join(" / ");
}

/** How a CPU or memory reading's bar is coloured: calm, getting busy, or close to full. */
export function loadTone(percent: number | null): "accent" | "paused" | "danger" {
  if (percent !== null && percent >= 90) return "danger";
  if (percent !== null && percent >= 75) return "paused";
  return "accent";
}

/** The gateway leads, as its own panel; every other device is listed under it. */
export function splitDevices(devices: GatewayDeviceHealth[]): { gateway: GatewayDeviceHealth | null; others: GatewayDeviceHealth[] } {
  const gateway = devices.find((device) => device.gateway) ?? null;
  return { gateway, others: devices.filter((device) => device !== gateway) };
}

/** When the readings were taken, in a few words. */
export function checkedAgo(checkedAt: string, now = new Date(), { t }: Words): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(checkedAt).getTime()) / 60_000));
  if (minutes < 1) return t("settings.diagnosticsCheckedNow");
  if (minutes < 60) return t("settings.diagnosticsCheckedMinutes", { count: minutes });
  return t("settings.diagnosticsCheckedHours", { count: Math.floor(minutes / 60) });
}

/** FamilyFi's own requests to the console over the window, as three figures: how many, how often, and how many failed. */
export const REQUEST_FIGURES = ["total", "perMinute", "failed"] as const;

export function requestFigure(figure: (typeof REQUEST_FIGURES)[number], requests: GatewayHealth["requests"], words: Words): { value: string; label: string } {
  const { t } = words;
  if (figure === "total") return { value: String(requests.total), label: t("settings.diagnosticsTotal", { count: requests.total }) };
  if (figure === "perMinute") return { value: decimals(requests.total / (requests.windowSec / 60), 1, words), label: t("settings.diagnosticsPerMinute") };
  return { value: String(requests.errors), label: t("settings.diagnosticsFailedCount") };
}

export function requestFigures(requests: GatewayHealth["requests"], words: Words): { value: string; label: string }[] {
  return REQUEST_FIGURES.map((figure) => requestFigure(figure, requests, words));
}

export function requestWindow(requests: GatewayHealth["requests"], { t }: Words): string {
  return t("settings.diagnosticsWindow", { minutes: requests.windowSec / 60 });
}

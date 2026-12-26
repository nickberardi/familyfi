import type { Words } from "@/i18n/words";
import { formatHhmm, relativeDayLabel } from "./display";
import { compareSemver, parseSemver } from "./semver";
import type { UpdateCheck, UpdateRun, UpdateSettings } from "./types";
import { checkedAgo, probeScheduleWhen } from "./upstream";

/** A release as it is named everywhere: "v1.2.3", whether or not the tag had its "v". */
export function versionLabel(version: string): string {
  return `v${version.replace(/^v/i, "")}`;
}

/** The update's words, on Settings' Maintenance tab. */
export function updateCopy({ t }: Words) {
  return {
    title: t("settings.updateTitle"),
    running: t("settings.updateRunning"),
    newest: t("settings.updateNewest"),
    latest: t("settings.updateLatest"),
    unknown: t("settings.updateUnknown"),
    upToDate: t("settings.updateUpToDate"),
    available: t("settings.updateAvailable"),
    checkingNow: t("settings.updateCheckingNow"),
    checkNow: t("settings.updateCheckNow"),
    checkFailed: t("settings.updateCheckFailed"),
    install: t("settings.updateInstall"),
    releaseNotes: t("settings.updateNotes"),
    viewOnGitHub: t("settings.updateOnGitHub"),
    showAllChanges: t("settings.updateShowAll"),
    showFewerChanges: t("settings.updateShowFewer"),
    noNotes: t("settings.updateNoNotes"),
    installNote: t("settings.updateInstallNote"),
    // Where pre-update-backup.sh puts its dump: /var/lib/familyfi/data/backups on the app volume (docker/docker-compose.yml).
    backupWhere: t("settings.updateBackupWhere", { volume: "familyfi-app_data", setting: "APP_DATA_VOLUME_NAME" }),
    installConfirm: t("settings.updateInstallConfirm"),
    installFailed: t("settings.updateInstallFailed"),
    /** Over the card while an install runs. */
    installing: (version: string) => t("settings.updateInstalling", { version: versionLabel(version) }),
    installOverlay: t("settings.updateOverlay"),
    schedule: t("settings.updateSchedule"),
    scheduleSub: t("settings.updateScheduleSub"),
    scheduleTime: t("settings.updateScheduleTime"),
    scheduleFailed: t("settings.updateScheduleFailed"),
  } as const;
}

/** The newer release on offer, or null when there is none (or the check has not answered). */
export function latestRelease(update: UpdateCheck | null | undefined): string | null {
  return update?.available && update.latestVersion ? versionLabel(update.latestVersion) : null;
}

/** Under the newest release: when the server last asked, or that it is asking, or that it could not. */
export function checkedLine(update: UpdateCheck | null | undefined, now = Date.now(), words: Words): string {
  const { t } = words;
  if (update?.status === "error") {
    return update.checkedAt ? t("settings.updateUnreachedAgo", { ago: checkedAgo(update.checkedAt, now, words) }) : t("settings.updateUnreached");
  }
  if (!update || update.status === "pending" || !update.checkedAt) return t("settings.updateChecking");
  return t("settings.updateChecked", { ago: checkedAgo(update.checkedAt, now, words) });
}

/** The install confirmation's title and the Install button's accessible name, which names what is missing without the updater. */
export function installCopy(latest: string, configured = false, { t }: Words) {
  return {
    title: t("settings.updateInstallVersion", { version: latest }),
    button: t(configured ? "settings.updateInstallVersion" : "settings.updateInstallNeedsUpdater", { version: latest }),
  };
}

/** True while an install is under way, when a second one would be refused. */
export function installing(settings: UpdateSettings | null | undefined): boolean {
  return settings?.lastRun?.status === "requested";
}

/**
 * The last install in a line: under way, or how it ended. Once FamilyFi runs a newer release than the
 * install named, however it got there, its outcome is history and the line is dropped: "Installed
 * v0.40.0" under "v0.42.0 is up to date" reads as if v0.42.0 never arrived.
 */
export function updateRunLine(run: UpdateRun | null | undefined, currentVersion: string | undefined, { t }: Words): string | null {
  if (!run) return null;
  if (run.status !== "requested" && currentVersion !== undefined && runSuperseded(run.targetVersion, currentVersion)) return null;
  const version = versionLabel(run.targetVersion);
  switch (run.status) {
    case "requested":
      return t("settings.updateRunInstalling", { version });
    case "succeeded":
      return t("settings.updateRunInstalled", { version });
    // The reason, where there is one, is the server's own sentence.
    case "unchanged":
    case "skipped":
      return `${t("settings.updateRunNotInstalled", { version })} ${run.error ?? ""}`.trim();
    case "failed":
      return `${t("settings.updateRunFailed", { version })} ${run.error ?? ""}`.trim();
  }
}

function runSuperseded(targetVersion: string, currentVersion: string): boolean {
  const current = parseSemver(currentVersion);
  const target = parseSemver(targetVersion);
  return Boolean(current && target && compareSemver(current, target) > 0);
}

/** How long an install usually takes, from the request to the new release answering. */
export const INSTALL_ESTIMATE_MS = 2 * 60 * 1000;

/**
 * The countdown beside the install spinner: "About 1:45 left" from when the install was asked for,
 * then "Taking longer than usual" once the estimate has passed. FamilyFi cannot tell how far
 * Watchtower has got, so this is an estimate. A start after `seenAt`, when this device first saw the
 * install (its clock is behind the server's), counts from `seenAt` instead.
 */
export function installCountdownLine(requestedAt: string, now: Date, seenAt: Date = now, { t }: Words): string {
  const started = Math.min(new Date(requestedAt).getTime(), seenAt.getTime());
  const left = Math.ceil((INSTALL_ESTIMATE_MS - (now.getTime() - started)) / 1000);
  if (!(left > 0)) return t("settings.updateTakingLonger");
  return t("settings.updateTimeLeft", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` });
}

/**
 * True once the release FamilyFi reports running is the one being installed or newer, as the server
 * settles an install: Watchtower may pull a release published after the check.
 */
export function installedVersion(currentVersion: string, targetVersion: string): boolean {
  const current = parseSemver(currentVersion);
  const target = parseSemver(targetVersion);
  return current && target ? compareSemver(current, target) >= 0 : versionLabel(currentVersion) === versionLabel(targetVersion);
}

/** When FamilyFi installs on its own: "Sunday at 12:00 AM · next Sunday", or why it does not. */
export function updateScheduleLine(settings: UpdateSettings, timezone: string, now: Date, words: Words): string {
  const { t } = words;
  if (!settings.updater.configured) return t("settings.updateScheduleNeedsUpdater");
  const { enabled, days, time } = settings.schedule;
  if (!enabled) return t("settings.updateScheduleOff");
  const when = t("settings.updateScheduleAt", { days: probeScheduleWhen(days, words), time: formatHhmm(time, words) });
  return settings.nextRunAt ? `${when} · ${t("settings.updateScheduleNext", { day: relativeDayLabel(new Date(settings.nextRunAt), timezone, now, words) })}` : when;
}

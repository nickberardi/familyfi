import type { Words } from "@/i18n/words";
import type { ImportSummary } from "./types";

/** The words of Settings' Backup card and the import it shares with setup. */
export function backupCopy({ t }: Words) {
  return {
    title: t("settings.backupTitle"),
    sub: t("settings.backupSub"),
    exportLabel: t("settings.backupExport"),
    exporting: t("settings.backupExporting"),
    exportNote: t("settings.backupExportNote"),
    exportFailed: t("settings.backupExportFailed"),
    importLabel: t("settings.backupImport"),
    importNote: t("settings.backupImportNote"),
    choose: t("settings.backupChoose"),
    reading: t("settings.backupReading"),
    apply: t("settings.backupApply"),
    applying: t("settings.backupApplying"),
    cancel: t("settings.cancel"),
    done: t("settings.backupDone"),
    readFailed: t("settings.backupReadFailed"),
    applyFailed: t("settings.backupApplyFailed"),
  } as const;
}

/** What an import will do, line by line, for the confirmation before it replaces the household. */
export function importSummaryLines(summary: ImportSummary, { t }: Words): string[] {
  const { counts } = summary;
  const lines = [
    t("settings.backupFrom", { version: summary.appVersion, date: summary.exportedAt.slice(0, 10) }),
    t("settings.backupCounts", {
      groups: t("settings.backupGroups", { count: counts.groups }),
      rules: t("settings.backupRules", { count: counts.rules }),
      devices: t("devices.count", { count: counts.devices }),
      logins: t("settings.backupLogins", { count: counts.accounts }),
      categories: t("settings.backupCategories", { count: counts.categories }),
      routes: t("settings.backupRoutes", { count: counts.endpoints }),
    }),
  ];
  if (summary.gateway === "kept") lines.push(t("settings.backupGatewayKept"));
  if (summary.unifiKey === "missing") lines.push(t("settings.backupNoKey"));
  const needToken = summary.endpointsNeedingToken;
  if (needToken.length > 0) lines.push(t("settings.backupNeedToken", { count: needToken.length, routes: needToken.join(", ") }));
  if (summary.skippedEndpoints.length > 0) lines.push(t("settings.backupTunnels"));
  if (summary.otherInstallPolicies) lines.push(t("settings.backupOtherInstall"));
  lines.push(t("settings.backupPairings"));
  return lines;
}

import type { Words } from "@/i18n/words";

/**
 * Leaving an editor with unsaved changes asks first (docs/design.md, Editor pages). This is the
 * pure half: the question's words, and which clicked links leave the page.
 */
export function leaveUnsavedCopy({ t }: Words) {
  return {
    title: t("shell.leaveTitle"),
    message: t("shell.leaveBody"),
    confirmLabel: t("shell.leaveConfirm"),
    cancelLabel: t("shell.cancel"),
  } as const;
}

/**
 * Where a clicked link would take the browser inside FamilyFi, as a path to push, or null when
 * the click doesn't leave the page: another site, a new tab or window, a download, a modified
 * click, or a link to the page already open (a hash on it included).
 */
export function leavingHref(
  link: { href: string; target: string; download: boolean },
  click: { button: number; modified: boolean },
  current: { origin: string; pathname: string; search: string },
): string | null {
  if (click.button !== 0 || click.modified || link.download) return null;
  if (link.target && link.target !== "_self") return null;
  let url: URL;
  try {
    url = new URL(link.href, `${current.origin}${current.pathname}${current.search}`);
  } catch {
    return null;
  }
  if (url.origin !== current.origin) return null;
  if (url.pathname === current.pathname && url.search === current.search) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

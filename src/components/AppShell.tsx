"use client";

import { isEnglish } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";
import { Toast } from "@/ui/Toast";
import { Suspense, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AboutSheet } from "@/components/AboutSheet";
import { DeviceDetailModal } from "@/components/DeviceDetailModal";
import { Icon } from "@/components/ui/Icon";
import { Shield, Tagline, Wordmark } from "@/components/ui/Logo";
import { api, request } from "@/lib/api";
import { liveSetupDone, setupStepsLeft, setupStepsNow } from "@/lib/setup-steps";
import { NAV, navFooterCopy, SOURCE_URL, collapsedNavGroups, navBadge, navBadgeTone, navCounts, navGroupBadge, navItems } from "@/lib/nav";
import { reconcileNow } from "@/lib/sync-writes";
import { AccountCard } from "@/ui/StatusCards";
import { SidebarStatus } from "@/components/SidebarStatus";
import { appVersionLabel } from "@/lib/version";
import { useAppData } from "./AppDataProvider";

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The phone nav drawer, opened from a hamburger in `PageHeader`. Both live under
 * `AppShell`, which owns the open/closed state, so this context is the connection
 * between them — mirroring how `AppDataProvider`/`useAppData` share one file.
 */
const NavDrawerCtx = createContext<{ toggle: () => void } | null>(null);

export function useNavDrawer(): { toggle: () => void } {
  const value = useContext(NavDrawerCtx);
  if (!value) throw new Error("useNavDrawer must be used under AppShell");
  return value;
}

/**
 * The lockup, shared by the rail and the drawer. It opens About, as the design's does.
 *
 * The pieces are composed here rather than through `Logo` because the rail sets the
 * shield larger than the wordmark's own ladder would give it — the design's rail is a
 * 56px shield over a 22.5px wordmark — and the drawer wants the same block at the
 * width a phone leaves for it.
 */
function NavBrand({ compact, onAbout }: { compact?: boolean; onAbout: () => void }) {
  const about = useWords().t("shell.aboutFamilyFi");
  return (
    <div className="flex flex-none flex-col items-center px-0.5 pt-0.5">
      <button
        type="button"
        onClick={onAbout}
        aria-label={about}
        title={about}
        className="flex max-w-full flex-col items-center gap-2.5 rounded-lg border-0 bg-transparent p-0"
      >
        <Shield size={compact ? 44 : 56} />
        <div className="flex max-w-full flex-col items-center gap-1.5">
          <Wordmark size={compact ? 19 : 22.5} />
          <Tagline size={compact ? 6.5 : 7.5} />
        </div>
      </button>
    </div>
  );
}

/**
 * Which nav sections are collapsed, kept in this browser so the room a person frees stays freed.
 * The rail and the drawer read the same set. Before hydration every section is open; where storage
 * is unavailable the toggles still work, for this page load.
 */
const COLLAPSED_KEY = "familyfi.nav.collapsed";
const collapsedListeners = new Set<() => void>();
let collapsedInMemory: string | null = null;

function readCollapsed(): string {
  if (collapsedInMemory !== null) return collapsedInMemory;
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function writeCollapsed(ids: readonly string[]) {
  const raw = JSON.stringify(ids);
  try {
    window.localStorage.setItem(COLLAPSED_KEY, raw);
    collapsedInMemory = null;
  } catch {
    // Storage refused (site data blocked): keep the choice for this page load instead.
    collapsedInMemory = raw;
  }
  for (const listener of collapsedListeners) listener();
}

function subscribeCollapsed(listener: () => void) {
  collapsedListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    collapsedListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function useCollapsedSections(): [ReadonlySet<string>, (ids: readonly string[]) => void] {
  const raw = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => "[]");
  const collapsed = useMemo(() => new Set(collapsedNavGroups(raw)), [raw]);
  return [collapsed, writeCollapsed];
}

function NavBadge({ count, tone, label }: { count: number; tone: "paused" | "danger"; label?: string }) {
  return (
    <span
      aria-label={label}
      role={label ? "img" : undefined}
      className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1.5 text-[14px] font-semibold text-[var(--ff-ink-on-fill)]"
      style={{ background: `var(--ff-${tone})` }}
    >
      {count}
    </span>
  );
}

/**
 * The nav groups themselves — identical content on the rail and in the drawer, so a
 * destination reachable on desktop is never missing on phone. `onNavigate` closes the
 * drawer after a tap; the rail passes nothing since it is never hidden.
 *
 * Each group's title collapses it. A collapsed group keeps its badges as one total on the title,
 * and arriving on one of its pages opens it again.
 */
function NavGroups({
  pathname,
  unassignedCount,
  familyNeedsDevices,
  syncFailed,
  checkupProblems,
  setupSteps,
  onNavigate,
  idPrefix,
}: {
  pathname: string;
  unassignedCount: number;
  familyNeedsDevices: number;
  syncFailed: boolean;
  /** Open problems the network checkup found; its badge is never urgent. */
  checkupProblems: number;
  /** Setup's steps left: Setup leads Household while there are any. */
  setupSteps: number;
  onNavigate?: () => void;
  /** Keeps the rail's and the drawer's section ids apart. */
  idPrefix: string;
}) {
  const counts = { unassignedCount, familyNeedsDevices, syncFailed, checkupProblems, setupSteps };
  const { t } = useWords();
  const [collapsed, setCollapsed] = useCollapsedSections();
  // Arriving on a page opens its section. An effect rather than render, since it writes storage the
  // other list (rail or drawer) also reads.
  useEffect(() => {
    // Setup counted as shown, so being on it opens Household even once its last step is done.
    const current = NAV.find((group) => navItems(group.id, { setupSteps: 1 }).some((item) => isActive(pathname, item.href)));
    const ids = collapsedNavGroups(readCollapsed());
    if (current && ids.includes(current.id)) {
      writeCollapsed(ids.filter((id) => id !== current.id));
    }
  }, [pathname]);

  return (
    <>
      {NAV.map((group) => {
        const closed = collapsed.has(group.id);
        const id = `${idPrefix}-${group.id}`;
        const { total, tone } = navGroupBadge(group.id, counts);
        return (
          <div key={group.id} className={closed ? "mb-2 last:mb-0" : "mb-5 last:mb-0"}>
            <button
              type="button"
              aria-expanded={!closed}
              aria-controls={id}
              onClick={() =>
                setCollapsed(closed ? [...collapsed].filter((other) => other !== group.id) : [...collapsed, group.id])
              }
              className="flex w-full items-center gap-1.5 rounded-[7px] border-0 bg-transparent px-2.5 pb-1.5 text-left text-[14px] font-semibold tracking-wide text-[var(--ff-muted)] uppercase"
            >
              <span className="min-w-0 flex-1">{t(group.title)}</span>
              {closed && total ? <NavBadge count={total} tone={tone} label={t("shell.navNeedAttention", { count: total })} /> : null}
              <Icon name={closed ? "caret-right" : "caret-down"} size={14} />
            </button>
            <div id={id} hidden={closed} className="flex flex-col gap-px">
              {navItems(group.id, counts).map((item) => {
                const active = isActive(pathname, item.href);
                const badge = navBadge(item.href, counts);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    className="flex items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-[14px]"
                    style={{
                      background: active ? "var(--ff-accent-tint)" : undefined,
                      color: active ? "var(--ff-accent)" : "var(--ff-ink)",
                      fontWeight: active ? 600 : 500,
                    }}
                  >
                    <Icon name={item.icon} size={16} />
                    <span className="min-w-0 flex-1">{t(item.label)}</span>
                    {badge ? <NavBadge count={badge} tone={navBadgeTone(item.href)} /> : null}
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}

/**
 * The small line at the foot of the rail and the drawer: the version, which opens About, and
 * links to star the project and report an issue on GitHub. It keeps the version in sight
 * without taking a row of the nav. It is 11px, one of the named exceptions to the 14px floor
 * (docs/design.md, Type), so it reads as a quiet colophon under the account card. It spans the
 * rail's full width, into its padding (the rail's scrolling end carries that padding itself, so
 * nothing clips it), so a longer version keeps it on one line, and it still wraps past that. The
 * gaps are `FooterGap`s rather than a `gap`, so longer words close them up before the line wraps.
 * A longer language's links take a line of their own, under the version.
 */
function SidebarFooter({ onAbout }: { onAbout: () => void }) {
  const words = useWords();
  const { t } = words;
  const copy = navFooterCopy(words);
  const link = "rounded-[4px] border-0 bg-transparent p-0 text-[var(--ff-muted)] hover:text-[var(--ff-ink)] hover:underline";
  return (
    <div className="-mx-3 flex flex-none flex-wrap items-center justify-center px-2 text-[11px] leading-4 text-[var(--ff-muted)]">
      {/* The spoken name starts with the visible version, so voice control can say what it sees. */}
      <button type="button" onClick={onAbout} aria-label={t("shell.aboutVersion", { version: appVersionLabel() })} title={t("shell.about")} className={link}>
        {appVersionLabel()}
      </button>
      {isEnglish(words) ? (
        <>
          <FooterGap />
          <span aria-hidden="true">·</span>
          <FooterGap />
        </>
      ) : (
        <span aria-hidden="true" className="basis-full" />
      )}
      <a href={SOURCE_URL} target="_blank" rel="noreferrer" className={`flex items-center gap-1 ${link}`}>
        <Icon name="github-logo" size={11} />
        {copy.star}
      </a>
      <FooterGap />
      <span aria-hidden="true">·</span>
      <FooterGap />
      <a href={copy.reportUrl} target="_blank" rel="noreferrer" className={link}>
        {copy.report}
      </a>
    </div>
  );
}

/** 6px beside a dot where there is room, down to 3px where the words need it. */
function FooterGap() {
  return <span aria-hidden="true" className="max-w-1.5 flex-[1_0_3px]" />;
}

/**
 * Pages that work without the household, and so never wait for it: Settings, where an update that
 * fixes a failing read is installed, and the API reference.
 */
const OWN_DATA_PAGES = ["/settings", "/reference"];

/** Says the household shown may be out of date, until a refresh reaches FamilyFi again. */
function StaleBanner({ onRetry }: { onRetry: () => void }) {
  const { t } = useWords();
  return (
    <div
      role="status"
      data-testid="stale-banner"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-[var(--ff-danger-fill)] px-4 py-2 text-center text-[14px] leading-5 text-[var(--ff-ink)]"
    >
      <span>{t("shell.stale")}</span>
      <RetryButton onRetry={onRetry} />
    </div>
  );
}

/** In place of a page when the household has never loaded: nothing to show, and why. */
function LoadFailed({ error, onRetry }: { error: string; onRetry: () => void }) {
  const { t } = useWords();
  return (
    <div role="alert" data-testid="load-failed" className="flex flex-col items-center gap-1 px-6 py-16 text-center text-[14px] leading-5">
      <p className="m-0 text-[16px] font-semibold text-[var(--ff-ink)]">{t("shell.unloaded")}</p>
      {error ? <p className="m-0 text-[var(--ff-muted)]">{error}</p> : null}
      <RetryButton onRetry={onRetry} />
      <Link href="/settings?tab=maintenance" className="text-[var(--ff-muted)] underline-offset-2 hover:underline">
        {t("shell.checkForUpdates")}
      </Link>
    </div>
  );
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  const { t } = useWords();
  return (
    <button type="button" onClick={onRetry} className="font-semibold text-[var(--ff-danger)] underline-offset-2 hover:underline">
      {t("shell.tryAgain")}
    </button>
  );
}

export function AppShell({ children, demo = false }: { children: React.ReactNode; demo?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useWords();
  const { session, devices, sync, groups, rules, accounts, household, store, mutate, loading, stale, signedOut, error, errorLink, notice, noticeAction, busy, dismissFeedback, reload } = useAppData();
  const [navOpen, setNavOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const railNav = useRef<HTMLElement>(null);
  const railNavContent = useRef<HTMLDivElement>(null);
  // Closing on a route change is the drawer's own signal, same as the design's
  // `pickAndClose` on each item — but this also catches the back button, a redirect,
  // or anywhere else navigation happens outside a drawer tap. Adjusted during render
  // rather than in an effect, per https://react.dev/learn/you-might-not-need-an-effect
  // — an effect here would commit one extra frame with the drawer still open.
  const [openedAtPathname, setOpenedAtPathname] = useState(pathname);
  if (pathname !== openedAtPathname) {
    setOpenedAtPathname(pathname);
    if (navOpen) setNavOpen(false);
  }
  const { unassignedCount, familyNeedsDevices, syncFailed, checkupProblems } = navCounts(devices, sync);
  const setupSteps = household ? setupStepsLeft(setupStepsNow(household.setup, liveSetupDone({ household, devices, groups, rules, accounts }))) : 0;

  const navDrawer = useMemo(() => ({ toggle: () => setNavOpen((open) => !open) }), []);

  async function signOut() {
    await api("/api/v1/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  // Opening About from the drawer closes it, as the design's `openAboutClose` does.
  function openAbout() {
    setNavOpen(false);
    setAboutOpen(true);
  }
  const closeAbout = useCallback(() => setAboutOpen(false), []);

  return (
    <NavDrawerCtx.Provider value={navDrawer}>
      <div className="ff-shell">
        <aside className="ff-sidebar flex-col gap-5 overflow-hidden border-r border-[var(--ff-line)] bg-[var(--ff-rail)] px-3 pt-5 pb-2.5">
          <NavBrand onAbout={openAbout} />
          <nav ref={railNav} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
            <div ref={railNavContent}>
              <NavGroups
                idPrefix="rail-nav"
                pathname={pathname}
                unassignedCount={unassignedCount}
                familyNeedsDevices={familyNeedsDevices}
                syncFailed={syncFailed}
                checkupProblems={checkupProblems}
                setupSteps={setupSteps}
              />
            </div>
          </nav>
          <div className="ff-sidebar-end -mx-3 flex flex-col gap-2 px-3">
            <SidebarStatus
              sync={sync}
              busy={busy}
              error={error}
              notice={notice}
              onReconcile={() => void reconcileNow(store.mutate)}
              nav={railNav}
              navContent={railNavContent}
            />
            <AccountCard session={session} onSignOut={() => void signOut()} />
            <SidebarFooter onAbout={openAbout} />
          </div>
        </aside>
        {/* The page scrolls here, so it takes focus: a keyboard user can scroll content with no controls in it. */}
        <div className="ff-main flex min-w-0 flex-col" tabIndex={0} role="region" aria-label={t("shell.pageContent")}>
          <div
            className="pointer-events-none fixed inset-x-0 top-3 z-40 flex justify-center px-4 md:left-[232px] md:top-4"
            aria-live="polite"
          >
            <div className="pointer-events-auto">
              <Toast
                error={loading && stale ? "" : error}
                errorLink={errorLink}
                notice={notice}
                actionLabel={noticeAction?.label}
                onAction={() => {
                  if (!noticeAction) return;
                  const action = noticeAction;
                  dismissFeedback();
                  void mutate(action.run);
                }}
                onDismiss={dismissFeedback}
              />
            </div>
          </div>
          {stale && !loading ? <StaleBanner onRetry={() => void reload()} /> : null}
          {/* A page shows the household once it has loaded, never an empty one standing in for it. */}
          {!loading || OWN_DATA_PAGES.some((page) => isActive(pathname, page)) ? (
            children
          ) : stale && !signedOut ? (
            <LoadFailed error={error} onRetry={() => void reload()} />
          ) : (
            <p className="px-6 py-4 text-[14px] text-[var(--ff-muted)]">{t("shell.loadingHousehold")}</p>
          )}
        </div>
        {navOpen ? (
          <>
            <button
              type="button"
              aria-label={t("shell.navClose")}
              onClick={() => setNavOpen(false)}
              className="fixed inset-0 z-[70] border-0 p-0 md:hidden"
              style={{ background: "var(--ff-scrim)" }}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("shell.nav")}
              className="fixed inset-y-0 left-0 z-[71] flex w-[min(78%,280px)] flex-col gap-5 overflow-y-auto p-3 md:hidden"
              style={{ background: "var(--ff-rail)", boxShadow: "var(--ff-shadow-sheet)" }}
            >
              <NavBrand compact onAbout={openAbout} />
              <nav className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
                <NavGroups
                  idPrefix="drawer-nav"
                  pathname={pathname}
                  unassignedCount={unassignedCount}
                  familyNeedsDevices={familyNeedsDevices}
                  syncFailed={syncFailed}
                  checkupProblems={checkupProblems}
                  setupSteps={setupSteps}
                  onNavigate={() => setNavOpen(false)}
                />
              </nav>
              <SidebarFooter onAbout={openAbout} />
            </div>
          </>
        ) : null}
        {aboutOpen ? <AboutSheet demo={demo} onClose={closeAbout} /> : null}
        {/* `?device=<mac>` on any page: the device's detail in a modal, as a wide screen opens it. */}
        <Suspense fallback={null}>
          <DeviceDetailModal />
        </Suspense>
      </div>
    </NavDrawerCtx.Provider>
  );
}

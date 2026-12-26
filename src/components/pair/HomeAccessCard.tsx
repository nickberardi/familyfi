"use client";

import { useWords } from "@/i18n/WordsProvider";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorNote } from "@/ui/ErrorNote";
import { api } from "@/lib/api";
import { apiErrorNotice, type ErrorNotice } from "@/lib/api-client";
import { homeAddress, homeOrigin, type HomeAccess } from "@/lib/connection-routes";
import { bold } from "@/components/ui/Bold";
import { Marked, VALUE } from "@/ui/Marked";
import { CANCEL_BUTTON, FIELD, PRIMARY_BUTTON } from "./SheetFrame";

/**
 * In-home access: where FamilyFi is on the home network, kept apart from Remote access, the route
 * phones use from outside. It is always on. AI agents pair here, so it must answer without a
 * proxy's sign-in page: with nothing saved, the address this page is open at stands in only when
 * it is a private one, and otherwise the card asks for an address. It also is where people open
 * FamilyFi in a browser at home. It is edited in Settings › Household; Pair Device and Pair Agent show
 * it as a `summary`, with a link to change it there.
 */
/** Where In-home access is edited, and the card's anchor there. */
export const HOME_ACCESS_SETTINGS = "/settings";
export const HOME_ACCESS_ANCHOR = "in-home-access";

export function HomeAccessCard({ summary = false }: { summary?: boolean }) {
  const { t } = useWords();
  const [home, setHome] = useState<HomeAccess | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorNotice | null>(null);

  useEffect(() => {
    api<{ home: HomeAccess }>("/api/v1/connection/home")
      .then((result) => setHome(result.home))
      .catch((caught) => setError(apiErrorNotice(caught, t("connect.homeLoadFailed"))));
  }, [t]);

  async function save(url: string | null) {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ home: HomeAccess }>("/api/v1/connection/home", { method: "PUT", body: JSON.stringify({ url }) });
      setHome(result.home);
      setEditing(false);
    } catch (caught) {
      setError(apiErrorNotice(caught, t("connect.homeSaveFailed")));
    } finally {
      setBusy(false);
    }
  }

  function edit() {
    setValue(home ? (homeAddress(home) ?? "") : "");
    setEditing(true);
  }

  const address = home ? homeAddress(home) : null;
  const trimmed = value.trim();
  const valid = trimmed === "" || homeOrigin(trimmed) !== null;

  return (
    <section id={summary ? undefined : HOME_ACCESS_ANCHOR} data-testid="home-access" className="scroll-mt-24 overflow-hidden rounded-[12px] border border-[var(--ff-hairline-card)] bg-[var(--ff-card)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-[var(--ff-hairline-card)] px-[18px] py-[15px]">
        <div className="min-w-[200px] flex-1">
          <div className="text-[14px] font-semibold">{t("connect.homeTitle")}</div>
          <div className="mt-0.5 text-[14px] text-[var(--ff-ink-2)]">{t("connect.homeSub")}</div>
        </div>
        <span className="text-[14px] font-semibold text-[var(--ff-on-ink)]">{t("connect.homeAlwaysOn")}</span>
      </div>
      <div className="flex flex-col gap-3 px-[18px] py-3 text-[14px] leading-5">
        {home === null ? (
          error ? null : <p className="text-[var(--ff-muted)]">{t("connect.loading")}</p>
        ) : editing ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void save(trimmed === "" ? null : trimmed);
            }}
          >
            <label className="font-semibold text-[var(--ff-muted)]">
              {t("connect.homeAddress")}
              <input
                className={`${FIELD} font-mono`}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder="http://192.168.1.10:7001"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
              />
            </label>
            <p className="text-[var(--ff-muted)]">
              {valid ? t("connect.homeHint") : t("connect.homeInvalid")}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={CANCEL_BUTTON} disabled={busy} onClick={() => setEditing(false)}>
                {t("connect.cancel")}
              </button>
              <button type="submit" className={PRIMARY_BUTTON} disabled={busy || !valid}>
                {t("connect.save")}
              </button>
            </div>
          </form>
        ) : address ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[9px] border border-[var(--ff-hairline)] px-3 py-2.5">
            <div className="min-w-[200px] flex-1">
              <div data-testid="home-url" className="font-mono break-all">
                {address}
              </div>
              <div className="mt-0.5 text-[var(--ff-muted)]">{home.url ? t("connect.homeSaved") : t("connect.homeCurrent")}</div>
            </div>
            {summary ? (
              <Link href={HOME_ACCESS_SETTINGS} className="font-semibold text-[var(--ff-accent)]">
                {t("connect.edit")}
              </Link>
            ) : (
              <button type="button" className="font-semibold text-[var(--ff-accent)]" onClick={edit}>
                {t("connect.edit")}
              </button>
            )}
          </div>
        ) : (
          <div data-testid="home-warning" role="status" className="flex flex-col gap-2 rounded-[9px] bg-[var(--ff-note-fill)] px-3 py-2.5">
            <p>
              <Marked text={t("connect.homeWarning", { address: VALUE })} mark={bold} value={<span className="font-mono break-all">{home.current.url}</span>} />
            </p>
            <div>
              {summary ? (
                <Link href={HOME_ACCESS_SETTINGS} className={`${PRIMARY_BUTTON} inline-block`}>
                  {t("connect.homeSetInSettings")}
                </Link>
              ) : (
                <button type="button" className={PRIMARY_BUTTON} onClick={edit}>
                  {t("connect.homeSet")}
                </button>
              )}
            </div>
          </div>
        )}
        {error ? <ErrorNote notice={error} style={{ fontWeight: "600" }} /> : null}
      </div>
    </section>
  );
}

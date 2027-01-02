import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/SignInForm";
import { Logo } from "@/components/ui/Logo";
import { appVersionLabel } from "@/lib/version";
import { RECOVERY_USERNAME } from "@/lib/constants";
import { isHomeAddress } from "@/lib/setup";
import { DEV_ADMIN } from "@/server/dev-household";
import { demoModeEnabled, recoveryPassword } from "@/server/env";
import { serverWords } from "@/server/language";
import { householdHasGateway } from "@/server/setup-entry";
import { Marked, VALUE } from "@/ui/Marked";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ draft?: string | string[] }> }) {
  // A new install signs its first admin in through setup, which hands over the admin password, but
  // only at a home network address (`setupRedirect`); anywhere else the form asks for it instead.
  // If the database cannot answer, the form still shows, so sign-in reports the problem.
  const demo = demoModeEnabled();
  const configured = demo || (await householdHasGateway().catch(() => true));
  if (!configured && isHomeAddress((await headers()).get("host"))) redirect("/setup");
  // The public demo shows its one shared login to every visitor; settings and passwords are locked there.
  // It is the seed's administrator, whose password is the recovery account's, never the recovery
  // account itself: no phone signs in as that, so a visitor could not pair the app as it.
  // Without a password the form stays empty, so sign-in reports the problem as it does elsewhere.
  const demoPassword = demo ? demoSignInPassword() : "";
  const demoLogin = demoPassword ? { username: DEV_ADMIN.username, password: demoPassword } : undefined;
  const { draft } = await searchParams;
  const { t } = await serverWords();
  const bold = (text: string) => <span className="font-semibold text-[var(--ff-ink)]">{text}</span>;
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-10">
      <div className="flex w-full max-w-[400px] flex-col gap-5">
        {/*
          The full signature, not the rail's condensed one: this is the only screen a
          household sees before it is signed in, and the mark is the whole of it.
        */}
        <h1 className="m-0 flex justify-center">
          <Logo variant="stacked" size="md" />
        </h1>
        <p className="text-center text-[14px] leading-5 text-[var(--ff-muted)]">
          {t("shell.signInLede")}
        </p>
        <SignInForm draft={typeof draft === "string" ? draft : undefined} demoLogin={demoLogin} />
        {demoLogin ? (
          <p className="text-[14px] leading-5 text-[var(--ff-muted)]">
            <Marked
              text={t("shell.signInDemo", { username: demoLogin.username, password: VALUE })}
              mark={bold}
              value={<span className="font-mono [overflow-wrap:anywhere] font-semibold text-[var(--ff-ink)]">{demoLogin.password}</span>}
            />
          </p>
        ) : (
          <p className="text-[14px] leading-5 text-[var(--ff-muted)]">
            <Marked text={t("shell.signInHelp", { username: RECOVERY_USERNAME })} mark={bold} />
          </p>
        )}
        <p className="text-[14px] leading-5 text-[var(--ff-muted)]">
          {appVersionLabel()} · {t("shell.signInSessions")}
        </p>
      </div>
    </main>
  );
}

function demoSignInPassword(): string {
  try {
    return recoveryPassword();
  } catch {
    return "";
  }
}

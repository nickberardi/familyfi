"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useWords } from "@/i18n/WordsProvider";
import { SECONDARY_BUTTON } from "@/components/ui/buttons";

function readCsrf(): string {
  const match = document.cookie.match(/(?:^|; )familyfi_csrf=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : "";
}

export function SignOutButton() {
  const router = useRouter();
  const { t } = useWords();
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    await fetch("/api/v1/auth/logout", {
      method: "POST",
      headers: { "x-csrf-token": readCsrf() },
    });
    router.replace("/login");
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={() => void signOut()}
      disabled={pending}
      className={`self-start ${SECONDARY_BUTTON}`}
    >
      {pending ? t("shell.signingOut") : t("shell.signOut")}
    </button>
  );
}

import type { PlainKey, Words } from "@/i18n/words";

/**
 * Signing in, as the web words it: it posts `client: "browser"` to `POST /api/v1/auth/login` and gets
 * a cookie. Paired devices never sign in here; they join by invite (`/paired/invites`).
 */
export const SIGN_IN_UNREACHABLE: PlainKey = "shell.signInUnreachable";
export const SIGN_IN_UNREADABLE: PlainKey = "shell.signInUnreadable";
export const SIGN_IN_FAILED: PlainKey = "shell.signInFailed";
export const SIGN_IN_NOTE: PlainKey = "shell.signInNote";

/** What to show after `POST /api/v1/auth/login` answered: nothing on success, else the server's message or a fallback. */
export function signInError(response: { ok: boolean; body: unknown }, { t }: Words): string | null {
  if (response.ok) return null;
  const message = (response.body as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof message === "string" && message ? message : t(SIGN_IN_FAILED);
}

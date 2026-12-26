import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { SIGN_IN_FAILED, signInError } from "@/lib/sign-in";

describe("sign-in outcome", () => {
  it("shows nothing on success, the server's message, or a fallback", () => {
    expect(signInError({ ok: true, body: { token: "t" } }, ENGLISH)).toBeNull();
    expect(signInError({ ok: false, body: { error: { code: "invalid_credentials", message: "Invalid username or password." } } }, ENGLISH)).toBe("Invalid username or password.");
    expect(signInError({ ok: false, body: { error: { code: "x" } } }, ENGLISH)).toBe(ENGLISH.t(SIGN_IN_FAILED));
    expect(signInError({ ok: false, body: null }, ENGLISH)).toBe(ENGLISH.t(SIGN_IN_FAILED));
  });
});

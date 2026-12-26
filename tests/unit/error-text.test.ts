import { expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { ERROR_TEXT, type ErrorReason } from "@/lib/error-text";

it("says the same English as the language files", () => {
  const reasons = Object.keys(ERROR_TEXT) as ErrorReason[];
  expect(reasons.length).toBeGreaterThan(0);
  expect(ERROR_TEXT).toEqual(Object.fromEntries(reasons.map((reason) => [reason, ENGLISH.t(reason)])));
});

import { describe, expect, it } from "vitest";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function roundTrip(plain: string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

describe("secret encryption", () => {
  it("round-trips AES-256-GCM payloads", () => {
    const key = randomBytes(32);
    expect(roundTrip("unifi-key-example", key)).toBe("unifi-key-example");
  });
});

  it("wrong key fails with authenticate data", () => {
    const key = randomBytes(32);
    const other = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update("secret", "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const decipher = createDecipheriv("aes-256-gcm", other, iv);
    decipher.setAuthTag(tag);
    // Node's wording follows its OpenSSL: "Unsupported state or unable to authenticate data" before
    // Node 26, "error:1C800064:Provider routines::bad decrypt" (ERR_OSSL_BAD_DECRYPT) from it.
    expect(() => Buffer.concat([decipher.update(ciphertext), decipher.final()])).toThrow(
      /authenticate data|Unsupported state|bad decrypt/i,
    );
  });

it("a changed encryption key reads as one on every Node version", async () => {
  const { isWrongKeyDecryptError } = await import("@/server/unifi/connection");
  expect(isWrongKeyDecryptError("Unsupported state or unable to authenticate data")).toBe(true);
  expect(isWrongKeyDecryptError("error:1C800064:Provider routines::bad decrypt")).toBe(true);
  expect(isWrongKeyDecryptError("Invalid initialization vector")).toBe(false);
});

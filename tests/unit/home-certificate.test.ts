import { X509Certificate } from "node:crypto";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { connect } from "node:tls";
import { describe, expect, it } from "vitest";
import { HOME_CERTIFICATE_NAME, isHomeCertificate, makeHomeCertificate } from "@/server/home-certificate";
import { spkiSha256 } from "@/server/spki";

describe("the home route's certificate", () => {
  it("is signed by its own key, names FamilyFi, and never expires", () => {
    const pair = makeHomeCertificate(new Date("2026-12-01T00:00:00Z"));
    const certificate = new X509Certificate(pair.certificate);
    expect(isHomeCertificate(pair)).toBe(true);
    expect(certificate.subject).toBe(`CN=${HOME_CERTIFICATE_NAME}`);
    expect(certificate.issuer).toBe(`CN=${HOME_CERTIFICATE_NAME}`);
    expect(new Date(certificate.validFrom).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(new Date(certificate.validTo).getUTCFullYear()).toBe(9999);
  });

  it("parses whatever its random serial starts with", () => {
    // About one serial in 512 starts with a zero byte and a byte under 0x80, which DER must drop.
    for (const first of [[0x00, 0x12], [0x00, 0x00, 0x7f], [0x00, 0x80], [0xff]]) {
      const serial = Buffer.concat([Buffer.from(first), Buffer.alloc(16 - first.length, 0x34)]);
      const certificate = new X509Certificate(makeHomeCertificate(new Date("2026-12-01T00:00:00Z"), serial).certificate);
      expect(BigInt(`0x${certificate.serialNumber}`)).toBe(BigInt(`0x${serial.toString("hex")}`));
    }
  });

  it("makes a new key each time, so no two households share a pin", () => {
    const one = new X509Certificate(makeHomeCertificate().certificate);
    const two = new X509Certificate(makeHomeCertificate().certificate);
    expect(spkiSha256(one)).not.toBe(spkiSha256(two));
  });

  it("rejects a key that is not the certificate's", () => {
    const one = makeHomeCertificate();
    const two = makeHomeCertificate();
    expect(isHomeCertificate({ certificate: one.certificate, privateKey: two.privateKey })).toBe(false);
    expect(isHomeCertificate({ certificate: "not a certificate", privateKey: one.privateKey })).toBe(false);
  });

  it("serves TLS, and a client reads the same pin a phone was given", async () => {
    const pair = makeHomeCertificate();
    const server = createServer({ cert: pair.certificate, key: pair.privateKey }, (_req, res) => res.end("ok"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const served = await new Promise<X509Certificate>((resolve, reject) => {
        // Trusts only this certificate, as a phone trusts its pin; it names no host to check.
        const socket = connect({ host: "127.0.0.1", port, ca: pair.certificate, checkServerIdentity: () => undefined }, () => {
          const certificate = socket.getPeerX509Certificate();
          socket.end();
          if (certificate) resolve(certificate);
          else reject(new Error("no certificate"));
        });
        socket.once("error", reject);
      });
      expect(spkiSha256(served)).toBe(spkiSha256(new X509Certificate(pair.certificate)));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

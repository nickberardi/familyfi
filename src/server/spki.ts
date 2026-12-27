import { createHash, X509Certificate } from "node:crypto";
import { isIP } from "node:net";
import { connect } from "node:tls";
import { say, type Message } from "@/i18n/message";
import { httpsOrigin } from "./connection";
import { ApiError } from "./http";
import { MessageError, errorText } from "./message-error";

export type CertificatePin = {
  spkiSha256: string;
  subject: string;
  issuer: string;
  validTo: string;
  /** Whether Node's CA store trusts the chain for this hostname; null when read from a pasted certificate. */
  systemTrusted: boolean | null;
  source: "probe" | "certificate";
};

export class ProbeError extends MessageError {}

/**
 * The pin a phone checks: SHA-256 of the certificate's DER SubjectPublicKeyInfo,
 * base64url without padding. Byte for byte the operator pipeline
 * `openssl x509 -pubkey | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary`
 * then base64url — hashed once, not twice.
 */
export function spkiSha256(certificate: X509Certificate): string {
  const der = certificate.publicKey.export({ type: "spki", format: "der" });
  return createHash("sha256").update(der).digest("base64url");
}

function describe(certificate: X509Certificate, systemTrusted: boolean | null, source: CertificatePin["source"]): CertificatePin {
  return {
    spkiSha256: spkiSha256(certificate),
    subject: certificate.subject.replace(/\n/g, ", "),
    issuer: certificate.issuer.replace(/\n/g, ", "),
    validTo: new Date(certificate.validTo).toISOString(),
    systemTrusted,
    source,
  };
}

export function pinFromCertificate(pem: string): CertificatePin {
  let certificate: X509Certificate;
  try {
    certificate = new X509Certificate(pem);
  } catch {
    throw new ProbeError(say("errors.pinNotPem"));
  }
  return describe(certificate, null, "certificate");
}

/**
 * Reads the leaf certificate a route presents, from where FamilyFi sits. Only the
 * handshake happens — no HTTP request is sent — so this returns certificate facts and
 * nothing the server says.
 */
export async function probeCertificate(value: string, { timeoutMs = 5000 }: { timeoutMs?: number } = {}): Promise<CertificatePin> {
  const url = httpsOrigin(value);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = Number(url.port || 443);
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port, servername: isIP(host) ? undefined : host, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] });
    const fail = (text: Message) => {
      socket.destroy();
      reject(new ProbeError(text));
    };
    socket.setTimeout(timeoutMs, () => fail(say("errors.pinNoAnswer", { host: url.host, count: timeoutMs / 1000 })));
    socket.once("error", (error: NodeJS.ErrnoException) =>
      fail(error.code === "ENOTFOUND" ? say("errors.pinNotResolved", { host }) : say("errors.pinHandshake", { host: url.host, code: error.code ?? error.message })), // not shown: a code or name to match
    );
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerX509Certificate();
      const trusted = socket.authorized;
      socket.end();
      if (!certificate) return fail(say("errors.pinNoCertificate", { host: url.host }));
      resolve(describe(certificate, trusted, "probe"));
    });
  });
}

/** The SPKI pin for a pinned LAN route, from the live address or a pasted certificate. */
export async function computePin(source: { url: string } | { certificate: string }): Promise<CertificatePin> {
  try {
    return "url" in source ? await probeCertificate(source.url) : pinFromCertificate(source.certificate);
  } catch (error) {
    if (error instanceof ProbeError) throw new ApiError(422, "probe_failed", error.text);
    if (error instanceof Error && "code" in error && error.code === "not_https_origin") throw new ApiError(400, "invalid_endpoint", errorText(error));
    throw error;
  }
}

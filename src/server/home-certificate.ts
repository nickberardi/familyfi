import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from "node:crypto";

/**
 * The self-signed certificate FamilyFi serves its home route with (src/server/tunnel/home-route.ts).
 * Phones trust it by its pin alone, the SHA-256 of its public key, which reaches them in the pairing
 * code a parent scans and in the signed manifest; they check neither its name nor its dates
 * (native/familyfi-transport). So it names no host, and it never expires: a new address on the home
 * network keeps the same key, and the same pin.
 *
 * Node can make a key but not a certificate, so this writes the few DER structures one needs.
 */

function length(size: number): Buffer {
  if (size < 0x80) return Buffer.from([size]);
  const bytes: number[] = [];
  for (let rest = size; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, ...contents: Buffer[]): Buffer {
  const body = Buffer.concat(contents);
  return Buffer.concat([Buffer.from([tag]), length(body.length), body]);
}

const sequence = (...contents: Buffer[]) => tlv(0x30, ...contents);

/**
 * A positive INTEGER in DER's one encoding: no leading zero bytes, except one that keeps a high
 * first bit from reading as negative. A random serial starting with a zero byte would otherwise be
 * refused as "illegal padding".
 */
function integer(value: Buffer): Buffer {
  let start = 0;
  while (start < value.length - 1 && value[start] === 0) start += 1;
  const minimal = value.subarray(start);
  return tlv(0x02, minimal[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), minimal]) : minimal);
}

/** ecdsa-with-SHA256 (1.2.840.10045.4.3.2). */
const ECDSA_SHA256 = sequence(Buffer.from([0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]));
/** commonName (2.5.4.3). */
const COMMON_NAME = Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]);

function name(commonName: string): Buffer {
  return sequence(tlv(0x31, sequence(COMMON_NAME, tlv(0x0c, Buffer.from(commonName, "utf8")))));
}

/** UTCTime through 2049, as RFC 5280 asks. */
function utcTime(date: Date): Buffer {
  const text = date.toISOString().replace(/[-:T]/g, "").slice(2, 14);
  return tlv(0x17, Buffer.from(`${text}Z`, "ascii"));
}

/** RFC 5280's value for a certificate with no well-defined expiry. */
const NO_EXPIRY = tlv(0x18, Buffer.from("99991231235959Z", "ascii"));

export type HomeCertificate = { certificate: string; privateKey: string };

export const HOME_CERTIFICATE_NAME = "FamilyFi home";

/** A new P-256 key and a certificate for it, both PEM. `serial` is for tests. */
export function makeHomeCertificate(now = new Date(), serial = randomBytes(16)): HomeCertificate {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const tbs = sequence(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    ECDSA_SHA256,
    name(HOME_CERTIFICATE_NAME),
    sequence(utcTime(now), NO_EXPIRY),
    name(HOME_CERTIFICATE_NAME),
    publicKey.export({ type: "spki", format: "der" }),
  );
  const signature = sign("sha256", tbs, privateKey);
  const der = sequence(tbs, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), signature));
  const certificate = `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/.{64}/g, "$&\n").replace(/\n?$/, "\n")}-----END CERTIFICATE-----\n`;
  return { certificate, privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}

/** Whether `pair` is a certificate for its own key, signed by it, as `makeHomeCertificate` makes. */
export function isHomeCertificate(pair: HomeCertificate): boolean {
  try {
    const certificate = new X509Certificate(pair.certificate);
    const key: KeyObject = createPrivateKey(pair.privateKey);
    const fromKey = createPublicKey(key).export({ type: "spki", format: "der" });
    return certificate.verify(certificate.publicKey) && fromKey.equals(certificate.publicKey.export({ type: "spki", format: "der" }));
  } catch {
    return false;
  }
}

import { createHmac, timingSafeEqual } from "node:crypto";

export interface SignedContractCertificate {
  contractId: string;
  issuer: string;
  issuedAtIso: string;
  expiresAtIso: string;
  signatureHex: string;
}

export function verifyContractCertificate(
  cert: SignedContractCertificate,
  secret: string,
  nowIso = new Date().toISOString(),
): { valid: boolean; reason?: "expired" | "invalid_signature" | "missing_fields" } {
  if (!cert.contractId || !cert.issuer || !cert.signatureHex) {
    return { valid: false, reason: "missing_fields" };
  }
  if (cert.expiresAtIso <= nowIso) {
    return { valid: false, reason: "expired" };
  }
  const payload = `${cert.contractId}:${cert.issuer}:${cert.issuedAtIso}:${cert.expiresAtIso}`;
  const expected = createHmac("sha256", secret).update(payload).digest("hex");
  const actualBuf = Buffer.from(cert.signatureHex, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return { valid: false, reason: "invalid_signature" };
  }
  return { valid: true };
}

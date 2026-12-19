import { createHmac, randomUUID } from "node:crypto";

export interface DeviceLinkChallenge {
  challengeId: string;
  userId: string;
  deviceFingerprint: string;
  expiresAtMs: number;
  signature: string;
}

export interface LinkedSession {
  sessionId: string;
  userId: string;
  deviceId: string;
  syncedAtIso: string;
}

export function createDeviceLinkChallenge(
  userId: string,
  deviceFingerprint: string,
  secret: string,
  nowMs = Date.now(),
  ttlMs = 120_000,
): DeviceLinkChallenge {
  const challengeId = randomUUID();
  const expiresAtMs = nowMs + ttlMs;
  const signature = createHmac("sha256", secret)
    .update(`${challengeId}:${userId}:${deviceFingerprint}:${expiresAtMs}`)
    .digest("hex");
  return { challengeId, userId, deviceFingerprint, expiresAtMs, signature };
}

export function approveDeviceLink(
  challenge: DeviceLinkChallenge,
  deviceId: string,
  secret: string,
  nowMs = Date.now(),
): LinkedSession {
  if (nowMs > challenge.expiresAtMs) {
    throw new Error("Device linking challenge has expired.");
  }
  const expected = createHmac("sha256", secret)
    .update(`${challenge.challengeId}:${challenge.userId}:${challenge.deviceFingerprint}:${challenge.expiresAtMs}`)
    .digest("hex");
  if (expected !== challenge.signature) {
    throw new Error("Invalid device linking signature.");
  }
  return {
    sessionId: randomUUID(),
    userId: challenge.userId,
    deviceId,
    syncedAtIso: new Date(nowMs).toISOString(),
  };
}

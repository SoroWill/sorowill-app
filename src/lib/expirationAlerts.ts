export interface WillExpirationRecord {
  willId: string;
  ownerEmail: string;
  expiresAtMs: number;
}

export interface ExpirationAlert {
  willId: string;
  recipient: string;
  daysRemaining: number;
  channel: "email" | "in_app";
  message: string;
}

export function evaluateWillExpirationAlerts(
  wills: WillExpirationRecord[],
  nowMs: number,
  thresholdDays = 7,
  channel: "email" | "in_app" = "email",
): ExpirationAlert[] {
  const MS_PER_DAY = 86_400_000;
  const alerts: ExpirationAlert[] = [];
  for (const will of wills) {
    const remainingMs = will.expiresAtMs - nowMs;
    const daysRemaining = Math.ceil(remainingMs / MS_PER_DAY);
    if (daysRemaining <= thresholdDays && daysRemaining >= 0) {
      alerts.push({
        willId: will.willId,
        recipient: will.ownerEmail,
        daysRemaining,
        channel,
        message: `Will ${will.willId} expires in ${daysRemaining} day(s).`,
      });
    }
  }
  return alerts;
}

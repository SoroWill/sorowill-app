/**
 * Smart notifications (#1004).
 *
 * Adds three capabilities on top of the existing reminder/notification store:
 *  - smart timing: notifications are only delivered inside a user's quiet-hours
 *    window and are deferred to the next allowed instant otherwise;
 *  - user preferences: per-owner opt-out of event kinds and channels;
 *  - batching: multiple pending notifications for the same owner are collapsed
 *    into a single digest instead of one message per event.
 *
 * The module is pure (no I/O) so it can be unit tested and reused by the
 * dispatch route.
 */

export type SmartNotificationKind =
  | 'grace_triggered'
  | 'inheritance_released'
  | 'checkin_missed'
  | 'status_change';

export const SMART_NOTIFICATION_KINDS: readonly SmartNotificationKind[] = [
  'grace_triggered',
  'inheritance_released',
  'checkin_missed',
  'status_change',
];

export interface QuietHours {
  /** Local hour (0-23) at which quiet hours start. */
  startHour: number;
  /** Local hour (0-23) at which quiet hours end. */
  endHour: number;
  /** IANA timezone, e.g. "UTC". Defaults to UTC. */
  timeZone?: string;
}

export interface SmartNotificationPreferences {
  /** Master switch. When false nothing is delivered. */
  enabled: boolean;
  /** Event kinds the owner wants to hear about. */
  events: Record<SmartNotificationKind, boolean>;
  /** Channels the owner accepts. */
  channels: { email: boolean; push: boolean; sms: boolean; inApp: boolean };
  /** Quiet hours during which delivery is deferred. */
  quietHours: QuietHours;
  /** Minimum gap between two deliveries to the same owner, in minutes. */
  minIntervalMinutes: number;
}

export const DEFAULT_SMART_PREFERENCES: SmartNotificationPreferences = {
  enabled: true,
  events: {
    grace_triggered: true,
    inheritance_released: true,
    checkin_missed: true,
    status_change: true,
  },
  channels: { email: true, push: true, sms: false, inApp: true },
  quietHours: { startHour: 22, endHour: 7, timeZone: 'UTC' },
  minIntervalMinutes: 0,
};

export interface PendingNotification {
  id: string;
  owner: string;
  willId: string;
  kind: SmartNotificationKind;
  title: string;
  body: string;
  /** ISO timestamp the event occurred. */
  createdAt: string;
}

export interface BatchedNotification {
  owner: string;
  /** Notifications collapsed into this delivery. */
  items: PendingNotification[];
  title: string;
  body: string;
  /** ISO timestamp at which the batch may be delivered. */
  deliverAt: string;
}

/** Merges partial preferences over the defaults, dropping unknown values. */
export function normalizeSmartPreferences(
  input: Partial<SmartNotificationPreferences> | null | undefined,
): SmartNotificationPreferences {
  const prefs = input ?? {};
  const events = { ...DEFAULT_SMART_PREFERENCES.events };
  for (const kind of SMART_NOTIFICATION_KINDS) {
    const value = prefs.events?.[kind];
    if (typeof value === 'boolean') events[kind] = value;
  }
  const channels = { ...DEFAULT_SMART_PREFERENCES.channels };
  for (const channel of ['email', 'push', 'sms', 'inApp'] as const) {
    const value = prefs.channels?.[channel];
    if (typeof value === 'boolean') channels[channel] = value;
  }
  const quiet = prefs.quietHours ?? DEFAULT_SMART_PREFERENCES.quietHours;
  const startHour = clampHour(quiet.startHour, DEFAULT_SMART_PREFERENCES.quietHours.startHour);
  const endHour = clampHour(quiet.endHour, DEFAULT_SMART_PREFERENCES.quietHours.endHour);
  const minIntervalMinutes =
    typeof prefs.minIntervalMinutes === 'number' && prefs.minIntervalMinutes >= 0
      ? prefs.minIntervalMinutes
      : DEFAULT_SMART_PREFERENCES.minIntervalMinutes;

  return {
    enabled: typeof prefs.enabled === 'boolean' ? prefs.enabled : DEFAULT_SMART_PREFERENCES.enabled,
    events,
    channels,
    quietHours: {
      startHour,
      endHour,
      timeZone: typeof quiet.timeZone === 'string' && quiet.timeZone ? quiet.timeZone : 'UTC',
    },
    minIntervalMinutes,
  };
}

function clampHour(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const hour = Math.trunc(value);
  if (hour < 0 || hour > 23) return fallback;
  return hour;
}

/** True when `date` falls inside the quiet-hours window (in the given timezone). */
export function isWithinQuietHours(date: Date, quietHours: QuietHours): boolean {
  const { startHour, endHour } = quietHours;
  if (startHour === endHour) return false;
  const hour = hourInTimeZone(date, quietHours.timeZone ?? 'UTC');
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  // Window wraps midnight, e.g. 22 -> 7.
  return hour >= startHour || hour < endHour;
}

function hourInTimeZone(date: Date, timeZone: string): number {
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone,
    }).format(date);
    const parsed = Number.parseInt(formatted, 10);
    return Number.isNaN(parsed) ? date.getUTCHours() : parsed % 24;
  } catch {
    return date.getUTCHours();
  }
}

/**
 * Returns the earliest instant at or after `date` that is outside quiet hours.
 * When `date` is already allowed it is returned unchanged.
 */
export function nextAllowedDeliveryTime(date: Date, quietHours: QuietHours): Date {
  if (!isWithinQuietHours(date, quietHours)) return new Date(date.getTime());
  const { endHour } = quietHours;
  const candidate = new Date(date.getTime());
  // Advance in whole hours until we leave the quiet window (bounded to 24h).
  for (let i = 0; i < 24; i += 1) {
    candidate.setUTCMinutes(0, 0, 0);
    candidate.setUTCHours(candidate.getUTCHours() + 1);
    if (hourInTimeZone(candidate, quietHours.timeZone ?? 'UTC') === endHour) {
      return candidate;
    }
  }
  return candidate;
}

/** Whether a notification of `kind` should be delivered for these preferences. */
export function shouldDeliver(
  kind: SmartNotificationKind,
  prefs: SmartNotificationPreferences,
): boolean {
  if (!prefs.enabled) return false;
  if (!prefs.events[kind]) return false;
  return Object.values(prefs.channels).some(Boolean);
}

/**
 * Groups pending notifications per owner, drops those the owner opted out of,
 * and collapses each owner's remaining notifications into one batch.
 *
 * `now` is used for smart timing: a batch is scheduled at the next allowed
 * delivery instant, and never earlier than `minIntervalMinutes` after the
 * owner's `lastDeliveredAt`.
 */
export function buildNotificationBatches(
  pending: PendingNotification[],
  preferencesByOwner: Record<string, Partial<SmartNotificationPreferences> | undefined>,
  options: { now?: Date; lastDeliveredAt?: Record<string, string | undefined> } = {},
): BatchedNotification[] {
  const now = options.now ?? new Date();
  const lastDeliveredAt = options.lastDeliveredAt ?? {};
  const grouped = new Map<string, PendingNotification[]>();

  for (const notification of pending) {
    const prefs = normalizeSmartPreferences(preferencesByOwner[notification.owner]);
    if (!shouldDeliver(notification.kind, prefs)) continue;
    const list = grouped.get(notification.owner) ?? [];
    list.push(notification);
    grouped.set(notification.owner, list);
  }

  const batches: BatchedNotification[] = [];
  for (const [owner, items] of grouped) {
    const prefs = normalizeSmartPreferences(preferencesByOwner[owner]);
    items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    let deliverAt = nextAllowedDeliveryTime(now, prefs.quietHours);
    const last = lastDeliveredAt[owner];
    if (last && prefs.minIntervalMinutes > 0) {
      const earliest = new Date(new Date(last).getTime() + prefs.minIntervalMinutes * 60_000);
      if (earliest.getTime() > deliverAt.getTime()) {
        deliverAt = nextAllowedDeliveryTime(earliest, prefs.quietHours);
      }
    }

    batches.push({
      owner,
      items,
      title: batchTitle(items),
      body: batchBody(items),
      deliverAt: deliverAt.toISOString(),
    });
  }

  return batches;
}

function batchTitle(items: PendingNotification[]): string {
  if (items.length === 1) return items[0]!.title;
  return `${items.length} updates to your wills`;
}

function batchBody(items: PendingNotification[]): string {
  if (items.length === 1) return items[0]!.body;
  return items.map((item) => `• ${item.title}: ${item.body}`).join('\n');
}

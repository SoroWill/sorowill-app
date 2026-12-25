/**
 * App consistency (#1028): detects, repairs and verifies drift between the
 * browser-persisted app state (localStorage / cookies) and the app's own
 * invariants.
 *
 * Every check is a pure function over a snapshot of the persisted state, so
 * the same code runs in the browser and in tests. Repairs are idempotent:
 * running `repairConsistency` twice yields the same state as running it once.
 */
import { ADDRESS_BOOK_KEY, isBookAddress, MAX_ADDRESS_BOOK_ENTRIES } from '@/lib/addressBook';
import { ACTIVITY_LOG_KEY, ACTIVITY_LOG_LIMIT } from '@/lib/activityLog';
import { BENEFICIARY_WHITELIST_STORAGE_KEY, normalizeWhitelist } from '@/lib/beneficiaryWhitelist';
import { APP_CONTRACT_VERSION, MIGRATED_VERSION_KEY } from '@/lib/contractVersion';
import {
  DASHBOARD_FILTERS_KEY,
  DASHBOARD_TAB_KEY,
  DEFAULT_DASHBOARD_FILTERS,
  type DashboardFilterStatus,
} from '@/lib/dashboardTab';
import { DRAFT_STORAGE_KEY, isValidDraft } from '@/lib/draftValidation';
import { THEME_COOKIE, THEME_STORAGE_KEY, parseTheme } from '@/lib/theme';
import { CUSTOM_TEMPLATES_KEY, MAX_CUSTOM_TEMPLATES, validateTemplate } from '@/lib/willTemplates';

export type ConsistencySeverity = 'error' | 'warning';

export interface ConsistencyViolation {
  /** Stable identifier for the violated invariant. */
  code: string;
  /** The storage key (or cookie name) the violation lives in. */
  key: string;
  severity: ConsistencySeverity;
  message: string;
}

export interface ConsistencyReport {
  consistent: boolean;
  violations: ConsistencyViolation[];
}

/** A snapshot of the persisted state, injectable so checks stay pure and testable. */
export interface ConsistencySnapshot {
  storage: Record<string, string | null>;
  cookies: Record<string, string | null>;
}

const NETWORK_KEY = 'sorowill_network';
const SEARCH_HISTORY_KEY = 'search-history';
const MAX_SEARCH_HISTORY = 20;
const DASHBOARD_TABS = ['owned', 'inheriting', 'guardianship'] as const;
const DASHBOARD_STATUSES: readonly DashboardFilterStatus[] = ['all', 'active', 'pending', 'completed'];

function parseJson(raw: string | null): unknown {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the current browser state. Returns an empty snapshot outside the browser. */
export function readConsistencySnapshot(): ConsistencySnapshot {
  const storage: Record<string, string | null> = {};
  const cookies: Record<string, string | null> = {};
  if (typeof window === 'undefined') return { storage, cookies };

  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key !== null) storage[key] = window.localStorage.getItem(key);
    }
  } catch {
    // Storage unavailable (private mode): nothing to check.
  }

  const match = document.cookie.match(/(?:^|;\s*)theme=([^;]+)/);
  cookies[THEME_COOKIE] = match ? decodeURIComponent(match[1]) : null;
  return { storage, cookies };
}

/** Checks every persisted-state invariant and returns the violations found. */
export function checkConsistency(snapshot: ConsistencySnapshot): ConsistencyReport {
  const violations: ConsistencyViolation[] = [];
  const { storage, cookies } = snapshot;
  const add = (code: string, key: string, severity: ConsistencySeverity, message: string) =>
    violations.push({ code, key, severity, message });

  // Theme: localStorage and the cookie must agree and hold a valid value.
  const storedTheme = storage[THEME_STORAGE_KEY] ?? null;
  const cookieTheme = cookies[THEME_COOKIE] ?? null;
  if (storedTheme !== null && !parseTheme(storedTheme)) {
    add('theme.invalid-storage', THEME_STORAGE_KEY, 'error', 'Stored theme is not "light" or "dark".');
  }
  if (cookieTheme !== null && !parseTheme(cookieTheme)) {
    add('theme.invalid-cookie', THEME_COOKIE, 'error', 'Theme cookie is not "light" or "dark".');
  }
  if (parseTheme(storedTheme) && parseTheme(cookieTheme) && storedTheme !== cookieTheme) {
    add('theme.mismatch', THEME_STORAGE_KEY, 'warning', 'Theme cookie and localStorage disagree.');
  }

  // Network: only testnet/mainnet may be persisted.
  const network = storage[NETWORK_KEY] ?? null;
  if (network !== null && network !== 'testnet' && network !== 'mainnet') {
    add('network.invalid', NETWORK_KEY, 'error', 'Stored network is not "testnet" or "mainnet".');
  }

  // Dashboard tab and filters.
  const tab = storage[DASHBOARD_TAB_KEY] ?? null;
  if (tab !== null && !DASHBOARD_TABS.some((t) => t === tab)) {
    add('dashboard.tab-invalid', DASHBOARD_TAB_KEY, 'error', 'Stored dashboard tab is not a known tab.');
  }
  const filtersRaw = storage[DASHBOARD_FILTERS_KEY] ?? null;
  if (filtersRaw !== null) {
    const filters = parseJson(filtersRaw);
    if (
      !isRecord(filters) ||
      !DASHBOARD_STATUSES.some((s) => s === filters.status) ||
      typeof filters.search !== 'string'
    ) {
      add('dashboard.filters-invalid', DASHBOARD_FILTERS_KEY, 'error', 'Stored dashboard filters are malformed.');
    }
  }

  // New-will draft: must match the FormStateDraft shape.
  const draftRaw = storage[DRAFT_STORAGE_KEY] ?? null;
  if (draftRaw !== null && !isValidDraft(parseJson(draftRaw))) {
    add('draft.invalid', DRAFT_STORAGE_KEY, 'error', 'Stored will draft is malformed or out of range.');
  }

  // Search history: a bounded list of strings.
  const historyRaw = storage[SEARCH_HISTORY_KEY] ?? null;
  if (historyRaw !== null) {
    const history = parseJson(historyRaw);
    if (!Array.isArray(history) || !history.every((item) => typeof item === 'string')) {
      add('searchHistory.invalid', SEARCH_HISTORY_KEY, 'error', 'Search history is not a list of strings.');
    } else if (history.length > MAX_SEARCH_HISTORY) {
      add('searchHistory.overflow', SEARCH_HISTORY_KEY, 'warning', 'Search history exceeds its limit.');
    }
  }

  // Address book: valid entries, no duplicates, within the entry cap.
  const bookRaw = storage[ADDRESS_BOOK_KEY] ?? null;
  if (bookRaw !== null) {
    const book = parseJson(bookRaw);
    if (!Array.isArray(book)) {
      add('addressBook.invalid', ADDRESS_BOOK_KEY, 'error', 'Address book is not a list.');
    } else {
      const addresses = book
        .filter(isRecord)
        .map((entry) => (typeof entry.address === 'string' ? entry.address : ''));
      if (addresses.some((address) => !isBookAddress(address))) {
        add('addressBook.invalidEntry', ADDRESS_BOOK_KEY, 'error', 'Address book contains an invalid address.');
      }
      if (new Set(addresses).size !== addresses.length) {
        add('addressBook.duplicate', ADDRESS_BOOK_KEY, 'warning', 'Address book contains duplicate addresses.');
      }
      if (book.length > MAX_ADDRESS_BOOK_ENTRIES) {
        add('addressBook.overflow', ADDRESS_BOOK_KEY, 'warning', 'Address book exceeds its entry limit.');
      }
    }
  }

  // Activity log: bounded list of well-formed entries.
  const logRaw = storage[ACTIVITY_LOG_KEY] ?? null;
  if (logRaw !== null) {
    const log = parseJson(logRaw);
    if (!Array.isArray(log)) {
      add('activityLog.invalid', ACTIVITY_LOG_KEY, 'error', 'Activity log is not a list.');
    } else if (log.length > ACTIVITY_LOG_LIMIT) {
      add('activityLog.overflow', ACTIVITY_LOG_KEY, 'warning', 'Activity log exceeds its entry limit.');
    }
  }

  // Beneficiary whitelist: normalized, duplicate-free addresses.
  const whitelistRaw = storage[BENEFICIARY_WHITELIST_STORAGE_KEY] ?? null;
  if (whitelistRaw !== null) {
    const whitelist = parseJson(whitelistRaw);
    if (!Array.isArray(whitelist) || !whitelist.every((entry) => typeof entry === 'string')) {
      add('whitelist.invalid', BENEFICIARY_WHITELIST_STORAGE_KEY, 'error', 'Whitelist is not a list of strings.');
    } else if (normalizeWhitelist(whitelist).length !== whitelist.length) {
      add('whitelist.duplicate', BENEFICIARY_WHITELIST_STORAGE_KEY, 'warning', 'Whitelist has duplicates or blanks.');
    }
  }

  // Custom will templates: valid, within the cap.
  const templatesRaw = storage[CUSTOM_TEMPLATES_KEY] ?? null;
  if (templatesRaw !== null) {
    const templates = parseJson(templatesRaw);
    if (!Array.isArray(templates)) {
      add('templates.invalid', CUSTOM_TEMPLATES_KEY, 'error', 'Custom templates are not a list.');
    } else {
      const invalid = templates.some(
        (t) =>
          !isRecord(t) ||
          typeof t.name !== 'string' ||
          typeof t.shares !== 'object' ||
          validateTemplate(t as Parameters<typeof validateTemplate>[0]).length > 0,
      );
      if (invalid) {
        add('templates.invalidEntry', CUSTOM_TEMPLATES_KEY, 'error', 'A custom template is malformed.');
      }
      if (templates.length > MAX_CUSTOM_TEMPLATES) {
        add('templates.overflow', CUSTOM_TEMPLATES_KEY, 'warning', 'Custom templates exceed their limit.');
      }
    }
  }

  // Contract version: a positive integer no newer than the app build.
  const versionRaw = storage[MIGRATED_VERSION_KEY] ?? null;
  if (versionRaw !== null) {
    const version = Number(versionRaw);
    if (!Number.isInteger(version) || version <= 0 || version > APP_CONTRACT_VERSION) {
      add('contractVersion.invalid', MIGRATED_VERSION_KEY, 'error', 'Stored contract version is out of range.');
    }
  }

  return { consistent: violations.length === 0, violations };
}

/** True when the persisted state satisfies every invariant. */
export function verifyConsistency(snapshot: ConsistencySnapshot = readConsistencySnapshot()): boolean {
  return checkConsistency(snapshot).consistent;
}

function repairStorage(storage: Record<string, string | null>): Record<string, string | null> {
  const next: Record<string, string | null> = { ...storage };

  // Theme: drop invalid values; align localStorage with the cookie when both are valid.
  const storedTheme = parseTheme(next[THEME_STORAGE_KEY]);
  const cookieTheme = parseTheme(next[THEME_COOKIE]);
  if (next[THEME_STORAGE_KEY] !== null && !storedTheme) next[THEME_STORAGE_KEY] = null;
  if (cookieTheme && storedTheme !== cookieTheme) next[THEME_STORAGE_KEY] = cookieTheme;

  // Network: drop invalid values so the deployment default applies.
  const network = next[NETWORK_KEY];
  if (network !== null && network !== undefined && network !== 'testnet' && network !== 'mainnet') {
    next[NETWORK_KEY] = null;
  }

  // Dashboard tab / filters: reset to defaults.
  const tab = next[DASHBOARD_TAB_KEY];
  if (tab !== null && tab !== undefined && !DASHBOARD_TABS.some((t) => t === tab)) {
    next[DASHBOARD_TAB_KEY] = null;
  }
  const filtersRaw = next[DASHBOARD_FILTERS_KEY];
  if (filtersRaw !== null && filtersRaw !== undefined) {
    const filters = parseJson(filtersRaw);
    if (
      !isRecord(filters) ||
      !DASHBOARD_STATUSES.some((s) => s === filters.status) ||
      typeof filters.search !== 'string'
    ) {
      next[DASHBOARD_FILTERS_KEY] = JSON.stringify(DEFAULT_DASHBOARD_FILTERS);
    }
  }

  // Draft: drop malformed drafts (the form restarts cleanly).
  const draftRaw = next[DRAFT_STORAGE_KEY];
  if (draftRaw !== null && draftRaw !== undefined && !isValidDraft(parseJson(draftRaw))) {
    next[DRAFT_STORAGE_KEY] = null;
  }

  // Search history: keep strings, dedupe, cap.
  const historyRaw = next[SEARCH_HISTORY_KEY];
  if (historyRaw !== null && historyRaw !== undefined) {
    const history = parseJson(historyRaw);
    if (!Array.isArray(history)) {
      next[SEARCH_HISTORY_KEY] = null;
    } else {
      const cleaned = Array.from(
        new Set(history.filter((item): item is string => typeof item === 'string')),
      ).slice(0, MAX_SEARCH_HISTORY);
      next[SEARCH_HISTORY_KEY] = JSON.stringify(cleaned);
    }
  }

  // Address book: drop invalid entries, dedupe by address, cap.
  const bookRaw = next[ADDRESS_BOOK_KEY];
  if (bookRaw !== null && bookRaw !== undefined) {
    const book = parseJson(bookRaw);
    if (!Array.isArray(book)) {
      next[ADDRESS_BOOK_KEY] = null;
    } else {
      const seen = new Set<string>();
      const cleaned = book.filter((entry) => {
        if (!isRecord(entry) || typeof entry.address !== 'string' || !isBookAddress(entry.address)) return false;
        if (seen.has(entry.address)) return false;
        seen.add(entry.address);
        return true;
      });
      next[ADDRESS_BOOK_KEY] = JSON.stringify(cleaned.slice(0, MAX_ADDRESS_BOOK_ENTRIES));
    }
  }

  // Activity log: keep the newest entries within the cap.
  const logRaw = next[ACTIVITY_LOG_KEY];
  if (logRaw !== null && logRaw !== undefined) {
    const log = parseJson(logRaw);
    if (!Array.isArray(log)) {
      next[ACTIVITY_LOG_KEY] = null;
    } else if (log.length > ACTIVITY_LOG_LIMIT) {
      next[ACTIVITY_LOG_KEY] = JSON.stringify(log.slice(-ACTIVITY_LOG_LIMIT));
    }
  }

  // Whitelist: normalize (drops blanks and duplicates).
  const whitelistRaw = next[BENEFICIARY_WHITELIST_STORAGE_KEY];
  if (whitelistRaw !== null && whitelistRaw !== undefined) {
    const whitelist = parseJson(whitelistRaw);
    if (!Array.isArray(whitelist)) {
      next[BENEFICIARY_WHITELIST_STORAGE_KEY] = null;
    } else {
      const cleaned = normalizeWhitelist(
        whitelist.filter((entry): entry is string => typeof entry === 'string'),
      );
      next[BENEFICIARY_WHITELIST_STORAGE_KEY] = cleaned.length ? JSON.stringify(cleaned) : null;
    }
  }

  // Custom templates: drop malformed entries, cap.
  const templatesRaw = next[CUSTOM_TEMPLATES_KEY];
  if (templatesRaw !== null && templatesRaw !== undefined) {
    const templates = parseJson(templatesRaw);
    if (!Array.isArray(templates)) {
      next[CUSTOM_TEMPLATES_KEY] = null;
    } else {
      const cleaned = templates.filter(
        (t) =>
          isRecord(t) &&
          typeof t.name === 'string' &&
          typeof t.shares === 'object' &&
          validateTemplate(t as Parameters<typeof validateTemplate>[0]).length === 0,
      );
      next[CUSTOM_TEMPLATES_KEY] = JSON.stringify(cleaned.slice(0, MAX_CUSTOM_TEMPLATES));
    }
  }

  // Contract version: drop out-of-range values so the app version applies.
  const versionRaw = next[MIGRATED_VERSION_KEY];
  if (versionRaw !== null && versionRaw !== undefined) {
    const version = Number(versionRaw);
    if (!Number.isInteger(version) || version <= 0 || version > APP_CONTRACT_VERSION) {
      next[MIGRATED_VERSION_KEY] = null;
    }
  }

  return next;
}

/**
 * Repairs every persisted-state invariant violation in place and returns the
 * resulting report. A no-op outside the browser.
 */
export function repairConsistency(snapshot: ConsistencySnapshot = readConsistencySnapshot()): ConsistencyReport {
  const repaired = repairStorage(snapshot.storage);

  if (typeof window !== 'undefined') {
    try {
      for (const [key, value] of Object.entries(repaired)) {
        if (value === null) {
          if (snapshot.storage[key] !== null && snapshot.storage[key] !== undefined) {
            window.localStorage.removeItem(key);
          }
        } else if (value !== snapshot.storage[key]) {
          window.localStorage.setItem(key, value);
        }
      }
    } catch {
      // Storage unavailable (private mode): nothing to persist.
    }
  }

  return checkConsistency({ storage: repaired, cookies: snapshot.cookies });
}

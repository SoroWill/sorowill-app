'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { WillStatus, type Will } from '@sorowill/sdk';

import { safeGetPublicKey } from '@/lib/freighter';
import { getSoroWillClient, getWillsByGuardian } from '@/lib/sorowill';
import { formatError, formatLoadError, classifyCheckInError, formatCheckInError, isWillStatusChangedError } from '@/lib/errors';
import { withTimeout } from '@/lib/timeout';
import { getUserBalance } from '@/lib/balance';
import { exportFileName, exportWillsToCSV, exportWillsToJSON, exportWillToPdf } from '@/lib/willExport';
import {
  loadDashboardTab,
  saveDashboardTab,
  loadDashboardFilters,
  saveDashboardFilters,
  clearDashboardFilters,
  DEFAULT_DASHBOARD_FILTERS,
  type DashboardFilters,
} from '@/lib/dashboardTab';
import { nextCheckinDeadline, graceDeadline } from '@/lib/deadlines';
import { useToast } from '@/components/Toast';
import { useBatchTopUp } from '@/hooks/useBatchTopUp';
import { useKeyboardShortcuts } from '@/lib/useKeyboardShortcuts';
import { useRefreshOnVisible } from '@/lib/useRefreshOnVisible';
import { useAutoRefresh } from '@/lib/useAutoRefresh';
import { getCachedWills, isWillsCacheFresh, setCachedWills } from '@/lib/willsCache';
import {
  activityLogFileName,
  downloadActivityLog,
  exportActivityLogToCSV,
  exportActivityLogToJSON,
  getActivityLogForUser,
  logActivity,
} from '@/lib/activityLog';
import { TransactionHistory } from '@/components/TransactionHistory';
import { WillCard } from '@/components/WillCard';
import { CountdownTimer } from '@/components/CountdownTimer';
import { RateLimitStatusBadge } from '@/components/RateLimitStatusBadge';
import { NetworkStatusMonitor } from '@/components/NetworkStatusMonitor';
import { getRolesForAddress, hasPermission } from '@/lib/rbac';

// Only shown in multi-select mode, so it is loaded when first needed rather than with the page.
const BatchTopUpPanel = dynamic(() => import('@/components/BatchTopUpPanel').then((mod) => mod.BatchTopUpPanel));
const WillCalendar = dynamic(() => import('@/components/WillCalendar').then((mod) => mod.WillCalendar));

// TODO(#5): Add an activity feed (check-ins, top-ups, guardian votes) once
// @sorowill/sdk exposes an event subscription/query API — SoroWillClient
// currently only exposes will reads/writes, no event history.

/** Number of wills rendered per page; "Load more" advances the cursor by this much. */
const WILLS_PAGE_SIZE = 20;

type Tab = 'owned' | 'inheriting' | 'guardianship';

/** localStorage key tracking whether `guardian` has already voted on `willId` (#763). */
function guardianVoteStorageKey(willId: string, guardian: string): string {
  return `sorowill-guardian-voted-${willId}-${guardian}`;
}

/** Whether `guardian` has already cast their release vote for `willId` in this browser. */
function hasGuardianVoted(willId: string, guardian: string): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(guardianVoteStorageKey(willId, guardian)) === 'true';
}
type StatusFilter = 'all' | WillStatus;

const STATUS_FILTERS: StatusFilter[] = [
  'all',
  WillStatus.Active,
  WillStatus.Triggered,
  WillStatus.Released,
  WillStatus.Cancelled,
];

/** Maps the richer `StatusFilter` to the abstract vocabulary `dashboardTab.ts` persists. */
function toDashboardFilterStatus(filter: StatusFilter): DashboardFilters['status'] {
  switch (filter) {
    case 'all':
      return 'all';
    case WillStatus.Active:
      return 'active';
    case WillStatus.Triggered:
      return 'pending';
    case WillStatus.Released:
    case WillStatus.Cancelled:
      return 'completed';
  }
}

function fromDashboardFilterStatus(status: DashboardFilters['status']): StatusFilter {
  switch (status) {
    case 'all':
      return 'all';
    case 'active':
      return WillStatus.Active;
    case 'pending':
      return WillStatus.Triggered;
    case 'completed':
      return WillStatus.Released;
  }
}

function formatTimeAgo(date: Date): string {
  const now = new Date();
  const seconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function matchesSearch(will: Will, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  if (will.id.toLowerCase().includes(normalized)) {
    return true;
  }
  return will.beneficiaries.some((beneficiary) =>
    beneficiary.address.toLowerCase().includes(normalized)
  );
}

export function filterWills(wills: Will[], query: string, status: StatusFilter): Will[] {
  return wills.filter((will) => matchesSearch(will, query) && (status === 'all' || will.status === status));
}

function CardSkeleton() {
  return (
    <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 p-4">
      <div className="space-y-2">
        <div className="skeleton h-4 w-24" />
        <div className="skeleton h-3 w-40" />
      </div>
      <div className="skeleton h-8 w-20 rounded-full" />
    </div>
  );
}

function DashboardPageOld() {
  const toast = useToast();
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [checkedWallet, setCheckedWallet] = useState(false);
  const [tab, setTab] = useState<Tab>('owned');
  const [showCalendar, setShowCalendar] = useState(false);

  // Restore the last selected tab after mount (avoids an SSR hydration mismatch).
  useEffect(() => {
    setTab(loadDashboardTab());
  }, []);

  useEffect(() => {
    saveDashboardTab(tab);
  }, [tab]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Restore the last used filters after mount (avoids an SSR hydration mismatch).
  useEffect(() => {
    const filters = loadDashboardFilters();
    setSearch(filters.search);
    setStatusFilter(fromDashboardFilterStatus(filters.status));
  }, []);

  // Persist filter changes so they survive a refresh or a new session.
  useEffect(() => {
    const filters: DashboardFilters = { search, status: toDashboardFilterStatus(statusFilter) };
    saveDashboardFilters(filters);
  }, [search, statusFilter]);

  const handleClearFilters = useCallback(() => {
    clearDashboardFilters();
    setSearch(DEFAULT_DASHBOARD_FILTERS.search);
    setStatusFilter(fromDashboardFilterStatus(DEFAULT_DASHBOARD_FILTERS.status));
  }, []);
  const [ownedWills, setOwnedWills] = useState<Will[]>([]);
  const [inheritingWills, setInheritingWills] = useState<Will[]>([]);
  const [guardianWills, setGuardianWills] = useState<Will[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [guardianScanWarning, setGuardianScanWarning] = useState(false);
  const [lastFetchTime, setLastFetchTime] = useState<Date>(new Date());
  const [isRefreshing, setIsRefreshing] = useState(false);
  // Cursor into the filtered list: only the first `visibleCount` wills are rendered.
  const [visibleCount, setVisibleCount] = useState(WILLS_PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(WILLS_PAGE_SIZE);
  }, [tab, search, statusFilter]);

  const [refreshDurationMs, setRefreshDurationMs] = useState<number | null>(null);
  const [isStale, setIsStale] = useState(false);
  const [networkChangedTo, setNetworkChangedTo] = useState<string | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const [walletBalance, setWalletBalance] = useState<string | null>(null);

  useEffect(() => {
    if (!publicKey) return;
    let cancelled = false;
    void getUserBalance(publicKey).then((b) => {
      if (!cancelled) setWalletBalance(b);
    });
    return () => {
      cancelled = true;
    };
  }, [publicKey]);
  const batchTopUp = useBatchTopUp(walletBalance);

  // Each loadWills call owns an AbortController; starting a new load or
  // unmounting aborts the previous one so stale results never hit state.
  const loadControllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => loadControllerRef.current?.abort(), []);

  const handleShortcutNewWill = useCallback(() => router.push('/will/new'), [router]);
  const handleShortcutSearch = useCallback(() => searchInputRef.current?.focus(), []);
  const handleShortcutHelp = useCallback(() => setShowShortcutsHelp((prev) => !prev), []);

  useKeyboardShortcuts({
    onNewWill: handleShortcutNewWill,
    onSearch: handleShortcutSearch,
    onHelp: handleShortcutHelp,
  });

  // `force` skips the 60s cache (check-ins, retries). Otherwise cached wills are shown at once
  // and refetched in the background when they are older than the cache TTL (#811).
  const loadWills = useCallback(async (owner: string, force = false) => {
    const cached = force ? undefined : getCachedWills(owner);
    if (cached) {
      setOwnedWills(cached.owned);
      setInheritingWills(cached.inheriting);
      setGuardianWills(cached.guardian);
      setGuardianScanWarning(cached.guardianHasErrors);
      setLastFetchTime(new Date(cached.fetchedAt));
      setLoading(false);
      if (isWillsCacheFresh(cached)) {
        setIsStale(false);
        return;
      }
      setIsStale(true);
    }

    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    const { signal } = controller;

    if (!cached) setLoading(true);
    setError(null);
    try {
      let client;
      try {
        client = getSoroWillClient();
      } catch (initError) {
        const errorMsg = initError instanceof Error ? initError.message : String(initError);
        console.error('[Dashboard] Client init error:', errorMsg);
        throw new Error(`Failed to initialize Soroban client: ${errorMsg}`);
      }

      console.log('[Dashboard] Client initialized, fetching wills for:', owner);
      const [owned, inheriting, guardian] = await Promise.all([
        client.getWillsByOwner(owner),
        client.getWillsByBeneficiary(owner),
        getWillsByGuardian(owner, undefined, signal),
      ]);

      if (signal.aborted) {
        return;
      }

      console.log('[Dashboard] Wills loaded:', { owned: owned.length, inheriting: inheriting.length, guardian: guardian.wills.length });
      setOwnedWills(owned);
      setInheritingWills(inheriting);
      setGuardianWills(guardian.wills);
      setGuardianScanWarning(guardian.hasErrors);
      setLastFetchTime(new Date());
      setIsStale(false);
      setCachedWills(owner, {
        owned,
        inheriting,
        guardian: guardian.wills,
        guardianHasErrors: guardian.hasErrors,
      });
      logActivity('wills-loaded', owner, 'Loaded wills from the network', {
        owned: owned.length,
        inheriting: inheriting.length,
        guardian: guardian.wills.length,
      });
    } catch (err) {
      if (signal.aborted) {
        return;
      }
      setIsStale(false);
      console.error('[Dashboard] Failed to load wills:', err);
      setError(formatLoadError(err));
    } finally {
      if (!signal.aborted) {
        setLoading(false);
      }
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null;
      }
    }
  }, []);

  const handleRetry = useCallback(() => {
    if (publicKey) {
      void loadWills(publicKey, true);
    }
  }, [publicKey, loadWills]);

  // `silent` is used by the 60s auto-refresh: no success toast, no error banner and no
  // cross-tab broadcast, so a background refresh never interrupts the user (#806).
  const runRefresh = useCallback(async (silent: boolean) => {
    if (!publicKey) return;
    const startedAt = Date.now();
    setIsRefreshing(true);
    setRefreshDurationMs(null);
    try {
      let client;
      try {
        client = getSoroWillClient();
      } catch (initError) {
        setIsRefreshing(false);
        if (!silent) {
          setError(`Failed to initialize Soroban client: ${initError instanceof Error ? initError.message : String(initError)}`);
        }
        return;
      }
      const [owned, inheriting, guardian] = await Promise.all([
        withTimeout(client.getWillsByOwner(publicKey), undefined, 'Loading owned wills'),
        withTimeout(client.getWillsByBeneficiary(publicKey), undefined, 'Loading inherited wills'),
        withTimeout(getWillsByGuardian(publicKey), undefined, 'Loading guardian wills'),
      ]);
      setOwnedWills(owned);
      setInheritingWills(inheriting);
      setGuardianWills(guardian.wills);
      setGuardianScanWarning(guardian.hasErrors);
      setLastFetchTime(new Date());
      setIsStale(false);
      setCachedWills(publicKey, {
        owned,
        inheriting,
        guardian: guardian.wills,
        guardianHasErrors: guardian.hasErrors,
      });
      setError(null);
      if (!silent) {
        channelRef.current?.postMessage({ type: 'wills-changed' });
        toast.success('Data refreshed');
        logActivity('wills-refreshed', publicKey, 'Refreshed wills from the network', {
          owned: owned.length,
          inheriting: inheriting.length,
          guardian: guardian.wills.length,
        });
      }
    } catch (err) {
      console.error('[Dashboard] Failed to refresh wills:', err);
      if (!silent) {
        const message = formatError(err);
        setError(message);
        toast.error(message);
      }
    } finally {
      setRefreshDurationMs(Date.now() - startedAt);
      setIsRefreshing(false);
    }
  }, [publicKey, toast]);

  const handleManualRefresh = useCallback(() => runRefresh(false), [runRefresh]);

  // Refresh every 60s while the tab is visible, unless a load, refresh or check-in is already running.
  const handleAutoRefresh = useCallback(() => {
    if (loading || isRefreshing || checkingInId !== null) return;
    void runRefresh(true);
  }, [loading, isRefreshing, checkingInId, runRefresh]);
  useAutoRefresh(handleAutoRefresh, Boolean(publicKey));

  // Re-render every 30s so "Last updated 2m ago" keeps counting between refreshes.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setClockTick((tick) => tick + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void safeGetPublicKey().then((key) => {
      if (controller.signal.aborted) {
        return;
      }
      setPublicKey(key);
      setCheckedWallet(true);
      if (key) {
        logActivity('wallet-connected', key, 'Wallet connected to the dashboard');
      }
      // If no wallet is connected there is nothing to load — stop the spinner.
      if (!key) {
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (publicKey) {
      void loadWills(publicKey);
    }
  }, [publicKey, loadWills]);

  // Re-fetch when returning to the tab or via back/forward navigation so
  // cached component state never shows stale wills.
  const refreshOnVisible = useCallback(() => {
    if (publicKey) void loadWills(publicKey);
  }, [publicKey, loadWills]);
  useRefreshOnVisible(refreshOnVisible, Boolean(publicKey));

  // Stable identity so memoized WillCards don't re-render on every dashboard render.
  const handleCheckIn = useCallback(async (willId: string) => {
    setCheckingInId(willId);
    try {
      await getSoroWillClient().checkIn(willId);
      // Optimistic update so the card doesn't show the old check-in time while
      // the server refetch below is in flight; the refetch then overwrites it
      // with the authoritative on-chain value.
      const now = new Date();
      setOwnedWills((prev) =>
        prev.map((w) => (w.id === willId ? { ...w, lastCheckin: now } : w)),
      );
      setLastFetchTime(now);
      if (publicKey) {
        await loadWills(publicKey, true);
      }
      channelRef.current?.postMessage({ type: 'wills-changed' });
      toast.success('Check-in successful');
      logActivity('check-in', publicKey, `Checked in to will #${willId}`, { willId });
    } catch (err) {
      const kind = classifyCheckInError(err);
      console.error(`[Dashboard] Check-in failed (${kind}):`, err);

      if (kind === 'status-changed' || isWillStatusChangedError(err)) {
        // The will's status changed server-side (e.g. it was released) between
        // load and this check-in attempt. Surface a specific message and
        // refetch so the dashboard reflects the authoritative status.
        const displayMessage = formatCheckInError(err);
        setError(displayMessage);
        toast.error(displayMessage);
        if (publicKey) {
          await loadWills(publicKey, true);
        }
        channelRef.current?.postMessage({ type: 'wills-changed' });
      } else {
        const displayMessage = formatCheckInError(err);
        setError(displayMessage);
        toast.error(displayMessage);
      }
    } finally {
      setCheckingInId(null);
    }
  }, [publicKey, loadWills, toast]);

  // Role-based access control: the roles this wallet holds across its wills.
  const roles = useMemo(
    () => getRolesForAddress(publicKey, [...ownedWills, ...inheritingWills, ...guardianWills]),
    [publicKey, ownedWills, inheritingWills, guardianWills],
  );
  const canCreateWill = hasPermission(roles, 'will:create');
  const canCheckIn = hasPermission(roles, 'will:check-in');

  const baseList = useMemo(
    () => (tab === 'owned' ? ownedWills : tab === 'inheriting' ? inheritingWills : guardianWills),
    [guardianWills, inheritingWills, ownedWills, tab],
  );

  // Only recompute when the list or filters change, not on unrelated state updates.
  const activeList = useMemo(
    () => filterWills(baseList, search, statusFilter),
    [baseList, search, statusFilter],
  );

  const visibleWills = useMemo(
    () => activeList.slice(0, visibleCount),
    [activeList, visibleCount],
  );

  const hasMoreWills = useMemo(
    () => activeList.length > visibleCount,
    [activeList, visibleCount],
  );

  const handleExportCSV = useCallback(() => {
    try {
      const csv = exportWillsToCSV(activeList);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `sorowill-wills-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      logActivity('will-exported', publicKey, 'Exported wills as CSV', {
        format: 'csv',
        count: activeList.length,
      });
    } catch (error) {
      toast.error(`CSV export failed: ${formatError(error)}`);
    }
  }, [activeList, publicKey, toast]);

  const handleExportJSON = useCallback(() => {
    try {
      const json = exportWillsToJSON(activeList);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = exportFileName('json');
      link.click();
      URL.revokeObjectURL(url);
      logActivity('will-exported', publicKey, 'Exported wills as JSON', {
        format: 'json',
        count: activeList.length,
      });
    } catch (error) {
      toast.error(`JSON export failed: ${formatError(error)}`);
    }
  }, [activeList, publicKey, toast]);

  // #894: download this wallet's activity log as JSON or CSV.
  const handleDownloadActivityLog = useCallback(
    (format: 'csv' | 'json') => {
      try {
        const entries = getActivityLogForUser(publicKey);
        const content =
          format === 'csv' ? exportActivityLogToCSV(entries) : exportActivityLogToJSON(entries);
        downloadActivityLog(
          content,
          activityLogFileName(format),
          format === 'csv' ? 'text/csv' : 'application/json',
        );
        logActivity('activity-log-downloaded', publicKey, `Downloaded the activity log as ${format.toUpperCase()}`, {
          format,
          count: entries.length,
        });
      } catch (error) {
        toast.error(`Activity log download failed: ${formatError(error)}`);
      }
    },
    [publicKey, toast],
  );

  const handleExportPDF = useCallback(() => {
    if (activeList.length === 0) return;
    try {
      // Export each will as an individual signed PDF package (JSON envelope).
      activeList.forEach((will) => {
        const pkg = exportWillToPdf(will);
        const blob = new Blob([JSON.stringify(pkg, null, 2)], {
          type: 'application/json;charset=utf-8;',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `sorowill-${will.id}-signed.pdf.json`;
        link.click();
        URL.revokeObjectURL(url);
      });
      toast.success(`PDF export complete (${activeList.length} will${activeList.length === 1 ? '' : 's'})`);
    } catch (error) {
      toast.error(`PDF export failed: ${formatError(error)}`);
    }
  }, [activeList, toast]);

  const isFiltering = search.trim() !== '' || statusFilter !== 'all';

  // #785: expiration countdown for the soonest-expiring active owned will.
  const nextDeadlineWill = useMemo(() => {
    let soonest: { will: Will; deadline: Date } | null = null;
    for (const will of ownedWills) {
      if (will.status !== WillStatus.Active) continue;
      const deadline = nextCheckinDeadline(will);
      if (!deadline) continue;
      if (!soonest || deadline.getTime() < soonest.deadline.getTime()) {
        soonest = { will, deadline };
      }
    }
    return soonest;
  }, [ownedWills]);

  const nextDeadlineGrace = useMemo(
    () => (nextDeadlineWill ? graceDeadline(nextDeadlineWill.will) : null),
    [nextDeadlineWill],
  );

  const daysUntilNextDeadline = useMemo(() => {
    if (!nextDeadlineWill) return null;
    return (nextDeadlineWill.deadline.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
  }, [nextDeadlineWill]);

  const showDeadlineWarning =
    daysUntilNextDeadline !== null && daysUntilNextDeadline < 7;

  if (checkedWallet && !publicKey) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 p-8 text-center">
        <h1 className="text-xl font-semibold text-will-light">Connect your wallet</h1>
        <p className="mt-2 text-sm text-will-light/60">
          Connect Freighter to see the wills you own and the ones you&apos;re a beneficiary or guardian of.
        </p>
      </div>
    );
  }

  // getWillsByGuardian returns every will the address is listed on, including
  // Cancelled/Released ones. Only wills still in force (Active or in their
  // grace period) represent a live guardian responsibility.
  const activeGuardianWills = useMemo(
    () => guardianWills.filter(
      (will) => will.status === WillStatus.Active || will.status === WillStatus.Triggered,
    ),
    [guardianWills],
  );

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, tabName: Tab) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      // Simple toggle navigation for keyboard accessibility
      const newTab =
        tabName === 'owned'
          ? 'inheriting'
          : tabName === 'inheriting'
            ? 'guardianship'
            : 'owned';
      setTab(newTab);
      batchTopUp.reset();
    }
  };
  return (
    <div className="space-y-6">
      {/* #896: Network status, gas price trend and transaction speed */}
      <NetworkStatusMonitor />

      {/* Top Guardian Alert */}
      {activeGuardianWills.length > 0 && (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-4 text-emerald-300 text-sm flex justify-between items-center">
          <span>
            ℹ️ You are a designated guardian on{' '}
            <strong className="underline">{activeGuardianWills.length} active will(s)</strong>.
          </span>
          <button
            onClick={() => {
              setTab('guardianship');
              batchTopUp.reset();
            }}
            className="text-xs font-semibold bg-emerald-500 text-white rounded-full px-3 py-1 hover:bg-emerald-500/80 transition"
          >
            View Role
          </button>
        </div>
      )}

      {networkChangedTo && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-amber-300 text-sm"
        >
          <span>
            Wallet network changed to <strong>{networkChangedTo}</strong>. Will IDs are network-specific, so your
            wills were reloaded.
          </span>
          <button
            type="button"
            onClick={() => setNetworkChangedTo(null)}
            className="text-xs font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {guardianScanWarning && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-4 text-amber-300 text-sm">
          ⚠️ Some guardianship data could not be loaded due to a network error. Your guardian list above may be
          incomplete — try refreshing.
        </div>
      )}

      {/* #785: Expiration countdown for the soonest-expiring active will */}
      {nextDeadlineWill && (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs uppercase tracking-wide text-will-light/50">
                Will #{nextDeadlineWill.will.id}
              </p>
              <p className="text-sm font-semibold text-will-light">Next check-in due</p>
            </div>
            <CountdownTimer deadline={nextDeadlineWill.deadline} />
          </div>
          {nextDeadlineGrace && (
            <div className="mt-3 flex flex-col gap-3 border-t border-white/10 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm font-semibold text-will-light">Grace period ends</p>
              <CountdownTimer deadline={nextDeadlineGrace} />
            </div>
          )}
        </div>
      )}

      {showDeadlineWarning && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-amber-300 text-sm"
        >
          ⚠️ Your will #{nextDeadlineWill?.will.id} expires in less than 7 days. Check in soon to keep it active.
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-2xl font-bold text-will-light">Dashboard</h1>
        <div className="flex w-full items-center gap-3 sm:w-auto">
          {tab === 'owned' && ownedWills.length > 0 && (
            <button
              type="button"
              onClick={() => {
                batchTopUp.toggleMode();
              }}
              className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                batchTopUp.isMultiSelectMode
                  ? 'bg-amber-500/20 border border-amber-500/50 text-amber-300'
                  : 'border border-white/20 text-will-light/80 hover:border-white/40'
              }`}
            >
              {batchTopUp.isMultiSelectMode ? 'Cancel Multi-select' : 'Multi-select Mode'}
            </button>
          )}
          {tab === 'owned' && ownedWills.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCalendar((current) => !current)}
              aria-pressed={showCalendar}
              className="rounded-full border border-white/20 px-4 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light"
            >
              {showCalendar ? 'Hide Calendar' : 'Calendar'}
            </button>
          )}
          {tab === 'owned' && ownedWills.length > 0 && (
            <button
              type="button"
              onClick={handleExportCSV}
              className="rounded-full border border-white/20 px-4 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light"
            >
              Export CSV ({activeList.length})
            </button>
          )}
          {tab === 'owned' && ownedWills.length > 0 && (
            <button
              type="button"
              onClick={handleExportJSON}
              className="rounded-full border border-white/20 px-4 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light"
            >
              Export JSON ({activeList.length})
            </button>
          )}
          {tab === 'owned' && ownedWills.length > 0 && (
            <button
              type="button"
              onClick={handleExportPDF}
              className="rounded-full border border-white/20 px-4 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light"
            >
              Export PDF ({activeList.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => handleDownloadActivityLog('json')}
            className="rounded-full border border-white/20 px-4 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light"
            title="Download your activity log as JSON"
          >
            Activity log (JSON)
          </button>
          <button
            type="button"
            onClick={() => handleDownloadActivityLog('csv')}
            className="rounded-full border border-white/20 px-4 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light"
            title="Download your activity log as CSV"
          >
            Activity log (CSV)
          </button>
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing || loading}
            aria-busy={isRefreshing}
            className="inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light disabled:cursor-not-allowed disabled:opacity-60"
            title="Refresh data"
          >
            {isRefreshing && (
              <span
                className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent"
                aria-hidden="true"
              />
            )}
            {isRefreshing ? 'Refreshing…' : '↻ Refresh'}
          </button>
          {canCreateWill && (
            <Link
              href="/will/new"
              className="rounded-full bg-will-purple px-4 py-2 text-center text-sm font-medium text-white transition hover:bg-will-purple/90"
            >
              + New Will
            </Link>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-will-light/60">
        <div className="flex items-center gap-2">
          <span>Last updated {formatTimeAgo(lastFetchTime)}</span>
          {!isRefreshing && refreshDurationMs !== null && refreshDurationMs > 2000 && (
            <span>· Refreshed in {(refreshDurationMs / 1000).toFixed(1)}s</span>
          )}
          {isStale && (
            <span className="text-amber-300" role="status">
              · Syncing latest changes…
            </span>
          )}
        </div>
        <RateLimitStatusBadge />
      </div>

      {/* Tabs */}
      <div className="flex gap-1 rounded-full border border-white/10 bg-white/5 p-1" role="tablist">
        <button
          type="button"
          onClick={() => {
            setTab('owned');
            batchTopUp.reset();
          }}
          onKeyDown={(e) => handleTabKeyDown(e, 'owned')}
          role="tab"
          aria-selected={tab === 'owned'}
          aria-controls="tab-panel"
          className={`flex-1 rounded-full px-4 py-2 text-sm font-medium transition ${
            tab === 'owned'
              ? 'bg-will-purple text-white'
              : 'text-will-light/60 hover:text-will-light'
          }`}
        >
          My Wills
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('inheriting');
            batchTopUp.reset();
          }}
          onKeyDown={(e) => handleTabKeyDown(e, 'inheriting')}
          role="tab"
          aria-selected={tab === 'inheriting'}
          aria-controls="tab-panel"
          className={`flex-1 rounded-full px-4 py-2 text-sm font-medium transition ${
            tab === 'inheriting'
              ? 'bg-will-purple text-white'
              : 'text-will-light/60 hover:text-will-light'
          }`}
        >
          Inheriting
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('guardianship');
            batchTopUp.reset();
          }}
          onKeyDown={(e) => handleTabKeyDown(e, 'guardianship')}
          role="tab"
          aria-selected={tab === 'guardianship'}
          aria-controls="guardianship-panel"
          className={`flex-1 rounded-full px-4 py-2 text-sm font-medium transition ${
            tab === 'guardianship'
              ? 'bg-will-purple text-white'
              : 'text-will-light/60 hover:text-will-light'
          }`}
        >
          Guardianship ({guardianWills.length})
        </button>
      </div>

      {/* Search & Filter */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          ref={searchInputRef}
          type="text"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by will ID or beneficiary address"
          className="flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-will-light placeholder:text-will-light/40 focus:border-will-purple focus:outline-none"
        />
        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
          className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-will-light focus:border-will-purple focus:outline-none"
        >
          {STATUS_FILTERS.map((status) => (
            <option key={status} value={status} className="bg-will-dark">
              {status === 'all' ? 'All statuses' : status}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={handleClearFilters}
          disabled={!isFiltering}
          aria-label="Clear filters"
          className="rounded-lg border border-white/10 px-3 py-2 text-sm text-will-light/80 transition hover:border-white/40 hover:text-will-light disabled:cursor-not-allowed disabled:opacity-50"
        >
          Clear filters
        </button>
      </div>

      {showShortcutsHelp ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-will-light/70"
        >
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">n</kbd> New will</span>
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">/</kbd> Search</span>
          <span><kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">?</kbd> Toggle this help</span>
          <button
            type="button"
            onClick={() => setShowShortcutsHelp(false)}
            className="ml-auto text-will-light/50 hover:text-will-light"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {error ? (
        <div
          className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 flex items-start justify-between gap-3"
          role="alert"
        >
          <div>
            <p className="text-sm font-semibold text-red-300">
              Could not load your dashboard — check your connection
            </p>
            <p className="mt-1 text-xs text-red-300/70">{error}</p>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="shrink-0 rounded-full border border-red-400/50 px-3 py-1 text-xs font-medium text-red-300 transition hover:bg-red-400/10"
          >
            Try again
          </button>
        </div>
      ) : null}

      {tab === 'owned' && showCalendar && ownedWills.length > 0 && <WillCalendar wills={ownedWills} />}

      {tab === 'owned' && batchTopUp.isMultiSelectMode && batchTopUp.selectedWillIds.length > 0 && (
        <BatchTopUpPanel
          amounts={batchTopUp.amounts}
          exceedsBalance={batchTopUp.exceedsBalance}
          invalidWillIds={batchTopUp.invalidWillIds}
          isSubmitting={batchTopUp.isSubmitting}
          onAmountChange={batchTopUp.setAmount}
          onCancel={batchTopUp.cancel}
          startedAt={batchTopUp.startedAt}
          onSubmit={() => {
            if (batchTopUp.exceedsBalance) {
              toast.error('Total top-up amount exceeds your available balance.');
              return;
            }
            if (batchTopUp.invalidWillIds.length > 0) {
              toast.error(
                `Fix ${batchTopUp.invalidWillIds.length} invalid amount${batchTopUp.invalidWillIds.length === 1 ? '' : 's'} before submitting — no top-ups were sent.`,
              );
              return;
            }
            void batchTopUp.submit(async () => {
              if (publicKey) await loadWills(publicKey);
            });
          }}
          results={batchTopUp.results}
          selectedWillIds={batchTopUp.selectedWillIds}
          total={batchTopUp.total}
          walletBalance={walletBalance}
          wills={ownedWills}
        />
      )}

      {/* Main Content Pane */}
      <div id={`${tab}-panel`} role="tabpanel">
        {loading ? (
          <div className="space-y-3">
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : activeList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/20 bg-white/5 p-8 text-center">
            <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
              <span className="text-lg">
                {tab === 'owned' ? '📝' : tab === 'inheriting' ? '👥' : '🛡️'}
              </span>
            </div>
            <h3 className="font-semibold text-will-light">
              {isFiltering
                ? 'No matching wills'
                : tab === 'owned'
                  ? 'No wills yet'
                  : tab === 'inheriting'
                    ? 'Not a beneficiary yet'
                    : 'No guardianship roles'}
            </h3>
            <p className="mt-1 text-sm text-will-light/60">
              {isFiltering
                ? 'No wills match your search or filter.'
                : tab === 'owned'
                  ? "You haven't created any wills. Start protecting your crypto legacy today."
                  : tab === 'inheriting'
                    ? "No one has named you as a beneficiary yet."
                    : "You are not designated as a guardian for any wills."}
            </p>
            {tab === 'owned' && !isFiltering && (
              <Link
                href="/will/new"
                className="mt-4 inline-block rounded-full bg-will-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-will-purple/90"
              >
                Create your first will
              </Link>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {visibleWills.map((will) => (
              <div key={will.id} className="flex items-center gap-3">
                {tab === 'owned' && batchTopUp.isMultiSelectMode && (
                  <input
                    type="checkbox"
                    checked={batchTopUp.selectedWillIds.includes(will.id)}
                    onChange={() => batchTopUp.select(will.id)}
                    className="h-5 w-5 rounded border-white/10 bg-white/5 text-will-purple focus:ring-will-purple accent-will-purple cursor-pointer"
                  />
                )}
                <div className="flex-1">
                  <WillCard
                    will={will}
                    onCheckIn={tab === 'owned' && canCheckIn ? handleCheckIn : undefined}
                    checkingIn={checkingInId === will.id}
                    actionsDisabled={isRefreshing}
                    connectedAddress={publicKey}
                    showEntitledShare={tab === 'inheriting'}
                    searchQuery={search}
                    hasVoted={
                      tab === 'guardianship' && publicKey ? hasGuardianVoted(will.id, publicKey) : false
                    }
                  />
                </div>
              </div>
            ))}
            {hasMoreWills && (
              <button
                type="button"
                onClick={() => setVisibleCount((count) => count + WILLS_PAGE_SIZE)}
                className="w-full rounded-lg border border-white/10 py-2 text-sm text-will-light/70 transition hover:border-will-purple hover:text-will-light"
              >
                Load more ({visibleWills.length} of {activeList.length})
              </button>
            )}
          </div>
        )}
      </div>

      {/* #891: searchable on-chain transaction history for the connected wallet. */}
      {publicKey ? <TransactionHistory account={publicKey} /> : null}
    </div>
  );
}

export default DashboardPageOld;

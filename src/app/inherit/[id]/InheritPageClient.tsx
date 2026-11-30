'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { calculateShares, formatUSDC, WillStatus, type Will } from '@sorowill/sdk';

import { safeGetPublicKey, truncateAddress } from '@/lib/freighter';
import { getSoroWillClient, stellarExpertUrl } from '@/lib/sorowill';
import { formatError, formatLoadError, isWillNotFoundError } from '@/lib/errors';
import { graceDeadline } from '@/lib/deadlines';
import { serverNow, syncServerClock } from '@/lib/serverClock';
import { accountExists } from '@/lib/balance';
import { getSafeBalance } from '@/lib/tokenDecimals';
import { isValidStellarAddress } from '@/lib/guardianValidation';
import {
  type ClaimMode,
  type ClaimEntry,
  buildClaimEntries,
  applyBatchResult,
  applyIndividualResult,
} from '@/lib/claimBatch';
import { useToast } from '@/components/Toast';
import { StatusBanner } from '@/components/StatusBanner';
import { CopyAddress } from '@/components/CopyAddress';
import { BeneficiaryAccountCheck, BeneficiaryNotificationPrefs } from '@/components/BeneficiaryPanels';

function isValidWillId(id: string): boolean {
  return /^\d+$/.test(id);
}

export function claimIsAvailable(status: WillStatus, grace: Date | null, now: number): boolean {
  return status === WillStatus.Triggered && grace !== null && now >= grace.getTime();
}

/** Shown when the will owner is also a beneficiary and tries to claim their own will (#764). */
export const OWNER_CANNOT_CLAIM_ERROR =
  'You are the owner of this will and cannot claim your own inheritance, even as a beneficiary.';

/**
 * True when the connected wallet owns the will and is also listed as one of its
 * beneficiaries — the owner must never be able to release their own will (#764).
 */
export function isOwnerClaimingOwnWill(will: Will, publicKey: string | null): boolean {
  if (!publicKey) return false;
  if (will.owner !== publicKey) return false;
  return will.beneficiaries.some((b) => b.address === publicKey);
}

/** Address that released the will, when the SDK/contract exposes it. */
export function getClaimedBy(will: Will): string | null {
  const w = will as Will & { releasedBy?: string | null; claimedBy?: string | null };
  return w.releasedBy ?? w.claimedBy ?? null;
}

/**
 * Deduplicated will-fetch cache.
 *
 * Maps a willId to its in-flight promise so that concurrent calls for the
 * same id share a single RPC request. The entry is removed once the promise
 * settles so subsequent calls after an error or a data change start fresh.
 */
const inflightWillCache = new Map<string, Promise<Will>>();

export default function InheritPageClient({ id }: { id: string }) {
  const toast = useToast();
  const willId = id;

  const [will, setWill] = useState<Will | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  // The person must tick this, after the summary is on screen, before the claim button works (#831).
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [claimTxHash, setClaimTxHash] = useState<string | null>(null);
  const [claimMode, setClaimMode] = useState<ClaimMode>('atomic');
  const [claimEntries, setClaimEntries] = useState<ClaimEntry[]>([]);
  const [now, setNow] = useState(() => serverNow());

  const isMounted = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      // Abort any in-flight request on unmount.
      abortRef.current?.abort();
    };
  }, []);

  /**
   * Fetch the will, deduplicating concurrent calls for the same id.
   *
   * When an AbortSignal is provided and the request is aborted before it
   * resolves, the rejection is swallowed so it never reaches error state.
   */
  const fetchWill = useCallback(
    (signal?: AbortSignal): Promise<Will> => {
      const cached = inflightWillCache.get(willId);
      if (cached) {
        return cached;
      }

      const promise = getSoroWillClient()
        .getWill(willId)
        .then((fetched) => {
          inflightWillCache.delete(willId);
          return fetched;
        })
        .catch((err) => {
          inflightWillCache.delete(willId);
          throw err;
        });

      inflightWillCache.set(willId, promise);

      // If the caller provides a signal, race the promise against abort so
      // the caller can stop waiting without cancelling the underlying RPC
      // (the SDK does not accept an AbortSignal today).
      if (signal) {
        return new Promise<Will>((resolve, reject) => {
          const onAbort = () => {
            reject(new DOMException('Aborted', 'AbortError'));
          };
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
          promise.then(
            (value) => {
              signal.removeEventListener('abort', onAbort);
              resolve(value);
            },
            (err) => {
              signal.removeEventListener('abort', onAbort);
              reject(err);
            },
          );
        });
      }

      return promise;
    },
    [willId],
  );

  const refetch = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const fetched = await fetchWill(signal);
        if (!isMounted.current || signal?.aborted) {
          return;
        }
        setWill(fetched);
        setError(null);
        setNotFound(false);
      } catch (err) {
        if (!isMounted.current || signal?.aborted) {
          return;
        }
        // Swallow AbortError — it is an expected cancellation, not a failure.
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (isWillNotFoundError(err)) {
          setNotFound(true);
          setWill(null);
          return;
        }
        console.error('Failed to load inheritance will', err);
        setError(formatLoadError(err));
      } finally {
        if (isMounted.current && !signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [fetchWill],
  );

  useEffect(() => {
    void safeGetPublicKey().then((key) => {
      if (isMounted.current) {
        setPublicKey(key);
      }
    });
  }, []);

  useEffect(() => {
    if (!isValidWillId(willId)) {
      return;
    }
    // Cancel (ignore) the in-flight request when willId changes or on unmount
    // so stale responses never land in state.
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    void refetch(controller.signal);
    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch is derived solely from willId
  }, [willId]);

  useEffect(() => {
    if (!will || will.status !== WillStatus.Triggered) return;
    const deadline = graceDeadline(will);
    if (!deadline) return;
    let cancelled = false;
    setNow(serverNow());
    void syncServerClock().then(() => {
      if (!cancelled) setNow(serverNow());
    });
    const timer = window.setInterval(() => setNow(serverNow()), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [will]);

  // Quick client-side validation before hitting the RPC layer
  if (!isValidWillId(willId)) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-8 text-center">
        <h1 className="text-lg font-semibold text-red-300">Invalid will ID</h1>
        <p className="mt-2 text-sm text-red-300/70">
          &ldquo;{willId}&rdquo; is not a valid will identifier. Will IDs must be non-negative integers.
        </p>
      </div>
    );
  }

  async function handleClaim() {
    setClaiming(true);
    setError(null);
    const entries = buildClaimEntries(will!);
    setClaimEntries(entries);
    try {
      if (will && isOwnerClaimingOwnWill(will, publicKey)) {
        throw new Error(OWNER_CANNOT_CLAIM_ERROR);
      }
      if (publicKey) {
        if (!isValidStellarAddress(publicKey)) {
          throw new Error('The connected address is not a valid Stellar account address.');
        }
        if ((await accountExists(publicKey)) === false) {
          throw new Error('The connected address does not exist on the network. Fund the account and try again.');
        }
      }
      const client = getSoroWillClient();
      if (claimMode === 'atomic') {
        // One transaction pays every beneficiary: all-or-nothing.
        const { txHash } = await client.releaseInheritance(willId);
        setClaimTxHash(txHash);
        setClaimEntries((prev) => applyBatchResult(prev, { mode: 'atomic', txHash }));
        await refetch();
        toast.success('Inheritance claimed for all beneficiaries');
      } else {
        // Best-effort: attempt each beneficiary separately and report per address.
        let lastTxHash: string | null = null;
        let failed = 0;
        for (const entry of entries) {
          try {
            const { txHash } = await client.releaseInheritance(willId);
            lastTxHash = txHash;
            setClaimEntries((prev) => applyIndividualResult(prev, entry.address, { txHash }));
          } catch (err) {
            failed += 1;
            console.error('[InheritPage] Failed to claim for beneficiary:', entry.address, err);
            setClaimEntries((prev) =>
              applyIndividualResult(prev, entry.address, { error: formatError(err) }),
            );
          }
        }
        if (lastTxHash) setClaimTxHash(lastTxHash);
        await refetch();
        if (failed > 0) {
          toast.error(`${failed} of ${entries.length} claims failed`);
        } else {
          toast.success('Inheritance claimed for all beneficiaries');
        }
      }
    } catch (err) {
      console.error('[InheritPage] Failed to claim inheritance:', err);
      const message = formatError(err);
      setClaimEntries((prev) => applyBatchResult(prev, { mode: claimMode, error: message }));
      setError(message);
      toast.error(message);
    } finally {
      setClaiming(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-10 w-full rounded-xl" />
        <div className="skeleton h-32 w-full rounded-xl" />
      </div>
    );
  }

  if (notFound && !will) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/5 p-8 text-center">
        <h1 className="text-lg font-semibold text-will-light">Will not found</h1>
        <p className="mt-2 text-sm text-will-light/60">
          Will #{willId} does not exist, so there is nothing to claim.
        </p>
      </div>
    );
  }

  if (error && !will) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-8 text-center">
        <h1 className="text-lg font-semibold text-red-300">
          Could not load will — check your connection
        </h1>
        <p className="mt-2 text-sm text-red-300/70">{error}</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="mt-4 rounded-full border border-red-400/40 px-4 py-2 text-sm text-red-300 transition hover:border-red-400/70"
        >
          Try again
        </button>
      </div>
    );
  }

  if (!will) {
    return null;
  }

  const shares = calculateShares(will.balance, will.beneficiaries);
  const myShare = publicKey
    ? shares
        .filter((s) => s.address === publicKey)
        .reduce(
          (acc, s) => ({ ...acc, share: (BigInt(acc.share) + BigInt(s.share)).toString() }),
          { address: publicKey, share: '0' },
        )
    : undefined;

  const claimedBy = getClaimedBy(will);
  const grace = graceDeadline(will);
  const canClaim = claimIsAvailable(will.status, grace, now);
  const ownerClaimingOwnWill = isOwnerClaimingOwnWill(will, publicKey);
  const secondsUntilClaim = grace ? Math.max(0, Math.ceil((grace.getTime() - now) / 1000)) : 0;

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-will-light">Inheritance — Will #{will.id}</h1>
        <p className="mt-1 text-sm text-will-light/60">
          If a SoroWill owner passes away or becomes unreachable, this page lets a named beneficiary see —
          and, once the grace period has elapsed, trigger — the on-chain distribution of the will&apos;s
          balance.
        </p>
      </div>

      <StatusBanner status={will.status} />

      {error ? (
        <div className="flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 p-4">
          <p className="text-sm text-red-300/80">{error}</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="rounded-full border border-red-400/40 px-3 py-1.5 text-xs text-red-300 transition hover:border-red-400/70"
          >
            Retry
          </button>
        </div>
      ) : null}

      {myShare ? (
        <div className="rounded-xl border border-will-purple/40 bg-will-purple/10 p-4">
          <span className="text-xs uppercase tracking-wide text-indigo-300">Your entitled share</span>
          <p className="mt-1 text-2xl font-semibold text-will-light">{formatUSDC(BigInt(myShare.share))} USDC</p>
        </div>
      ) : (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4">
          <p className="text-sm text-will-light/60">
            {publicKey
              ? 'The connected wallet is not one of this will\'s beneficiaries.'
              : 'Connect a wallet to see your entitled share.'}
          </p>
        </div>
      )}

      {publicKey && myShare && will.beneficiaries.some((b) => b.address === publicKey) ? (
        <>
          <BeneficiaryAccountCheck address={publicKey} amountUsdc={Number(BigInt(myShare.share)) / 1e7} />
          <BeneficiaryNotificationPrefs wallet={publicKey} willId={String(will.id)} />
        </>
      ) : null}

      <div className="rounded-xl border border-white/10 bg-white/5 p-4" aria-labelledby="will-summary-heading" role="group">
        <h2 id="will-summary-heading" className="text-sm font-semibold text-will-light">
          Will summary
        </h2>
        <dl className="mt-2 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-will-light/50">Will ID</dt>
            <dd className="font-mono text-will-light">#{will.id}</dd>
          </div>
          <div>
            <dt className="text-xs text-will-light/50">Balance</dt>
            <dd className="text-will-light">{formatUSDC(getSafeBalance(will.balance))} USDC</dd>
          </div>
          <div>
            <dt className="text-xs text-will-light/50">Check-in period</dt>
            <dd className="text-will-light">{will.checkinPeriodDays} days</dd>
          </div>
          <div>
            <dt className="text-xs text-will-light/50">Grace period</dt>
            <dd className="text-will-light">{will.gracePeriodDays} days</dd>
          </div>
        </dl>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/5 p-4">
        <h2 className="text-sm font-semibold text-will-light">All beneficiaries</h2>
        <ul className="mt-2 space-y-1.5">
          {shares.map((row) => {
            const percentage = will.beneficiaries.find((b) => b.address === row.address)?.percentage;
            return (
              <li key={row.address} className="flex justify-between text-sm">
                <CopyAddress address={row.address} className="text-will-light/80" />
                <span className="text-will-light">
                  {percentage !== undefined ? `${percentage}% · ` : ''}
                  {formatUSDC(BigInt(row.share))} USDC
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      {will.status === WillStatus.Released ? (
        <div className="space-y-3">
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="w-full cursor-not-allowed rounded-full bg-will-purple px-4 py-3 text-sm font-semibold text-white opacity-40"
          >
            Already claimed
          </button>
          <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-center text-sm text-will-light/70">
            This will has already been distributed to all beneficiaries in a single transaction.
            {claimedBy ? (
              <span className="mt-2 block text-xs">
                Claimed by <CopyAddress address={claimedBy} className="text-will-light/80" />
              </span>
            ) : claimTxHash && publicKey ? (
              <span className="mt-2 block text-xs">Claimed by you ({truncateAddress(publicKey)})</span>
            ) : null}
          </div>
        </div>
      ) : canClaim && ownerClaimingOwnWill ? (
        <div
          role="alert"
          className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-center text-sm text-red-300"
        >
          {OWNER_CANNOT_CLAIM_ERROR}
        </div>
      ) : canClaim ? (
        <div className="space-y-3">
          <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-4 text-sm text-will-light/80">
            <input
              type="checkbox"
              checked={reviewConfirmed}
              onChange={(event) => setReviewConfirmed(event.target.checked)}
              disabled={claiming}
              className="mt-0.5 h-4 w-4 shrink-0 accent-will-purple"
            />
            <span>
              I have reviewed the will summary and the beneficiaries above, and I want to release the
              inheritance. This pays out all beneficiaries and cannot be undone.
            </span>
          </label>
          <fieldset className="rounded-xl border border-white/10 bg-white/5 p-4" disabled={claiming}>
            <legend className="px-1 text-xs uppercase tracking-wide text-will-light/50">Claim mode</legend>
            <label className="mt-1 flex items-start gap-2 text-sm text-will-light/80">
              <input
                type="radio"
                name="claim-mode"
                value="atomic"
                checked={claimMode === 'atomic'}
                onChange={() => setClaimMode('atomic')}
                className="mt-0.5 h-4 w-4 shrink-0 accent-will-purple"
              />
              <span>
                <span className="font-semibold text-will-light">Atomic</span> — one transaction pays every
                beneficiary; if it fails, nobody is paid.
              </span>
            </label>
            <label className="mt-2 flex items-start gap-2 text-sm text-will-light/80">
              <input
                type="radio"
                name="claim-mode"
                value="best-effort"
                checked={claimMode === 'best-effort'}
                onChange={() => setClaimMode('best-effort')}
                className="mt-0.5 h-4 w-4 shrink-0 accent-will-purple"
              />
              <span>
                <span className="font-semibold text-will-light">Best effort</span> — each beneficiary is
                attempted separately; one failure does not block the others.
              </span>
            </label>
          </fieldset>
          <button
            type="button"
            onClick={handleClaim}
            disabled={claiming || !reviewConfirmed}
            className="w-full rounded-full bg-will-purple px-4 py-3 text-sm font-semibold text-white transition hover:bg-will-purple/90 disabled:opacity-60 active:scale-95"
          >
            {claiming ? 'Claiming…' : 'Claim Inheritance'}
          </button>
          {claimEntries.length > 0 ? (
            <div className="rounded-xl border border-white/10 bg-white/5 p-4" aria-live="polite">
              <h2 className="text-sm font-semibold text-will-light">Claim status</h2>
              <ul className="mt-2 space-y-1.5">
                {claimEntries.map((entry) => (
                  <li key={entry.address} className="flex items-center justify-between gap-2 text-sm">
                    <CopyAddress address={entry.address} className="text-will-light/80" />
                    <span
                      className={
                        entry.status === 'claimed'
                          ? 'text-emerald-300'
                          : entry.status === 'failed'
                            ? 'text-red-300'
                            : 'text-will-light/60'
                      }
                      title={entry.error}
                    >
                      {entry.status === 'claimed'
                        ? 'Claimed'
                        : entry.status === 'failed'
                          ? `Failed${entry.error ? ` — ${entry.error}` : ''}`
                          : 'Pending'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-center text-sm text-will-light/60">
          This will isn&apos;t ready to release yet. Distribution only becomes available once the owner
          misses a check-in and the grace period has fully elapsed.
          {grace && secondsUntilClaim > 0 ? <time dateTime={grace.toISOString()} className="mt-2 block font-mono text-xs">Available in {Math.floor(secondsUntilClaim / 86400)}d {Math.floor((secondsUntilClaim % 86400) / 3600)}h {Math.floor((secondsUntilClaim % 3600) / 60)}m</time> : null}
        </div>
      )}

      {claimTxHash ? (
        <p className="text-center text-xs text-will-light/50">
          Submitted in{' '}
          <a
            href={stellarExpertUrl('tx', claimTxHash)}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-will-purple hover:underline"
          >
            {truncateAddress(claimTxHash)}
          </a>
          <CopyAddress address={claimTxHash} label={null} className="ml-1" />
        </p>
      ) : null}
    </div>
  );
}

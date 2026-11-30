'use client';

import { HelpTooltip } from '@/components/HelpTooltip';
import { FIELD_HELP, FIELD_HELP_DOCS } from '@/lib/fieldHelp';
import { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { formatUSDC, toStroops, validateBeneficiaries, type Beneficiary } from '@sorowill/sdk';

import {
  safeGetPublicKey,
  truncateAddress,
} from '@/lib/freighter';
import { getNetwork } from '@/lib/network';
import { getSoroWillClient } from '@/lib/sorowill';
import { GUARDIAN_THRESHOLD, MAX_GUARDIANS } from '@/lib/constants';
import { formatError, classifyCloneError, type CloneErrorKind } from '@/lib/errors';
import { isFederatedAddress, resolveFederatedAddress } from '@/lib/federated';
import { getUserBalance } from '@/lib/balance';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { useRefreshOnVisible } from '@/lib/useRefreshOnVisible';
import { isValidAmount } from '@/lib/amount';
import { isValidContractAddress } from '@/lib/willId';
import { invalidateWillsCache } from '@/lib/willsCache';
import {
  WILL_FORM_FIELD_INPUT_ID,
  WILL_FORM_FIELD_LABEL,
  WILL_FORM_FIELD_STEP,
  classifyWillFormError,
  type WillFormField,
} from '@/lib/willFormErrors';
import {
  firstIncompleteStepBefore,
  getStepProblems,
  type WillStepData,
} from '@/lib/willStepValidation';
import { hasDuplicateBeneficiaryAddresses } from '@/components/BeneficiaryForm';
import { BeneficiaryForm } from '@/components/BeneficiaryForm';
import { GuardianForm } from '@/components/GuardianForm';
import { validateGuardians } from '@/lib/guardianValidation';
import { useStableRowIds } from '@/lib/useStableRowIds';
import {
  clearDraft,
  loadDraft,
  parsePeriodInput,
  saveDraft,
  type FormStateDraft,
} from '@/lib/draftValidation';
import { shouldWarnOnClone } from '@/lib/cloneWarning';
import { useToast } from '@/components/Toast';
import { BeneficiaryCsvImport } from '@/components/BeneficiaryCsvImport';
import { AddressBookPicker } from '@/components/AddressBook';
import { WillTemplatePicker } from '@/components/WillTemplatePicker';
import { decodeTemplate, type WillTemplate } from '@/lib/willTemplates';

const CHECKIN_OPTIONS = [30, 60, 90, 180, 365];
const GRACE_OPTIONS = [3, 7, 14];
// Max time to wait for federated guardian resolution on submit (#737).
const GUARDIAN_RESOLVE_TIMEOUT_MS = 5000;
// Debounce duration for balance check after amount field change (ms).
const BALANCE_CHECK_DEBOUNCE_MS = 500;

// Soroban persistent storage has a TTL measured in ledgers; when it runs out,
// the entry is archived and must be restored before the contract can read it.
// The SoroWill contract extends each will's TTL to ~60 days of ledgers
// (~5 s per ledger, so ~1,036,800 ledgers) every time it writes the will,
// e.g. on creation and on each check-in. That makes 60 days the longest gap
// between check-ins that is guaranteed to stay within the live TTL.
//
// Trade-off: longer check-in periods are more convenient for the owner, but
// past this window the will can be archived before the next check-in, and
// restoring it costs an extra transaction and fee (and confuses anyone
// looking it up in the meantime). A longer TTL bump would mean higher rent
// paid up front on every write. So we still allow longer periods but warn
// about them in the Timing step rather than blocking them.
//
// Keep this in sync with the contract's TTL extension constant if it changes.
// State archival / TTL docs:
// https://developers.stellar.org/docs/learn/encyclopedia/storage/state-archival
const SAFE_CHECKIN_WINDOW_DAYS = 60;

const STEP_LABELS = ['Amount', 'Beneficiaries', 'Timing', 'Guardians', 'Review'];

interface FormState {
  step: number;
  token: string;
  amount: string;
  beneficiaries: Beneficiary[];
  checkinPeriodDays: number;
  gracePeriodDays: number;
  guardians: string[];
}

export function isValidDraft(value: unknown): value is FormState {
  if (!value || typeof value !== 'object') return false;
  const draft = value as FormState;
  return Number.isInteger(draft.step) && draft.step >= 0 && draft.step < STEP_LABELS.length &&
    typeof draft.token === 'string' && typeof draft.amount === 'string' && Array.isArray(draft.beneficiaries) &&
    Number.isInteger(draft.checkinPeriodDays) && draft.checkinPeriodDays > 0 &&
    Number.isInteger(draft.gracePeriodDays) && draft.gracePeriodDays > 0 && Array.isArray(draft.guardians);
}

/** True when a check-in period exceeds the contract's safe storage TTL window. */
function isUnsafeCheckinPeriod(days: number): boolean {
  return days > SAFE_CHECKIN_WINDOW_DAYS;
}

/** Returns an error message when the grace period is longer than the check-in period. */
export function getGracePeriodRelationError(checkinDays: number, graceDays: number): string | null {
  if (graceDays > checkinDays) {
    return `Grace period (${graceDays} days) must not be longer than the check-in period (${checkinDays} days). Shorten the grace period or lengthen the check-in period.`;
  }
  return null;
}

export function getSubmittedGuardians(
  guardians: string[],
  resolvedGuardians: Map<string, string>,
  guardianIds: Map<number, string>,
): string[] {
  return guardians
    .map((guardian, index) => {
      const id = guardianIds.get(index);
      return (id && resolvedGuardians.get(id)) || guardian;
    })
    .filter((guardian) => guardian.trim() !== '');
}

export default function NewWillPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const cloneFromId = searchParams.get('cloneFrom');
  const [step, setStep] = useState(0);

  const [token, setToken] = useState('');
  const [amount, setAmount] = useState('');
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([{ address: '', percentage: 100 }]);
  // #890: a template shared as /will/new?template=… is offered in the template picker.
  const sharedTemplate = useMemo(() => {
    const encoded = searchParams.get('template');
    return encoded ? decodeTemplate(encoded) : null;
  }, [searchParams]);
  const [checkinPeriodDays, setCheckinPeriodDays] = useState(60);
  const [gracePeriodDays, setGracePeriodDays] = useState(7);
  const [guardians, setGuardians] = useState<string[]>([]);
  const lastSavedDraftRef = useRef<string | null>(null);
  const [cloneLoading, setCloneLoading] = useState(false);
  const [cloneError, setCloneError] = useState<CloneErrorKind | null>(null);
  // Set when the source will is released/cancelled so we can warn before reuse (#736).
  const [cloneWarning, setCloneWarning] = useState<string | null>(null);
  const [resumeAvailable, setResumeAvailable] = useState(false);
  // Validated draft captured on mount, before the autosave effect below
  // overwrites localStorage with the fresh form's defaults.
  const pendingDraftRef = useRef<FormStateDraft | null>(null);

  const stableGuardianIds = useStableRowIds(guardians.length);

  const [resolvedGuardians, setResolvedGuardians] = useState<Map<string, string>>(new Map());
  const [resolvingGuardianId, setResolvingGuardianId] = useState<string | null>(null);
  const [guardianResolutionError, setGuardianResolutionError] = useState<Map<string, string>>(
    new Map(),
  );

  const [walletBalance, setWalletBalance] = useState<string | null>(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  // Re-check the balance only once typing in the amount field settles, so a
  // burst of keystrokes costs one Horizon request instead of one per key.
  const debouncedAmount = useDebouncedValue(amount, BALANCE_CHECK_DEBOUNCE_MS);

  const [ownerAddress, setOwnerAddress] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [resolvingOnSubmit, setResolvingOnSubmit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Submit-time error that belongs to one field (#816): shown on that field's step and cleared when the form changes.
  const [fieldError, setFieldError] = useState<{ field: WillFormField; message: string } | null>(null);
  const [checkinPeriodError, setCheckinPeriodError] = useState<string | null>(null);
  const [gracePeriodError, setGracePeriodError] = useState<string | null>(null);

  const toast = useToast();

  // Network the form was started on. The user may sit on the review step for a
  // while; if the app network changes in the meantime (e.g. via the network
  // switcher in another tab), the token address and beneficiaries entered here
  // may not be valid on the new network, so submission is blocked (#700).
  const formNetworkRef = useRef(getNetwork());

  // Fetch the connected wallet address once so we can reject it as a guardian.
  useEffect(() => {
    void safeGetPublicKey().then(setOwnerAddress);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || cloneFromId) return;
    const result = loadDraft(localStorage);
    if (result.status === 'valid') {
      pendingDraftRef.current = result.draft;
      setResumeAvailable(true);
    } else if (result.status === 'invalid') {
      // loadDraft already removed the corrupted / stale draft from storage.
      toast.info('Saved draft was invalid and has been discarded.');
    }
  }, [cloneFromId, toast]);

  // Fetch the balance on mount and refresh it whenever the tab becomes visible
  // again, so the displayed balance and the Max button never go stale (#762).
  const refreshBalance = useCallback(async (signal?: AbortSignal) => {
    try {
      setLoadingBalance(true);
      const publicKey = await safeGetPublicKey();
      if (!publicKey) {
        if (!signal?.aborted) setWalletBalance(null);
        return;
      }
      const balance = await getUserBalance(publicKey, signal);
      if (signal?.aborted) return;
      setWalletBalance(balance);
    } catch {
      if (!signal?.aborted) setWalletBalance(null);
    } finally {
      if (!signal?.aborted) setLoadingBalance(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshBalance(controller.signal);
    return () => controller.abort();
  }, [refreshBalance]);

  useRefreshOnVisible(() => {
    void refreshBalance();
  });

  useEffect(() => {
    if (!ownerAddress || debouncedAmount === '') return;

    // Abort a still-pending check when the amount changes again or on unmount
    // so a slow, stale response can't overwrite a newer one.
    const controller = new AbortController();
    setLoadingBalance(true);
    void getUserBalance(ownerAddress, controller.signal).then((balance) => {
      if (controller.signal.aborted) return;
      setWalletBalance(balance);
      setLoadingBalance(false);
    });

    return () => {
      controller.abort();
      setLoadingBalance(false);
    };
  }, [ownerAddress, debouncedAmount]);

  // Clear the draft when the wallet disconnects so stale state is never
  // re-loaded by a different account in the same browser session.
  useEffect(() => {
    if (ownerAddress === null) return; // not yet resolved

    // Poll Freighter every 2 s; when the key disappears the user has
    // disconnected.  safeGetPublicKey already suppresses all errors.
    const interval = setInterval(() => {
      void safeGetPublicKey().then((key) => {
        if (key === null && typeof window !== 'undefined') {
          clearDraft(localStorage);
          pendingDraftRef.current = null;
          setResumeAvailable(false);
        }
      });
    }, 2000);

    return () => clearInterval(interval);
  }, [ownerAddress]);

  useEffect(() => {
    if (cloneFromId) {
      setCloneLoading(true);
      getSoroWillClient()
      .getWill(cloneFromId)
        .then((sourceWill) => {
          setToken(sourceWill.token);
          setBeneficiaries(sourceWill.beneficiaries);
          setCheckinPeriodDays(sourceWill.checkinPeriodDays);
          setGracePeriodDays(sourceWill.gracePeriodDays);
          setGuardians(sourceWill.guardians);
          setCloneWarning(
            shouldWarnOnClone(sourceWill.status)
              ? `The will you are copying from has been ${String(sourceWill.status).toLowerCase()}.`
              : null,
          );
          setCloneLoading(false);
        })
        .catch((err) => {
          setCloneError(classifyCloneError(err));
          setCloneLoading(false);
        });
    }
  }, [cloneFromId]);

  const tokenValid = isValidContractAddress(token.trim());
  const showTokenError = token.trim() !== '' && !tokenValid;
  const isAmountZero = amount.trim() !== '' && Number(amount) === 0;
  const showAmountError = amount.trim() !== '' && (isAmountZero || !isValidAmount(amount));
  const isAmountValid = isValidAmount(amount) && !isAmountZero && tokenValid;
  // Keep the latest form state in a ref so the 30s autosave interval below can
  // serialize it without being torn down and recreated on every keystroke.
  const formStateRef = useRef<FormState>({
    step,
    token,
    amount,
    beneficiaries,
    checkinPeriodDays,
    gracePeriodDays,
    guardians,
  });
  formStateRef.current = {
    step,
    token,
    amount,
    beneficiaries,
    checkinPeriodDays,
    gracePeriodDays,
    guardians,
  };

  // Auto-save the draft to localStorage every 30s so work is not lost if the
  // user closes the browser mid-creation (#799).
  useEffect(() => {
    if (typeof window === 'undefined' || cloneFromId) return;

    const interval = setInterval(() => {
      const state = formStateRef.current;
      // Skip redundant writes when the serialized state has not changed.
      const serialized = JSON.stringify(state);
      if (lastSavedDraftRef.current === serialized) return;
      if (saveDraft(localStorage, state)) {
        lastSavedDraftRef.current = serialized;
      }
    }, 30000);

    return () => clearInterval(interval);
  }, [cloneFromId]);

  // Editing any field clears the field error that was reported on submit.
  useEffect(() => {
    setFieldError(null);
  }, [token, amount, beneficiaries, checkinPeriodDays, gracePeriodDays, guardians]);

  /**
   * Reports a submit error. An error about a known field opens that field's step, marks the field
   * and moves focus to it; any other error goes to the general message under the form.
   */
  function reportSubmitError(message: string) {
    const field = classifyWillFormError(message);
    if (!field) {
      setError(message);
      return;
    }
    setError(null);
    setFieldError({ field, message });
    setStep(WILL_FORM_FIELD_STEP[field]);
    setTimeout(() => {
      const inputId = WILL_FORM_FIELD_INPUT_ID[field];
      const target =
        document.querySelector<HTMLElement>('[aria-invalid="true"]') ??
        (inputId ? document.getElementById(inputId) : null) ??
        document.querySelector<HTMLElement>('main input, form input');
      target?.focus();
    }, 0);
  }

  function resumeDraft() {
    const state = pendingDraftRef.current;
    pendingDraftRef.current = null;
    setResumeAvailable(false);
    if (!state) return;
    // A restored draft may not skip a step that is still incomplete: stop at the first one.
    const stepData: WillStepData = {
      token: state.token,
      amount: state.amount,
      beneficiaries: state.beneficiaries,
      checkinPeriodDays: state.checkinPeriodDays,
      gracePeriodDays: state.gracePeriodDays,
      guardians: state.guardians,
      ownerAddress,
      network: formNetworkRef.current,
      safeCheckinWindowDays: SAFE_CHECKIN_WINDOW_DAYS,
    };
    const resumeStep = firstIncompleteStepBefore(state.step, stepData);
    if (resumeStep < state.step) {
      toast.info(`Step ${resumeStep + 1} (${STEP_LABELS[resumeStep]}) still needs attention before you can continue.`);
    }
    setStep(resumeStep);
    setToken(state.token);
    setAmount(state.amount);
    setBeneficiaries(state.beneficiaries);
    setCheckinPeriodDays(state.checkinPeriodDays);
    setGracePeriodDays(state.gracePeriodDays);
    setGuardians(state.guardians);
  }

  function setMaxAmount() {
    if (walletBalance) {
      setAmount(walletBalance);
    }
  }

  const beneficiariesValid =
    validateBeneficiaries(beneficiaries) &&
    beneficiaries.every((b) => b.address.trim() !== '') &&
    // Block progression if any beneficiary still holds an unresolved federated address.
    // The user must click "Resolve" before the address is replaced with the real G... key.
    beneficiaries.every((b) => !isFederatedAddress(b.address)) &&
    // The same address twice is almost always a mistake and splits one person's share in two (#825).
    !hasDuplicateBeneficiaryAddresses(beneficiaries);

  const { rowErrors: guardianRowErrors, topError: guardianTopError } = validateGuardians(guardians, ownerAddress, formNetworkRef.current);
  // Step 3 is valid when there are no row-level errors (blank rows are a
  // warning, not a blocking error — the user sees the warning and can proceed).
  const guardiansValid = guardianTopError === null;

  const checkinPeriodUnsafe = isUnsafeCheckinPeriod(checkinPeriodDays);
  const graceRelationError = getGracePeriodRelationError(checkinPeriodDays, gracePeriodDays);
  // An unsafe check-in period shows a warning (below) but doesn't block
  // navigation — only the final submit does, via `handleSubmit`'s own check,
  // so the user can still review the rest of the will before deciding.
  const timingValid =
    checkinPeriodError === null && gracePeriodError === null && graceRelationError === null;

  const canGoNext = [isAmountValid, beneficiariesValid, timingValid, guardiansValid, true][step];

  // What is wrong on this step, in words, shown under the form when Next is blocked (#830).
  const stepProblems = getStepProblems(step, {
    token,
    amount,
    beneficiaries,
    checkinPeriodDays,
    gracePeriodDays,
    guardians,
    ownerAddress,
    network: formNetworkRef.current,
    safeCheckinWindowDays: SAFE_CHECKIN_WINDOW_DAYS,
  });

  // Rows that are blank — the user will see a warning that they'll be dropped.
  const blankGuardianIndices = guardians
    .map((g, i) => (g.trim() === '' ? i : -1))
    .filter((i) => i !== -1);

  const guardianBeneficiaryOverlap = useMemo(() => {
    const beneficiaryAddresses = new Set(
      beneficiaries.map((b) => b.address.trim()).filter((a) => a !== ''),
    );
    if (beneficiaryAddresses.size === 0) return [];

    const overlapped = new Set<string>();
    guardians.forEach((g, i) => {
      const trimmed = g.trim();
      if (trimmed === '') return;

      if (beneficiaryAddresses.has(trimmed)) {
        overlapped.add(trimmed);
        return;
      }

      const id = stableGuardianIds.get(i);
      const resolved = id ? resolvedGuardians.get(id) : undefined;
      if (resolved && beneficiaryAddresses.has(resolved)) {
        overlapped.add(trimmed);
      }
    });

    return [...overlapped];
  }, [guardians, beneficiaries, resolvedGuardians, stableGuardianIds]);

  function updateGuardian(index: number, address: string) {
    setGuardians((prev) => prev.map((g, i) => (i === index ? address : g)));
    const id = stableGuardianIds.get(index);
    if (id) {
      setResolvedGuardians((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      setGuardianResolutionError((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
    }
  }

  async function resolveGuardianAddress(index: number, address: string) {
    const id = stableGuardianIds.get(index);
    if (!id) return;

    if (!isFederatedAddress(address)) {
      setResolvedGuardians((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      setGuardianResolutionError((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      return;
    }

    setResolvingGuardianId(id);
    try {
      const resolved = await resolveFederatedAddress(address);
      setResolvedGuardians((prev) => new Map(prev).set(id, resolved));
      toast.success(`Resolved ${address} to ${resolved}`);
      setGuardianResolutionError((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
    } catch (err) {
      setGuardianResolutionError(
        (prev) =>
          new Map(prev).set(
            id,
            formatError(err),
          ),
      );
      setResolvedGuardians((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
    } finally {
      setResolvingGuardianId(null);
    }
  }

  /** Applies a will template: one empty-address row per share, plus its periods (#890). */
  function applyTemplate(template: WillTemplate) {
    setBeneficiaries(template.shares.map((share) => ({ address: '', percentage: share.percentage })));
    setCheckinPeriodDays(template.checkinPeriodDays);
    setGracePeriodDays(template.gracePeriodDays);
  }

  function addGuardian() {
    if (guardians.length < MAX_GUARDIANS) {
      setGuardians((prev) => [...prev, '']);
    }
  }

  function removeGuardian(index: number) {
    setGuardians((prev) => prev.filter((_, i) => i !== index));
  }


  /** Returns the final guardian list, or null (with `error` set) if resolution failed or timed out. */
  async function resolveGuardiansForSubmit(): Promise<string[] | null> {
    const pending = guardians
      .map((guardian, index) => ({ guardian, id: stableGuardianIds.get(index) }))
      .filter(({ guardian, id }) => isFederatedAddress(guardian) && !(id && resolvedGuardians.has(id)));
    if (pending.length === 0) {
      return getSubmittedGuardians(guardians, resolvedGuardians, stableGuardianIds);
    }

    setResolvingOnSubmit(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Resolving guardian addresses timed out after 5 seconds. Please try again.')),
          GUARDIAN_RESOLVE_TIMEOUT_MS,
        );
      });
      const results = await Promise.race([
        Promise.all(pending.map(async ({ guardian, id }) => [id, await resolveFederatedAddress(guardian)] as const)),
        timeout,
      ]);
      const merged = new Map(resolvedGuardians);
      for (const [id, address] of results) {
        if (id) merged.set(id, address);
      }
      setResolvedGuardians(merged);
      return getSubmittedGuardians(guardians, merged, stableGuardianIds);
    } catch (err) {
      setError(formatError(err));
      return null;
    } finally {
      clearTimeout(timer);
      setResolvingOnSubmit(false);
    }
  }

  async function handleSubmit() {
    setSubmitting(true);
    setError(null);
    setFieldError(null);
    // Defense-in-depth: never submit a zero (or otherwise invalid) amount.
    if (!isValidAmount(amount) || Number(amount) === 0) {
      reportSubmitError('Amount must be greater than zero.');
      setSubmitting(false);
      return;
    }
    const submittedToken = token.trim();
    // The step-level UI validation is helpful feedback, but this guard is the
    // authoritative boundary before an untrusted value reaches the SDK.
    if (!isValidContractAddress(submittedToken)) {
      setError('Enter a valid Stellar contract address before creating a will.');
      setSubmitting(false);
      return;
    }
    if (!Number.isInteger(checkinPeriodDays) || checkinPeriodDays <= 0 || !Number.isInteger(gracePeriodDays) || gracePeriodDays <= 0) {
      reportSubmitError('Check-in and grace periods must be positive whole numbers.');
      setSubmitting(false);
      return;
    }

    const relationError = getGracePeriodRelationError(checkinPeriodDays, gracePeriodDays);
    if (relationError) {
      reportSubmitError(relationError);
      setSubmitting(false);
      return;
    }

    // Block submission when the check-in period exceeds the contract's safe
    // storage TTL window — on-chain data could be archived before the next check-in.
    if (isUnsafeCheckinPeriod(checkinPeriodDays)) {
      reportSubmitError(
        `Check-in period must be ${SAFE_CHECKIN_WINDOW_DAYS} days or fewer to avoid storage archival risk.`,
      );
      setSubmitting(false);
      return;
    }

    if (hasDuplicateBeneficiaryAddresses(beneficiaries)) {
      setError('The same beneficiary address is used more than once. Remove the duplicate before submitting.');
      setSubmitting(false);
      return;
    }

    // Validate guardians before submission
    if (guardianTopError !== null) {
      reportSubmitError('Please fix the guardian address errors before submitting.');
      setSubmitting(false);
      return;
    }

    try {
      // Validate guardians before submission
      if (guardianTopError !== null) {
        reportSubmitError('Please fix the guardian address errors before submitting.');
        return;
      }

      // Defense-in-depth: block submission if any beneficiary address is still a
      // federated address string. The user must resolve it to a real G... key first.
      const unresolvedFederated = beneficiaries.filter((b) => isFederatedAddress(b.address));
      if (unresolvedFederated.length > 0) {
        reportSubmitError(
          'One or more beneficiary addresses are still federated addresses. Please resolve them to Stellar addresses before submitting.',
        );
        return;
      }

      // Resolve any federated guardians that the user has not resolved yet,
      // showing a loading state and failing after a 5s timeout.
      const submittedGuardians = await resolveGuardiansForSubmit();
      if (!submittedGuardians) {
        return;
      }

      const client = getSoroWillClient();
      const { willId } = await client.createWill({
        token: submittedToken,
        amount: toStroops(amount).toString(),
        beneficiaries,
        checkinPeriodDays,
        gracePeriodDays,
        guardians: submittedGuardians,
      });
      invalidateWillsCache();
      if (typeof window !== 'undefined') {
        clearDraft(localStorage);
      }
      router.push(`/will/${willId}`);
    } catch (err) {
      reportSubmitError(formatError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 sm:space-y-8 sm:px-0">
      <div>
        <h1 className="text-xl font-bold text-will-light sm:text-2xl">Create a will</h1>
        <p className="mt-1 text-xs text-will-light/60 sm:text-sm">
          Step {step + 1} of {STEP_LABELS.length}: {STEP_LABELS[step]}
        </p>
        <div className="mt-3 flex gap-1.5">
          {STEP_LABELS.map((label, index) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                if (index <= step) {
                  setStep(index);
                }
              }}
              className={`h-1.5 flex-1 rounded-full ${index <= step ? 'bg-will-purple cursor-pointer hover:opacity-80' : 'bg-white/10 cursor-not-allowed'}`}
              aria-label={index <= step ? `Go to step ${index + 1}: ${label}` : undefined}
            />
          ))}
        </div>
      </div>

      {resumeAvailable && (
        <div className="rounded-xl border border-will-purple/40 bg-will-purple/10 p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-will-light">Draft found</p>
              <p className="text-xs text-will-light/60">You have an unsaved form in progress</p>
            </div>
            <button
              type="button"
              onClick={resumeDraft}
              className="rounded-full bg-will-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-will-purple/90"
            >
              Resume
            </button>
          </div>
        </div>
      )}

      {cloneLoading && (
        <div className="rounded-xl border border-white/10 bg-white/5 p-6">
          <p className="text-sm text-will-light/70">Loading will to duplicate...</p>
        </div>
      )}

      {cloneError && (
        <div
          className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-center"
          role="alert"
          data-testid="clone-error"
        >
          <h2 className="text-base font-semibold text-red-300">
            {cloneError === 'not_found' && 'Will has been deleted'}
            {cloneError === 'permission' && 'Access denied'}
            {cloneError === 'network' && 'Connection error'}
            {cloneError === 'unknown' && 'Could not load will'}
          </h2>
          <p className="mt-2 text-sm text-red-300/70">
            {cloneError === 'not_found' &&
              'Will has been deleted — it no longer exists on chain.'}
            {cloneError === 'permission' &&
              'You no longer have access to this will.'}
            {cloneError === 'network' &&
              'Unable to fetch will — check your connection and try again.'}
            {cloneError === 'unknown' &&
              'The source will could not be loaded. Please go back and try again.'}
          </p>
          <div className="mt-4 flex justify-center gap-3">
            {cloneError === 'network' && (
              <button
                type="button"
                onClick={() => {
                  setCloneError(null);
                  setCloneLoading(true);
                  getSoroWillClient()
                    .getWill(cloneFromId!)
                    .then((sourceWill) => {
                      setToken(sourceWill.token);
                      setBeneficiaries(sourceWill.beneficiaries);
                      setCheckinPeriodDays(sourceWill.checkinPeriodDays);
                      setGracePeriodDays(sourceWill.gracePeriodDays);
                      setGuardians(sourceWill.guardians);
                      setCloneWarning(
                        shouldWarnOnClone(sourceWill.status)
                          ? `The will you are copying from has been ${String(sourceWill.status).toLowerCase()}.`
                          : null,
                      );
                      setCloneLoading(false);
                    })
                    .catch((err) => {
                      console.error('[NewWillPage] Clone retry failed:', err);
                      setCloneError(classifyCloneError(err));
                      setCloneLoading(false);
                    });
                }}
                className="rounded-full bg-will-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-will-purple/90"
              >
                Try again
              </button>
            )}
            <button
              type="button"
              onClick={() => router.back()}
              className="rounded-full border border-red-400/40 px-4 py-2 text-sm text-red-300 transition hover:border-red-400/70"
            >
              Go back
            </button>
          </div>
        </div>
      )}

      {!cloneLoading && !cloneError && cloneWarning && (
        <div
          role="alert"
          className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-4 text-sm text-amber-300"
        >
          <p>{cloneWarning} Copying its settings may not be what you intended.</p>
          <div className="mt-3 flex gap-3">
            <button
              type="button"
              onClick={() => setCloneWarning(null)}
              className="rounded-full bg-will-purple px-4 py-2 text-sm font-medium text-white transition hover:bg-will-purple/90"
            >
              Continue with copy
            </button>
            <button
              type="button"
              onClick={() => {
                setCloneWarning(null);
                setToken('');
                setBeneficiaries([{ address: '', percentage: 100 }]);
                setCheckinPeriodDays(90);
                setGracePeriodDays(7);
                setGuardians([]);
                router.replace('/will/new');
              }}
              className="rounded-full border border-amber-400/40 px-4 py-2 text-sm text-amber-300 transition hover:border-amber-400/70"
            >
              Start fresh
            </button>
          </div>
        </div>
      )}

      {!cloneLoading && !cloneError && (
        <div className="rounded-xl border border-white/10 bg-white/5 p-6">
        {fieldError && WILL_FORM_FIELD_STEP[fieldError.field] === step ? (
          <p
            id="form-field-error"
            role="alert"
            className="mb-4 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-300"
          >
            <strong>{WILL_FORM_FIELD_LABEL[fieldError.field]}:</strong> {fieldError.message}
          </p>
        ) : null}
        {step === 0 ? (
          <div className="space-y-4">
            <div>
              <label htmlFor="token-address" className="text-sm font-medium text-will-light">
                Token contract address
              </label>
              <HelpTooltip label={FIELD_HELP.tokenAddress.label} text={FIELD_HELP.tokenAddress.text} docsHref={FIELD_HELP_DOCS} />
              <input
                id="token-address"
                type="text"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="USDC Stellar Asset Contract (C...)"
                className={`mt-1 w-full rounded-lg border bg-white/5 px-3 py-2 font-mono text-sm text-will-light placeholder:text-will-light/40 focus:border-will-purple focus:outline-none ${showTokenError || fieldError?.field === 'token' ? 'border-red-400' : 'border-white/10'}`}
                aria-describedby="token-help token-error"
                aria-invalid={showTokenError || fieldError?.field === 'token'}
              />
              <p id="token-help" className="mt-1 text-xs text-will-light/50">
                Format: &quot;C&quot; followed by 55 letters (A–Z) or digits (2–7), 56 characters in
                total. Copy it from the token&apos;s page in a Stellar explorer.
              </p>
              {token.trim() === '' && step === 0 ? (
                <p id="token-error" role="alert" className="mt-1 text-xs text-red-400">
                  Token contract address is required.
                </p>
              ) : null}
              {showTokenError ? (
                <p id="token-error" role="alert" className="mt-1 text-xs text-red-400">
                  That doesn&apos;t look like a Stellar contract address. It should start with
                  &quot;C&quot; and be 56 characters long.
                </p>
              ) : null}
            </div>
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center">
                  <label htmlFor="amount" className="text-sm font-medium text-will-light">
                    Amount (USDC)
                  </label>
                  <HelpTooltip label={FIELD_HELP.amount.label} text={FIELD_HELP.amount.text} docsHref={FIELD_HELP_DOCS} />
                </span>
                {walletBalance && (
                  <div className="text-xs text-will-light/60">
                    Balance: {loadingBalance ? '...' : walletBalance}
                  </div>
                )}
              </div>
              <div className="relative mt-1 flex items-center">
                <input
                  id="amount"
                  type="number"
                  min={0}
                  step="0.01"
                  value={amount}
                  onChange={(event) => {
                    const val = event.target.value;
                    if (val !== '' && Number(val) < 0) {
                      setAmount('0');
                    } else {
                      setAmount(val);
                    }
                  }}
                  placeholder="1000.00"
                  className={`w-full rounded-lg border bg-white/5 px-3 py-2 text-sm text-will-light placeholder:text-will-light/40 focus:border-will-purple focus:outline-none ${showAmountError || fieldError?.field === 'amount' ? 'border-red-400' : 'border-white/10'}`}
                  aria-describedby={showAmountError ? 'amount-help amount-error' : 'amount-help'}
                  aria-invalid={showAmountError || fieldError?.field === 'amount'}
                />
                {walletBalance && !loadingBalance && (
                  <button
                    type="button"
                    onClick={setMaxAmount}
                    aria-label="Use maximum available balance"
                    className="absolute right-2 rounded px-2 py-1 text-xs font-medium text-will-purple hover:bg-white/5"
                  >
                    Max
                  </button>
                )}
              </div>
              {showAmountError ? (
                <p id="amount-error" role="alert" className="mt-1 text-xs text-red-400">
                  {isAmountZero
                    ? 'Amount must be greater than zero.'
                    : 'Please enter a valid amount greater than zero.'}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-4">
            <WillTemplatePicker
              sharedTemplate={sharedTemplate}
              current={{
                shares: beneficiaries.map((b, i) => ({ label: `Beneficiary ${i + 1}`, percentage: Number(b.percentage) })),
                checkinPeriodDays,
                gracePeriodDays,
              }}
              onApply={applyTemplate}
            />
            <BeneficiaryCsvImport onImport={setBeneficiaries} />
            <AddressBookPicker
              label="Pick a beneficiary from your address book"
              exclude={beneficiaries.map((b) => b.address)}
              onPick={(address) =>
                setBeneficiaries((prev) => {
                  const empty = prev.findIndex((b) => !b.address.trim());
                  return empty >= 0
                    ? prev.map((b, i) => (i === empty ? { ...b, address } : b))
                    : [...prev, { address, percentage: 0 }];
                })
              }
            />
            <p className="text-xs text-will-light/50">
              <a href="/address-book" className="underline">Manage your address book</a>
            </p>
            <BeneficiaryForm value={beneficiaries} onChange={setBeneficiaries} />
          </div>
        ) : null}

        {step === 2 ? (
          <fieldset className="space-y-6">
            <div>
              <legend className="text-sm font-medium text-will-light">Check-in period</legend>
              <HelpTooltip label={FIELD_HELP.checkinPeriod.label} text={FIELD_HELP.checkinPeriod.text} docsHref={FIELD_HELP_DOCS} />
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Check-in period options">
                {CHECKIN_OPTIONS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setCheckinPeriodDays(days)}
                    aria-pressed={checkinPeriodDays === days}
                    className={`rounded-full px-4 py-1.5 text-sm transition ${
                      checkinPeriodDays === days
                        ? 'bg-will-purple text-white'
                        : 'border border-white/20 text-will-light/70 hover:border-white/40'
                    }`}
                  >
                    {days} days
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-col gap-2">
                <label htmlFor="custom-checkin" className="text-xs text-will-light/70">
                  Or enter a custom value (in days):
                </label>
                <input
                  id="custom-checkin"
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  value={checkinPeriodDays}
                  onChange={(e) => {
                    setCheckinPeriodError(null);
                    const parsed = parsePeriodInput(e.target.value);
                    if (parsed !== null) {
                      setCheckinPeriodDays(parsed);
                    }
                  }}
                  onBlur={(e) => {
                    const parsed = parsePeriodInput(e.target.value);
                    if (parsed === null) {
                      setCheckinPeriodError('Please enter a whole number of days between 1 and 3650.');
                    } else {
                      setCheckinPeriodError(null);
                      setCheckinPeriodDays(parsed);
                    }
                  }}
                  placeholder="Enter days"
                  aria-describedby={checkinPeriodError ? 'checkin-period-error' : undefined}
                  aria-invalid={checkinPeriodError !== null || fieldError?.field === 'checkin'}
                  className={`rounded-lg border bg-white/5 px-3 py-2 text-sm text-will-light placeholder:text-will-light/40 focus:border-will-purple focus:outline-none ${checkinPeriodError || fieldError?.field === 'checkin' ? 'border-red-400' : 'border-white/10'}`}
                />
                {checkinPeriodError ? (
                  <p id="checkin-period-error" role="alert" className="text-xs text-red-400">
                    {checkinPeriodError}
                  </p>
                ) : null}
              </div>
              {checkinPeriodUnsafe && (
                <div
                  className="rounded-lg border border-amber-400/40 bg-amber-400/5 px-3 py-3"
                  role="alert"
                  data-testid="checkin-period-warning"
                >
                  <p className="text-xs font-medium text-amber-400">Storage archival risk</p>
                  <p className="mt-1 text-xs text-amber-400/90">
                    This {checkinPeriodDays}-day check-in period exceeds the contract&apos;s storage safety window ({SAFE_CHECKIN_WINDOW_DAYS} days). Your will&apos;s on-chain data may be archived before your next check-in, making it inaccessible. Choose a period of {SAFE_CHECKIN_WINDOW_DAYS} days or fewer to continue.
                  </p>
                </div>
              )}
            </div>
            <div>
              <legend className="text-sm font-medium text-will-light">Grace period</legend>
              <HelpTooltip label={FIELD_HELP.gracePeriod.label} text={FIELD_HELP.gracePeriod.text} docsHref={FIELD_HELP_DOCS} />
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Grace period options">
                {GRACE_OPTIONS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setGracePeriodDays(days)}
                    aria-pressed={gracePeriodDays === days}
                    className={`rounded-full px-4 py-1.5 text-sm transition ${
                      gracePeriodDays === days
                        ? 'bg-will-purple text-white'
                        : 'border border-white/20 text-will-light/70 hover:border-white/40'
                    }`}
                  >
                    {days} days
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-col gap-2">
                <label htmlFor="custom-grace" className="text-xs text-will-light/70">
                  Or enter a custom value (in days):
                </label>
                <input
                  id="custom-grace"
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  value={gracePeriodDays}
                  onChange={(e) => {
                    setGracePeriodError(null);
                    const parsed = parsePeriodInput(e.target.value);
                    if (parsed !== null) {
                      setGracePeriodDays(parsed);
                    }
                  }}
                  onBlur={(e) => {
                    const parsed = parsePeriodInput(e.target.value);
                    if (parsed === null) {
                      setGracePeriodError('Please enter a whole number of days between 1 and 3650.');
                    } else {
                      setGracePeriodError(null);
                      setGracePeriodDays(parsed);
                    }
                  }}
                  placeholder="Enter days"
                  aria-describedby={gracePeriodError ? 'grace-period-error' : undefined}
                  aria-invalid={gracePeriodError !== null || fieldError?.field === 'grace'}
                  className={`rounded-lg border bg-white/5 px-3 py-2 text-sm text-will-light placeholder:text-will-light/40 focus:border-will-purple focus:outline-none ${gracePeriodError || fieldError?.field === 'grace' ? 'border-red-400' : 'border-white/10'}`}
                />
                {gracePeriodError ? (
                  <p id="grace-period-error" role="alert" className="text-xs text-red-400">
                    {gracePeriodError}
                  </p>
                ) : null}
              </div>
              {graceRelationError ? (
                <p id="grace-relation-error" role="alert" className="mt-2 text-xs text-red-400">
                  {graceRelationError}
                </p>
              ) : null}
            </div>
            <div className="rounded-lg border border-white/10 bg-white/5 p-4 text-sm text-will-light/80" data-testid="timing-timeline">
              <p className="font-medium text-will-light">What happens if you miss a check-in</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5">
                <li>You must check in at least once every {checkinPeriodDays} days.</li>
                <li>
                  If a check-in deadline passes, anyone can start the {gracePeriodDays}-day grace period.
                </li>
                <li>
                  If you check in during the grace period, the will stays active. If you do not, your funds are
                  released to your beneficiaries.
                </li>
              </ol>
              <p className="mt-3 text-xs text-will-light/70">
                Example: you check in today. If you then stay inactive, your check-in is due in {checkinPeriodDays}{' '}
                days, and your funds are released {checkinPeriodDays + gracePeriodDays} days from today (
                {checkinPeriodDays} + {gracePeriodDays}) unless you check in before then.
              </p>
              <p className="mt-2 text-xs">
                <a href="/faq" target="_blank" rel="noopener noreferrer" className="text-will-purple hover:underline">
                  Learn more about check-in and grace periods
                </a>
              </p>
            </div>
          </fieldset>
        ) : null}

        {step === 3 ? (
          <>
            <AddressBookPicker
              label="Pick a guardian from your address book"
              exclude={guardians}
              onPick={(address) =>
                setGuardians((prev) => {
                  const empty = prev.findIndex((g) => !g.trim());
                  if (empty >= 0) return prev.map((g, i) => (i === empty ? address : g));
                  return prev.length < MAX_GUARDIANS ? [...prev, address] : prev;
                })
              }
            />
            <GuardianForm
              guardians={guardians}
              guardianIds={stableGuardianIds}
              resolvedGuardians={resolvedGuardians}
              guardianResolutionError={guardianResolutionError}
              resolvingGuardianId={resolvingGuardianId}
              rowErrors={guardianRowErrors}
              topError={guardianTopError}
              blankGuardianIndices={blankGuardianIndices}
              ownerAddress={ownerAddress}
              onAdd={addGuardian}
              onRemove={removeGuardian}
              onUpdate={updateGuardian}
              onResolve={resolveGuardianAddress}
            />
            {guardianBeneficiaryOverlap.length > 0 ? (
              <p className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs text-amber-400" role="status">
                {guardianBeneficiaryOverlap.length === 1
                  ? '1 guardian is also listed as a beneficiary — this changes who can vote to trigger an early release of funds they themselves stand to receive.'
                  : `${guardianBeneficiaryOverlap.length} guardians are also listed as beneficiaries — this changes who can vote to trigger an early release of funds they themselves stand to receive.`}
              </p>
            ) : null}
          </>
        ) : null}

        {step === 4 ? (
          <div className="space-y-4 text-sm">
            <h3 className="font-semibold text-will-light">Review</h3>
            <dl className="space-y-2">
              <div className="flex justify-between">
                <dt className="text-will-light/60">Amount</dt>
                <dd className="text-will-light">
                  {(() => {
                    try {
                      return amount ? formatUSDC(toStroops(amount)) : '0.00';
                    } catch {
                      return '0.00';
                    }
                  })()} USDC
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-will-light/60">Check-in period</dt>
                <dd className="text-will-light">{checkinPeriodDays} days</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-will-light/60">Grace period</dt>
                <dd className="text-will-light">{gracePeriodDays} days</dd>
              </div>
              <div>
                <dt className="mb-1 text-will-light/60">Beneficiaries</dt>
                <dd className="space-y-1">
                  {beneficiaries.map((b, i) => (
                    <div key={i} className="flex justify-between font-mono text-xs text-will-light">
                      <span>{b.address ? truncateAddress(b.address) : '—'}</span>
                      <span>{b.percentage}%</span>
                    </div>
                  ))}
                </dd>
              </div>
              {guardians.filter((g) => g.trim() !== '').length > 0 ? (
                <div>
                  <dt className="mb-1 text-will-light/60">Guardians</dt>
                  <dd className="space-y-1">
                    {guardians
                      .filter((g) => g.trim() !== '')
                      .map((g, i) => (
                        <div key={i} className="font-mono text-xs text-will-light">
                          {truncateAddress(g)}
                        </div>
                      ))}
                  </dd>
                  <p className="mt-2 text-xs text-will-light/50">
                    Any {GUARDIAN_THRESHOLD} of your guardians can force an early release if you&apos;re incapacitated.
                  </p>
                  {guardianBeneficiaryOverlap.length > 0 ? (
                    <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs text-amber-400" role="status">
                      {guardianBeneficiaryOverlap.length === 1
                        ? '1 guardian is also listed as a beneficiary — this changes who can vote to trigger an early release of funds they themselves stand to receive.'
                        : `${guardianBeneficiaryOverlap.length} guardians are also listed as beneficiaries — this changes who can vote to trigger an early release of funds they themselves stand to receive.`}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </dl>
          </div>
        ) : null}
        </div>
      )}

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      {!cloneError && step < STEP_LABELS.length - 1 && !canGoNext && (
        <div id="step-invalid-hint" role="alert" className="space-y-1 text-xs text-red-400">
          <p>Fix the highlighted fields on this step to continue.</p>
          {stepProblems.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4">
              {stepProblems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
      {!cloneError && (
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0 || submitting}
          className="w-full rounded-full border border-white/20 px-5 py-2 text-sm text-will-light/70 transition hover:border-white/40 disabled:opacity-40 sm:w-auto"
        >
          Back
        </button>
        {step < STEP_LABELS.length - 1 ? (
          <button
            type="button"
            onClick={() => {
              // Never advance past a step whose fields are invalid.
              if (!canGoNext) return;
              setStep((s) => Math.min(STEP_LABELS.length - 1, s + 1));
            }}
            disabled={!canGoNext}
            aria-describedby={!canGoNext ? 'step-invalid-hint' : undefined}
            className="w-full rounded-full bg-will-purple px-5 py-2 text-sm font-medium text-white transition hover:bg-will-purple/90 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
          >
            Next
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSubmit}
            disabled={
              submitting ||
              resolvingOnSubmit ||
              guardianTopError !== null ||
              !isAmountValid ||
              checkinPeriodUnsafe
            }
            className="w-full rounded-full bg-will-purple px-5 py-2 text-sm font-medium text-white transition hover:bg-will-purple/90 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          >
            {resolvingOnSubmit ? 'Resolving addresses…' : submitting ? 'Creating…' : 'Create Will'}
          </button>
        )}
      </div>
      )}
    </div>
  );
}

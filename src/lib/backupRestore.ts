export interface BackupSnapshot {
  backupId: string;
  createdAtIso: string;
  willIds: string[];
  checksum: string;
}

export interface RestoreProgress {
  step: "validate" | "decrypt" | "apply" | "complete";
  percent: number;
  restoredCount: number;
}

export function createBackupSnapshot(
  willIds: string[],
  createdAtIso = new Date().toISOString(),
): BackupSnapshot {
  const sorted = [...willIds].sort();
  return {
    backupId: `bak-${createdAtIso.slice(0, 10)}-${sorted.length}`,
    createdAtIso,
    willIds: sorted,
    checksum: `chk-${sorted.join("|").length}-${sorted.length}`,
  };
}

export function runRestoreWizardStep(
  snapshot: BackupSnapshot,
  step: RestoreProgress["step"],
): RestoreProgress {
  const percentMap: Record<RestoreProgress["step"], number> = {
    validate: 25,
    decrypt: 50,
    apply: 75,
    complete: 100,
  };
  return {
    step,
    percent: percentMap[step],
    restoredCount: step === "complete" ? snapshot.willIds.length : 0,
  };
}

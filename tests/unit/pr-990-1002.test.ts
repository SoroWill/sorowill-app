import { describe, expect, it } from "vitest";
import { reconcileMobileSync } from "@/lib/mobileAppSync";
import { createBackupSnapshot, runRestoreWizardStep } from "@/lib/backupRestore";
import { compareWillVersions, mergeWillVersions } from "@/lib/willComparison";
import { mergeAndRankHybridSearch } from "@/lib/hybridSearch";

describe("SoroWill PR #990, #998, #999, #1002", () => {
  it("reconciles mobile sync with conflict resolution and offline queue (#1002)", () => {
    const res = reconcileMobileSync(
      [{ id: "w1", version: 2, updatedAtIso: "2026-12-19T00:00:00Z", payload: { title: "New" } }],
      [{ id: "w1", version: 1, updatedAtIso: "2026-12-18T00:00:00Z", payload: { title: "Old" } }],
      [{ id: "w2", version: 1, updatedAtIso: "2026-12-19T00:00:00Z", payload: { title: "Offline" } }],
    );
    expect(res.merged).toHaveLength(2);
    expect(res.conflictsResolved[0]).toEqual({ id: "w1", winner: "client" });
    expect(res.queuedOfflineCount).toBe(1);
  });

  it("creates backups and tracks restore wizard progress (#999)", () => {
    const snap = createBackupSnapshot(["w2", "w1"], "2026-12-19T00:00:00Z");
    const step = runRestoreWizardStep(snap, "complete");
    expect(step.percent).toBe(100);
    expect(step.restoredCount).toBe(2);
  });

  it("compares and merges will versions (#998)", () => {
    const left = { version: 1, fields: { title: "Will v1", lockDays: 30 } };
    const right = { version: 2, fields: { title: "Will v2", lockDays: 30 } };
    const diffs = compareWillVersions(left, right);
    expect(diffs.find((d) => d.field === "title")?.status).toBe("modified");
    expect(mergeWillVersions(left, right, ["title"]).title).toBe("Will v2");
  });

  it("merges and ranks hybrid keyword + semantic search results (#990)", () => {
    const ranked = mergeAndRankHybridSearch(
      [{ id: "w1", title: "Trust", score: 0.9 }],
      [
        { id: "w1", title: "Trust", score: 0.8 },
        { id: "w2", title: "Estate", score: 0.95 },
      ],
    );
    expect(ranked[0].id).toBe("w1");
  });
});

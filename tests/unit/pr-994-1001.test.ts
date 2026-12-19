import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { generateComplianceReport, scheduleComplianceReport } from "@/lib/complianceReports";
import { exportAuditLogs, filterAuditLogs } from "@/lib/auditLogViewer";
import {
  buildBeneficiaryDashboardSummary,
  getAvailableBeneficiaryActions,
} from "@/lib/beneficiaryDashboard";

describe("SoroWill PR #994, #997, #1000, #1001", () => {
  it("generates JSON/CSV compliance reports and schedules recurring runs (#1001)", () => {
    const entries = [
      {
        willId: "will-1",
        owner: "GABC",
        jurisdiction: "US",
        verifiedAt: "2026-12-18T00:00:00.000Z",
        status: "compliant" as const,
      },
    ];
    const jsonReport = generateComplianceReport(entries, "json", "2026-12-19T00:00:00.000Z");
    const csvReport = generateComplianceReport(entries, "csv", "2026-12-19T00:00:00.000Z");
    const schedule = scheduleComplianceReport("weekly", "csv", "compliance@sorowill.org");

    expect(jsonReport.totalRecords).toBe(1);
    expect(csvReport.content).toContain("willId,owner,jurisdiction,verifiedAt,status");
    expect(schedule.nextRunAt).toBe("2026-12-26T00:00:00.000Z");
  });

  it("filters and exports audit logs in JSON and CSV (#1000)", () => {
    const logs = [
      {
        id: "log-1",
        willId: "will-1",
        actor: "alice",
        action: "will_created" as const,
        timestamp: "2026-12-17T10:00:00.000Z",
        summary: "Created will",
      },
      {
        id: "log-2",
        willId: "will-1",
        actor: "bob",
        action: "claim_executed" as const,
        timestamp: "2026-12-18T12:00:00.000Z",
        summary: "Claimed allocation",
      },
    ];
    const filtered = filterAuditLogs(logs, { action: "claim_executed" });
    expect(filtered).toHaveLength(1);
    expect(exportAuditLogs(filtered, "csv")).toContain("log-2,will-1,bob,claim_executed");
  });

  it("builds beneficiary status dashboard with timeline and available actions (#997)", () => {
    expect(getAvailableBeneficiaryActions("pending_verification")).toEqual(["verify_identity"]);
    expect(getAvailableBeneficiaryActions("claimable")).toEqual(["claim_allocation"]);

    const summary = buildBeneficiaryDashboardSummary([
      {
        beneficiaryId: "ben-1",
        willId: "will-1",
        displayName: "Ada",
        allocationPercent: 50,
        state: "claimable",
        timeline: [{ timestamp: "2026-12-18T00:00:00.000Z", label: "Unlocked", completed: true }],
      },
    ]);
    expect(summary.claimableCount).toBe(1);
    expect(summary.items[0].availableActions).toEqual(["claim_allocation"]);
  });

  it("documents Search API query syntax, filters, and examples (#994)", () => {
    const doc = readFileSync(resolve(process.cwd(), "docs/SEARCH_API.md"), "utf8");
    expect(doc).toContain("GET /api/v1/search");
    expect(doc).toContain("## Query Syntax");
    expect(doc).toContain("## Examples");
  });
});

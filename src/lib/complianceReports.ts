export type ComplianceFormat = "json" | "csv";
export type ScheduleCadence = "daily" | "weekly" | "monthly";

export interface ComplianceEntry {
  willId: string;
  owner: string;
  jurisdiction: string;
  verifiedAt: string;
  status: "compliant" | "review_required";
}

export interface ComplianceSchedule {
  scheduleId: string;
  cadence: ScheduleCadence;
  format: ComplianceFormat;
  recipient: string;
  nextRunAt: string;
}

export interface GeneratedComplianceReport {
  reportId: string;
  generatedAt: string;
  format: ComplianceFormat;
  totalRecords: number;
  content: string;
}

export function generateComplianceReport(
  entries: ComplianceEntry[],
  format: ComplianceFormat,
  generatedAt = new Date().toISOString(),
): GeneratedComplianceReport {
  const reportId = `comp-${generatedAt.slice(0, 10)}-${entries.length}`;
  if (format === "csv") {
    const header = "willId,owner,jurisdiction,verifiedAt,status";
    const rows = entries.map(
      (e) => `${e.willId},${e.owner},${e.jurisdiction},${e.verifiedAt},${e.status}`,
    );
    return {
      reportId,
      generatedAt,
      format,
      totalRecords: entries.length,
      content: [header, ...rows].join("\n"),
    };
  }

  return {
    reportId,
    generatedAt,
    format: "json",
    totalRecords: entries.length,
    content: JSON.stringify({ reportId, generatedAt, entries }, null, 2),
  };
}

export function scheduleComplianceReport(
  cadence: ScheduleCadence,
  format: ComplianceFormat,
  recipient: string,
  fromDate = new Date("2026-12-19T00:00:00.000Z"),
): ComplianceSchedule {
  if (!recipient.includes("@")) {
    throw new Error("A valid recipient email is required.");
  }
  const next = new Date(fromDate.getTime());
  const days = cadence === "daily" ? 1 : cadence === "weekly" ? 7 : 30;
  next.setUTCDate(next.getUTCDate() + days);

  return {
    scheduleId: `sched-${cadence}-${format}`,
    cadence,
    format,
    recipient,
    nextRunAt: next.toISOString(),
  };
}

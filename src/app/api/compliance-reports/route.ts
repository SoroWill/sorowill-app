import { NextRequest, NextResponse } from "next/server";
import {
  generateComplianceReport,
  scheduleComplianceReport,
  type ComplianceEntry,
  type ComplianceFormat,
  type ScheduleCadence,
} from "@/lib/complianceReports";

const DEFAULT_ENTRIES: ComplianceEntry[] = [
  {
    willId: "will-001",
    owner: "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI",
    jurisdiction: "US",
    verifiedAt: "2026-12-18T10:00:00.000Z",
    status: "compliant",
  },
];

export async function GET(request: NextRequest) {
  const formatParam = request.nextUrl.searchParams.get("format");
  const format: ComplianceFormat = formatParam === "csv" ? "csv" : "json";
  const report = generateComplianceReport(DEFAULT_ENTRIES, format);
  return NextResponse.json(report, { status: 200 });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    cadence?: ScheduleCadence;
    format?: ComplianceFormat;
    recipient?: string;
    entries?: ComplianceEntry[];
  };

  if (body.cadence && body.recipient) {
    const schedule = scheduleComplianceReport(
      body.cadence,
      body.format ?? "json",
      body.recipient,
    );
    return NextResponse.json({ schedule }, { status: 201 });
  }

  const report = generateComplianceReport(
    body.entries ?? DEFAULT_ENTRIES,
    body.format ?? "json",
  );
  return NextResponse.json(report, { status: 200 });
}

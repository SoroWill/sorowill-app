export type BeneficiaryState = "pending_verification" | "active" | "claimable" | "claimed";

export interface BeneficiaryTimelineEvent {
  timestamp: string;
  label: string;
  completed: boolean;
}

export interface BeneficiaryDashboardItem {
  beneficiaryId: string;
  willId: string;
  displayName: string;
  allocationPercent: number;
  state: BeneficiaryState;
  timeline: BeneficiaryTimelineEvent[];
}

export type BeneficiaryAction = "verify_identity" | "claim_allocation" | "download_receipt";

export function getAvailableBeneficiaryActions(state: BeneficiaryState): BeneficiaryAction[] {
  switch (state) {
    case "pending_verification":
      return ["verify_identity"];
    case "active":
      return [];
    case "claimable":
      return ["claim_allocation"];
    case "claimed":
      return ["download_receipt"];
  }
}

export function buildBeneficiaryDashboardSummary(items: BeneficiaryDashboardItem[]) {
  return {
    total: items.length,
    claimableCount: items.filter((i) => i.state === "claimable").length,
    claimedCount: items.filter((i) => i.state === "claimed").length,
    items: items.map((item) => ({
      ...item,
      availableActions: getAvailableBeneficiaryActions(item.state),
    })),
  };
}

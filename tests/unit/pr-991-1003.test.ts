import { describe, expect, it } from "vitest";
import { approveDeviceLink, createDeviceLinkChallenge } from "@/lib/crossDeviceSignIn";
import { SearchPerformanceMonitor } from "@/lib/searchMonitoring";
import { SearchResultCache } from "@/lib/searchCache";
import { rankPersonalizedResults, recordSearchClick } from "@/lib/searchPersonalization";

describe("SoroWill PR #991, #992, #993, #1003", () => {
  it("links devices and syncs sessions with HMAC verification (#1003)", () => {
    const challenge = createDeviceLinkChallenge("user-1", "fp-abc", "secret-key", 1_000, 60_000);
    const session = approveDeviceLink(challenge, "dev-2", "secret-key", 10_000);
    expect(session.userId).toBe("user-1");
    expect(session.deviceId).toBe("dev-2");
    expect(() => approveDeviceLink(challenge, "dev-2", "wrong-secret", 10_000)).toThrow();
  });

  it("monitors search query timing and raises latency/zero-result alerts (#993)", () => {
    const monitor = new SearchPerformanceMonitor();
    monitor.record({ query: "trust", durationMs: 650, resultCount: 0, timestampMs: 1_000 });
    const alerts = monitor.evaluateAlerts(500, 0.5);
    expect(alerts.map((a) => a.type)).toEqual(["high_latency", "zero_results_spike"]);
  });

  it("caches search results with TTL expiration and tag invalidation (#992)", () => {
    const cache = new SearchResultCache<string[]>();
    cache.set("q=will", ["will-1"], 1_000, ["will-1"], 5_000);
    expect(cache.get("q=will", 5_500)).toEqual(["will-1"]);
    expect(cache.get("q=will", 6_500)).toBeUndefined();

    cache.set("q=other", ["will-2"], 5_000, ["will-2"], 5_000);
    expect(cache.invalidateByTag("will-2")).toBe(1);
  });

  it("personalizes search ranking from user preferences and click history (#991)", () => {
    let prefs = { preferredCategories: {}, clickedItemIds: {} };
    prefs = recordSearchClick(prefs, { id: "w2", category: "trust" });
    const ranked = rankPersonalizedResults(
      [
        { id: "w1", category: "estate", baseScore: 1.0 },
        { id: "w2", category: "trust", baseScore: 0.9 },
      ],
      prefs,
    );
    expect(ranked[0].id).toBe("w2");
  });
});

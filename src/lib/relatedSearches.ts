const DEFAULT_TOP_N = 5;

/**
 * Split a query into lowercase tokens, discarding empty strings.
 */
function tokenize(query: string): string[] {
  return query.toLowerCase().split(/\W+/).filter(Boolean);
}

/**
 * Count the number of tokens shared between two token sets.
 */
function sharedTokenCount(a: string[], b: string[]): number {
  const setA = new Set(a);
  return b.filter((t) => setA.has(t)).length;
}

/**
 * Compute a simple character-level edit distance (Levenshtein) between two
 * strings. Used as a secondary relevance signal when queries share no tokens.
 */
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * Compute a relevance score for `candidate` relative to `query`.
 *
 * Scoring rules (higher = more relevant):
 * 1. Shared token count × 10 — the primary signal.
 * 2. Substring overlap bonus: +3 if `candidate` contains `query`, or +1 if
 *    `query` contains `candidate`.
 * 3. Edit-distance penalty: subtract `editDistance / 100` so that among
 *    candidates with the same token overlap the closer one ranks higher.
 *
 * Returns -1 when the candidate has no detectable relation to the query.
 */
function relevanceScore(query: string, candidate: string): number {
  const qTokens = tokenize(query);
  const cTokens = tokenize(candidate);

  const shared = sharedTokenCount(qTokens, cTokens);

  const qNorm = query.toLowerCase().trim();
  const cNorm = candidate.toLowerCase().trim();

  let score = shared * 10;

  if (cNorm.includes(qNorm)) {
    score += 3;
  } else if (qNorm.includes(cNorm)) {
    score += 1;
  }

  if (score > 0) {
    score -= editDistance(qNorm, cNorm) / 100;
  }

  return score > 0 ? score : -1;
}

/**
 * Find and rank queries from `allQueries` that are related to `query`.
 *
 * - Scores each candidate using shared token count, substring overlap, and
 *   edit distance.
 * - Excludes the query itself (case-insensitive) and candidates with no
 *   detectable relation (score === -1).
 * - Returns up to `topN` results, ordered from most to least relevant.
 */
export function getRelatedSearches(
  query: string,
  allQueries: string[],
  topN: number = DEFAULT_TOP_N,
): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const scored: { candidate: string; score: number }[] = [];

  for (const candidate of allQueries) {
    if (candidate.trim().toLowerCase() === trimmed.toLowerCase()) continue;

    const score = relevanceScore(trimmed, candidate);
    if (score !== -1) {
      scored.push({ candidate, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topN).map((entry) => entry.candidate);
}

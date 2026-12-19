export interface HybridDocument {
  id: string;
  title: string;
  keywordScore: number;
  semanticScore: number;
}

export interface HybridRankedResult extends HybridDocument {
  combinedScore: number;
}

export function mergeAndRankHybridSearch(
  keywordResults: Array<{ id: string; title: string; score: number }>,
  semanticResults: Array<{ id: string; title: string; score: number }>,
  keywordWeight = 0.5,
  semanticWeight = 0.5,
): HybridRankedResult[] {
  const byId = new Map<string, HybridDocument>();

  for (const k of keywordResults) {
    byId.set(k.id, {
      id: k.id,
      title: k.title,
      keywordScore: k.score,
      semanticScore: 0,
    });
  }

  for (const s of semanticResults) {
    const existing = byId.get(s.id);
    if (existing) {
      existing.semanticScore = s.score;
    } else {
      byId.set(s.id, {
        id: s.id,
        title: s.title,
        keywordScore: 0,
        semanticScore: s.score,
      });
    }
  }

  return Array.from(byId.values())
    .map((doc) => ({
      ...doc,
      combinedScore: doc.keywordScore * keywordWeight + doc.semanticScore * semanticWeight,
    }))
    .sort((a, b) => b.combinedScore - a.combinedScore);
}

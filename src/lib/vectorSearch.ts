export interface VectorRecord {
  id: string;
  embedding: number[];
  metadata: Record<string, string>;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function searchVectors(
  queryEmbedding: number[],
  records: VectorRecord[],
  filter: Record<string, string> = {},
  topK = 10,
) {
  return records
    .filter((r) => Object.entries(filter).every(([k, v]) => r.metadata[k] === v))
    .map((r) => ({ ...r, score: cosineSimilarity(queryEmbedding, r.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

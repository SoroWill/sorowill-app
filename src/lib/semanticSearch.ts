import { searchVectors, type VectorRecord } from "./vectorSearch.ts";

export function embedTextDeterministic(text: string): number[] {
  const tokens = text.toLowerCase().split(/\W+/).filter(Boolean);
  const dims = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const token of tokens) {
    let hash = 0;
    for (let i = 0; i < token.length; i += 1) {
      hash = (hash * 31 + token.charCodeAt(i)) >>> 0;
    }
    dims[hash % dims.length] += 1;
  }
  return dims;
}

export function runSemanticSearch(
  query: string,
  documents: Array<{ id: string; text: string; metadata: Record<string, string> }>,
  filter: Record<string, string> = {},
  topK = 10,
) {
  const records: VectorRecord[] = documents.map((d) => ({
    id: d.id,
    embedding: embedTextDeterministic(d.text),
    metadata: d.metadata,
  }));
  return searchVectors(embedTextDeterministic(query), records, filter, topK);
}

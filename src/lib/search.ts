export interface SearchDocument {
  id: string;
  title: string;
  content: string;
  tags?: string[];
}

interface IndexedDocument extends SearchDocument {
  tokens: Map<string, number>;
  length: number;
}

export interface SearchResult {
  document: SearchDocument;
  score: number;
  matchedTerms: string[];
}

const TOKEN_RE = /[a-z0-9]+/gi;

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(TOKEN_RE) ?? []).filter(Boolean);
}

export function parseQuery(query: string): string[] {
  const terms = tokenize(query);
  return Array.from(new Set(terms));
}

export class SearchIndex {
  private docs: IndexedDocument[] = [];
  private docFreq = new Map<string, number>();

  add(doc: SearchDocument): void {
    const tokens = new Map<string, number>();
    const all = [
      ...tokenize(doc.title),
      ...tokenize(doc.content),
      ...(doc.tags ?? []).flatMap(tokenize),
    ];
    for (const token of all) {
      tokens.set(token, (tokens.get(token) ?? 0) + 1);
    }
    for (const token of tokens.keys()) {
      this.docFreq.set(token, (this.docFreq.get(token) ?? 0) + 1);
    }
    this.docs.push({ ...doc, tokens, length: all.length });
  }

  addAll(docs: SearchDocument[]): void {
    for (const doc of docs) this.add(doc);
  }

  search(query: string): SearchResult[] {
    const terms = parseQuery(query);
    if (terms.length === 0) return [];

    const totalDocs = this.docs.length;
    const avgLength =
      totalDocs === 0
        ? 0
        : this.docs.reduce((sum, d) => sum + d.length, 0) / totalDocs;
    const k1 = 1.5;
    const b = 0.75;

    const results: SearchResult[] = [];
    for (const doc of this.docs) {
      let score = 0;
      const matchedTerms: string[] = [];
      for (const term of terms) {
        const tf = doc.tokens.get(term) ?? 0;
        if (tf === 0) continue;
        matchedTerms.push(term);
        const df = this.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
        const norm = tf * (k1 + 1) / (tf + k1 * (1 - b + b * (doc.length / (avgLength || 1))));
        score += idf * norm;
      }
      if (matchedTerms.length > 0) {
        results.push({
          document: {
            id: doc.id,
            title: doc.title,
            content: doc.content,
            tags: doc.tags,
          },
          score,
          matchedTerms,
        });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results;
  }
}

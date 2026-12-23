import { cosineSimilarity } from "./vectorSearch.ts";

export interface ClusterItem {
  id: string;
  embedding: number[];
  metadata?: Record<string, string>;
}

export interface Cluster {
  id: string;
  itemIds: string[];
  centroid: number[];
  cohesion: number;
}

export interface ClusterMetrics {
  itemCount: number;
  clusterCount: number;
  averageClusterSize: number;
  largestClusterSize: number;
  silhouetteScore: number;
  averageCohesion: number;
}

export interface ClusterResult {
  clusters: Cluster[];
  metrics: ClusterMetrics;
}

export interface ClusterOptions {
  /** Maximum number of clusters to produce. Defaults to sqrt(n). */
  maxClusters?: number;
  /** Maximum k-means refinement iterations. Defaults to 25. */
  maxIterations?: number;
  /** Minimum cosine similarity for an item to join a cluster. Defaults to 0.5. */
  similarityThreshold?: number;
}

function meanVector(vectors: number[][]): number[] {
  if (vectors.length === 0) return [];
  const dims = vectors[0].length;
  const centroid = new Array<number>(dims).fill(0);
  for (const vector of vectors) {
    for (let i = 0; i < dims; i += 1) centroid[i] += vector[i] ?? 0;
  }
  return centroid.map((value) => value / vectors.length);
}

function cohesionOf(vectors: number[][], centroid: number[]): number {
  if (vectors.length === 0) return 0;
  const total = vectors.reduce((sum, vector) => sum + cosineSimilarity(vector, centroid), 0);
  return total / vectors.length;
}

function silhouette(items: ClusterItem[], clusters: Cluster[]): number {
  if (clusters.length < 2 || items.length < 2) return 0;
  const byId = new Map(items.map((item) => [item.id, item]));
  let total = 0;
  let counted = 0;

  for (const cluster of clusters) {
    for (const id of cluster.itemIds) {
      const item = byId.get(id);
      if (!item) continue;
      const own = cluster.itemIds.filter((other) => other !== id);
      const a =
        own.length === 0
          ? 0
          : own.reduce((sum, other) => sum + cosineSimilarity(item.embedding, byId.get(other)!.embedding), 0) /
            own.length;
      let b = Infinity;
      for (const other of clusters) {
        if (other.id === cluster.id || other.itemIds.length === 0) continue;
        const mean =
          other.itemIds.reduce(
            (sum, otherId) => sum + cosineSimilarity(item.embedding, byId.get(otherId)!.embedding),
            0,
          ) / other.itemIds.length;
        if (mean < b) b = mean;
      }
      if (!Number.isFinite(b)) continue;
      const denom = Math.max(a, b);
      total += denom === 0 ? 0 : (b - a) / denom;
      counted += 1;
    }
  }

  return counted === 0 ? 0 : total / counted;
}

/**
 * Groups similar items into clusters using greedy centroid seeding followed by
 * k-means refinement over cosine similarity.
 */
export function clusterItems(items: ClusterItem[], options: ClusterOptions = {}): ClusterResult {
  const maxIterations = options.maxIterations ?? 25;
  const similarityThreshold = options.similarityThreshold ?? 0.5;
  const maxClusters = options.maxClusters ?? Math.max(1, Math.round(Math.sqrt(items.length)));

  if (items.length === 0) {
    return {
      clusters: [],
      metrics: {
        itemCount: 0,
        clusterCount: 0,
        averageClusterSize: 0,
        largestClusterSize: 0,
        silhouetteScore: 0,
        averageCohesion: 0,
      },
    };
  }

  // Seed centroids greedily: pick the item least similar to existing centroids.
  const centroids: number[][] = [items[0].embedding.slice()];
  while (centroids.length < Math.min(maxClusters, items.length)) {
    let candidate: number[] | null = null;
    let worst = Infinity;
    for (const item of items) {
      const best = Math.max(...centroids.map((centroid) => cosineSimilarity(item.embedding, centroid)));
      if (best < worst) {
        worst = best;
        candidate = item.embedding;
      }
    }
    if (!candidate || worst >= similarityThreshold) break;
    centroids.push(candidate.slice());
  }

  let assignments = new Array<number>(items.length).fill(0);
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let changed = false;
    const next = items.map((item) => {
      let bestIndex = 0;
      let bestScore = -Infinity;
      centroids.forEach((centroid, index) => {
        const score = cosineSimilarity(item.embedding, centroid);
        if (score > bestScore) {
          bestScore = score;
          bestIndex = index;
        }
      });
      return bestIndex;
    });
    for (let i = 0; i < next.length; i += 1) {
      if (next[i] !== assignments[i]) changed = true;
    }
    assignments = next;
    for (let c = 0; c < centroids.length; c += 1) {
      const members = items.filter((_, index) => assignments[index] === c).map((item) => item.embedding);
      if (members.length > 0) centroids[c] = meanVector(members);
    }
    if (!changed) break;
  }

  const clusters: Cluster[] = [];
  for (let c = 0; c < centroids.length; c += 1) {
    const members = items.filter((_, index) => assignments[index] === c);
    if (members.length === 0) continue;
    const centroid = meanVector(members.map((item) => item.embedding));
    clusters.push({
      id: `cluster-${clusters.length + 1}`,
      itemIds: members.map((item) => item.id),
      centroid,
      cohesion: cohesionOf(
        members.map((item) => item.embedding),
        centroid,
      ),
    });
  }

  const sizes = clusters.map((cluster) => cluster.itemIds.length);
  const metrics: ClusterMetrics = {
    itemCount: items.length,
    clusterCount: clusters.length,
    averageClusterSize: clusters.length === 0 ? 0 : items.length / clusters.length,
    largestClusterSize: sizes.length === 0 ? 0 : Math.max(...sizes),
    silhouetteScore: silhouette(items, clusters),
    averageCohesion:
      clusters.length === 0 ? 0 : clusters.reduce((sum, cluster) => sum + cluster.cohesion, 0) / clusters.length,
  };

  return { clusters, metrics };
}

// WP-V5-014 (step 12) — MinHash + LSH banding + connected components.
//
// REBUILD-ROADMAP II.7 specifies the method: "shingle into word 3-grams,
// MinHash-LSH similarity graph, connected components = clusters. Cluster id =
// span_hash of the medoid." Nothing here is imported: zero-dep, integer-only,
// and deterministic (fixed permutation seeds, insertion-ordered iteration
// only over arrays we sorted ourselves).

'use strict';

const { fnv1a32 } = require('./hash');

// 128 permutations / 32 bands x 4 rows. At r=4, b=32 the LSH S-curve has its
// steep region around J ≈ 0.4, which is the right recall/precision trade for
// SEC background prose: near-boilerplate restatements share far more than 40%
// of their 3-grams, genuinely different narrations share far less.
const NUM_HASHES = 128;
const BANDS = 32;
const ROWS_PER_BAND = NUM_HASHES / BANDS;

// A candidate pair from LSH is CONFIRMED only if its estimated Jaccard clears
// this bar — LSH proposes, the estimate disposes (no unverified merges).
const JACCARD_THRESHOLD = 0.5;

const MAX_U32 = 0xffffffff;

/**
 * MinHash signature of a shingle set.
 * @param {string[]} shingleList
 * @param {number} numHashes
 * @returns {Uint32Array} signature; MAX_U32 in every slot for an empty set
 */
function signature(shingleList, numHashes = NUM_HASHES) {
  const sig = new Uint32Array(numHashes).fill(MAX_U32);
  const uniq = [...new Set(shingleList)];
  for (const sh of uniq) {
    for (let i = 0; i < numHashes; i += 1) {
      // Fixed per-permutation seed: content-independent AND run-independent.
      const h = fnv1a32(sh, (0x9e3779b1 ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0);
      if (h < sig[i]) sig[i] = h;
    }
  }
  return sig;
}

/** Estimated Jaccard similarity = share of agreeing signature slots. */
function estimateJaccard(a, b) {
  let agree = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] === b[i]) agree += 1;
  return agree / a.length;
}

/** Exact Jaccard over two shingle sets (used to audit the estimator). */
function exactJaccard(a, b) {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  return inter / (A.size + B.size - inter);
}

/** Band keys for a signature (LSH buckets). */
function bandKeys(sig, bands = BANDS, rows = ROWS_PER_BAND) {
  const keys = [];
  for (let b = 0; b < bands; b += 1) {
    let s = '';
    for (let r = 0; r < rows; r += 1) s += `${sig[b * rows + r]},`;
    keys.push(`${b}:${fnv1a32(s, 0x1b873593).toString(16)}`);
  }
  return keys;
}

/** Disjoint-set union with path compression; deterministic by construction. */
function makeUnionFind(n) {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i += 1) parent[i] = i;
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== c) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    // Always attach the larger root to the smaller: the component
    // representative is then a pure function of membership, not of merge order.
    if (ra < rb) parent[rb] = ra;
    else parent[ra] = rb;
    return true;
  };
  return { find, union };
}

/**
 * Cluster items by MinHash-LSH similarity, connected components.
 *
 * @param {Array<{key: string, shingles: string[]}>} items — `key` must be
 *   stable and unique (we use span_hash); items are processed in the order
 *   given, and the caller sorts them, so the result is order-independent.
 * @param {{threshold?: number, numHashes?: number, bands?: number}} [opts]
 * @returns {{components: string[][], similarity: Map<string, number>,
 *   signatures: Map<string, Uint32Array>, candidatePairs: number,
 *   confirmedPairs: number}}
 */
function cluster(items, opts = {}) {
  const threshold = opts.threshold ?? JACCARD_THRESHOLD;
  const numHashes = opts.numHashes ?? NUM_HASHES;
  const bands = opts.bands ?? BANDS;
  const rows = Math.floor(numHashes / bands);

  const sorted = [...items].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const sigs = sorted.map((it) => signature(it.shingles, numHashes));
  const signatures = new Map(sorted.map((it, i) => [it.key, sigs[i]]));

  const buckets = new Map();
  sorted.forEach((it, i) => {
    for (const k of bandKeys(sigs[i], bands, rows)) {
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(i);
    }
  });

  const uf = makeUnionFind(sorted.length);
  const similarity = new Map();
  const seenPairs = new Set();
  let candidatePairs = 0;
  let confirmedPairs = 0;

  // Bucket keys sorted so the pair-visit order is deterministic (it does not
  // change the components, but it does make the audit counters reproducible).
  for (const key of [...buckets.keys()].sort()) {
    const members = buckets.get(key);
    if (members.length < 2) continue;
    for (let a = 0; a < members.length; a += 1) {
      for (let b = a + 1; b < members.length; b += 1) {
        const i = members[a];
        const j = members[b];
        const pk = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (seenPairs.has(pk)) continue;
        seenPairs.add(pk);
        candidatePairs += 1;
        const sim = estimateJaccard(sigs[i], sigs[j]);
        if (sim >= threshold) {
          confirmedPairs += 1;
          similarity.set(`${sorted[i].key}|${sorted[j].key}`, sim);
          uf.union(i, j);
        }
      }
    }
  }

  const byRoot = new Map();
  sorted.forEach((it, i) => {
    const r = uf.find(i);
    if (!byRoot.has(r)) byRoot.set(r, []);
    byRoot.get(r).push(it.key);
  });
  const components = [...byRoot.values()].map((c) => c.sort());
  components.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  return { components, similarity, signatures, candidatePairs, confirmedPairs };
}

/**
 * Medoid of a component: the member with the highest mean estimated
 * similarity to the rest. Ties break on the key (span_hash), so the medoid —
 * and therefore the cluster id — is a pure function of the member set.
 */
function medoid(componentKeys, signatures) {
  if (componentKeys.length === 1) return componentKeys[0];
  let best = null;
  let bestScore = -1;
  for (const k of [...componentKeys].sort()) {
    const sk = signatures.get(k);
    let total = 0;
    for (const o of componentKeys) {
      if (o === k) continue;
      total += estimateJaccard(sk, signatures.get(o));
    }
    const score = total / (componentKeys.length - 1);
    if (score > bestScore + 1e-12) {
      bestScore = score;
      best = k;
    }
  }
  return best;
}

/**
 * Cluster-stability mapping (II.7 stability contract): assign each NEW cluster
 * the id of the PRIOR cluster it overlaps most, so saved links survive a
 * recluster. Returns the id assignment plus the cluster_id_map rows.
 *
 * @param {Map<string, string[]>} newClusters newClusterId -> member span hashes
 * @param {Map<string, string[]>} priorClusters priorClusterId -> member span hashes
 * @returns {{assigned: Map<string,string>, map: Array<{old_cluster_id, new_cluster_id, overlap_share}>}}
 */
function mapClusterIds(newClusters, priorClusters) {
  const assigned = new Map();
  const map = [];
  if (!priorClusters || !priorClusters.size) {
    for (const id of newClusters.keys()) assigned.set(id, id);
    return { assigned, map };
  }
  const priorIndex = [...priorClusters.entries()].map(([id, members]) => ({ id, members: new Set(members) }));
  const takenPriorIds = new Set();
  // Deterministic order: largest new cluster first, ties on id.
  const order = [...newClusters.entries()].sort(
    (a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)
  );
  for (const [newId, members] of order) {
    let bestId = null;
    let bestShare = 0;
    for (const p of priorIndex) {
      if (takenPriorIds.has(p.id)) continue;
      let inter = 0;
      for (const m of members) if (p.members.has(m)) inter += 1;
      if (!inter) continue;
      const share = inter / new Set([...members, ...p.members]).size;
      if (share > bestShare + 1e-12 || (Math.abs(share - bestShare) <= 1e-12 && bestId !== null && p.id < bestId)) {
        bestShare = share;
        bestId = p.id;
      }
    }
    if (bestId) {
      takenPriorIds.add(bestId);
      assigned.set(newId, bestId);
      // An identity remap carries no information: the cluster kept its id, so
      // no saved link needs redirecting. Emitting it anyway would make an
      // unchanged republish look like a change (the row set, and therefore the
      // publish content hash, would differ between two identical runs) and
      // would grow cluster_id_map by one row per cluster per publish forever.
      if (bestId !== newId) {
        map.push({ old_cluster_id: bestId, new_cluster_id: newId, overlap_share: Math.round(bestShare * 1e6) / 1e6 });
      }
    } else {
      assigned.set(newId, newId);
    }
  }
  map.sort((a, b) => a.old_cluster_id.localeCompare(b.old_cluster_id) || a.new_cluster_id.localeCompare(b.new_cluster_id));
  return { assigned, map };
}

module.exports = {
  NUM_HASHES,
  BANDS,
  ROWS_PER_BAND,
  JACCARD_THRESHOLD,
  MAX_U32,
  signature,
  estimateJaccard,
  exactJaccard,
  bandKeys,
  makeUnionFind,
  cluster,
  medoid,
  mapClusterIds,
};

/**
 * Link Fault Diagnosis Engine.
 *
 * Precomputes all 64 multicast trees (each source → 63 destinations),
 * maps every delivery to the links it traverses, then diagnoses faulty
 * links from user-reported missing-packet symptoms.
 */
import type { Coord3D, MulticastTreeNode } from './types';
import { TOTAL_NODES, coordToGlobalId, globalIdToCoord } from './types';
import { computeMulticastTree } from './path-builder';

// ── Types ──────────────────────────────────────────────────────────────

export interface DiagnosisSymptom {
  destGid: number;
  receivedCount?: number;     // Mode A: packets received (out of 63)
  missingSources?: number[];  // Mode B: specific source gids not received
}

export interface CandidateLink {
  key: string;
  fromGid: number;
  toGid: number;
  dimension: 'x' | 'y' | 'z';
  score: number;              // how many missing deliveries this link explains
  totalAffected: number;      // total deliveries through this link
  explains: string[];         // "srcGid→destGid" pairs explained
}

export interface DiagnosisResult {
  candidates: CandidateLink[];
  unexplained: string[];      // deliveries not explained by top candidate
  perfectMatch: boolean;      // single link explains ALL symptoms
}

export interface CoverageData {
  /** link key → set of "srcGid-destGid" delivery keys */
  coverageMap: Map<string, Set<string>>;
  /** "srcGid-destGid" → list of link keys on its path */
  pathMap: Map<string, string[]>;
}

// ── Link key helpers ───────────────────────────────────────────────────

function makeLinkKey(aGid: number, bGid: number, dim: 'x' | 'y' | 'z'): string {
  const lo = Math.min(aGid, bGid);
  const hi = Math.max(aGid, bGid);
  return `${lo}-${hi}-${dim}`;
}

function parseLinkKey(key: string): { fromGid: number; toGid: number; dimension: 'x' | 'y' | 'z' } {
  const parts = key.split('-');
  return {
    fromGid: parseInt(parts[0]),
    toGid: parseInt(parts[1]),
    dimension: parts[2] as 'x' | 'y' | 'z',
  };
}

function linkDimension(a: Coord3D, b: Coord3D): 'x' | 'y' | 'z' {
  if (a.x !== b.x) return 'x';
  if (a.y !== b.y) return 'y';
  return 'z';
}

// ── Precomputation ─────────────────────────────────────────────────────

/**
 * Build coverage map: for all 64 sources, compute full multicast tree
 * and record which links each (src, dest) delivery traverses.
 */
export function buildCoverageMap(): CoverageData {
  const coverageMap = new Map<string, Set<string>>();
  const pathMap = new Map<string, string[]>();

  for (let srcGid = 0; srcGid < TOTAL_NODES; srcGid++) {
    const srcCoord = globalIdToCoord(srcGid);
    // Mask: all nodes except source
    let mask = 0n;
    for (let i = 0; i < TOTAL_NODES; i++) {
      if (i !== srcGid) mask |= 1n << BigInt(i);
    }

    const tree = computeMulticastTree(srcCoord, mask);
    extractPaths(tree, srcGid, [], coverageMap, pathMap);
  }

  return { coverageMap, pathMap };
}

function extractPaths(
  node: MulticastTreeNode,
  srcGid: number,
  pathSoFar: string[],
  coverageMap: Map<string, Set<string>>,
  pathMap: Map<string, string[]>,
): void {
  if (node.deliverLocal) {
    const destGid = coordToGlobalId(node.node);
    const deliveryKey = `${srcGid}-${destGid}`;
    pathMap.set(deliveryKey, [...pathSoFar]);
    for (const lk of pathSoFar) {
      let set = coverageMap.get(lk);
      if (!set) { set = new Set(); coverageMap.set(lk, set); }
      set.add(deliveryKey);
    }
  }

  for (const edge of node.children) {
    const dim = linkDimension(node.node, edge.target.node);
    const lk = makeLinkKey(
      coordToGlobalId(node.node),
      coordToGlobalId(edge.target.node),
      dim,
    );
    extractPaths(edge.target, srcGid, [...pathSoFar, lk], coverageMap, pathMap);
  }
}

// ── Diagnosis algorithms ───────────────────────────────────────────────

/**
 * Mode B: diagnose given specific missing (src, dest) pairs.
 * Finds links whose failure explains the most missing deliveries.
 */
export function diagnoseWithSources(
  data: CoverageData,
  symptoms: DiagnosisSymptom[],
): DiagnosisResult {
  // Collect all missing delivery keys
  const missingKeys = new Set<string>();
  for (const s of symptoms) {
    if (s.missingSources) {
      for (const srcGid of s.missingSources) {
        missingKeys.add(`${srcGid}-${s.destGid}`);
      }
    }
  }

  if (missingKeys.size === 0) {
    return { candidates: [], unexplained: [], perfectMatch: false };
  }

  // Count how many missing deliveries each link is on
  const linkCounts = new Map<string, number>();
  const linkExplains = new Map<string, string[]>();

  for (const dk of missingKeys) {
    const linkKeys = data.pathMap.get(dk);
    if (!linkKeys) continue;
    for (const lk of linkKeys) {
      linkCounts.set(lk, (linkCounts.get(lk) || 0) + 1);
      let arr = linkExplains.get(lk);
      if (!arr) { arr = []; linkExplains.set(lk, arr); }
      arr.push(dk.replace('-', '→'));
    }
  }

  // Sort by count descending, build candidates
  const sorted = [...linkCounts.entries()].sort((a, b) => b[1] - a[1]);
  const candidates: CandidateLink[] = sorted.slice(0, 10).map(([lk, count]) => {
    const info = parseLinkKey(lk);
    const affected = data.coverageMap.get(lk);
    return {
      key: lk,
      ...info,
      score: count,
      totalAffected: affected ? affected.size : 0,
      explains: linkExplains.get(lk) || [],
    };
  });

  const topScore = candidates.length > 0 ? candidates[0].score : 0;
  const unexplained = topScore < missingKeys.size
    ? [...missingKeys].filter(dk => {
        const linkKeys = data.pathMap.get(dk);
        return !linkKeys || !linkKeys.includes(candidates[0]?.key);
      }).map(dk => dk.replace('-', '→'))
    : [];

  return {
    candidates,
    unexplained,
    perfectMatch: topScore === missingKeys.size,
  };
}

/**
 * Mode A: diagnose given only received counts per destination.
 * For each link, checks if its failure count matches the missing count.
 */
export function diagnoseWithCount(
  data: CoverageData,
  symptoms: DiagnosisSymptom[],
): DiagnosisResult {
  // For each symptom, find links whose per-dest affected count matches the missing count
  // Then intersect across all symptom destinations

  // Build per-dest affected counts: link → count of (*, dest) deliveries through it
  const perDestCounts = new Map<number, Map<string, number>>(); // destGid → (linkKey → count)

  for (const [deliveryKey, linkKeys] of data.pathMap) {
    const destGid = parseInt(deliveryKey.split('-')[1]);
    let destMap = perDestCounts.get(destGid);
    if (!destMap) { destMap = new Map(); perDestCounts.set(destGid, destMap); }
    for (const lk of linkKeys) {
      destMap.set(lk, (destMap.get(lk) || 0) + 1);
    }
  }

  // For each symptom, find candidate links
  let candidateLinks: Set<string> | null = null;

  for (const s of symptoms) {
    const missingCount = 63 - (s.receivedCount ?? 63);
    if (missingCount <= 0) continue;

    const destMap = perDestCounts.get(s.destGid);
    if (!destMap) continue;

    const matching = new Set<string>();
    for (const [lk, count] of destMap) {
      if (count === missingCount) {
        matching.add(lk);
      }
    }

    if (candidateLinks === null) {
      candidateLinks = matching;
    } else {
      // Intersect
      for (const lk of candidateLinks) {
        if (!matching.has(lk)) candidateLinks.delete(lk);
      }
    }
  }

  if (!candidateLinks || candidateLinks.size === 0) {
    return { candidates: [], unexplained: [], perfectMatch: false };
  }

  // Build result
  const candidates: CandidateLink[] = [];
  for (const lk of candidateLinks) {
    const info = parseLinkKey(lk);
    const affected = data.coverageMap.get(lk);
    const totalAffected = affected ? affected.size : 0;

    // Compute score: how many symptom destinations this link explains
    let score = 0;
    const explains: string[] = [];
    for (const s of symptoms) {
      const missingCount = 63 - (s.receivedCount ?? 63);
      if (missingCount <= 0) continue;
      const destMap = perDestCounts.get(s.destGid);
      if (destMap && destMap.get(lk) === missingCount) {
        score++;
        // List the affected deliveries for this dest
        if (affected) {
          for (const dk of affected) {
            if (parseInt(dk.split('-')[1]) === s.destGid) {
              explains.push(dk.replace('-', '→'));
            }
          }
        }
      }
    }

    candidates.push({
      key: lk,
      ...info,
      score,
      totalAffected,
      explains,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.totalAffected - b.totalAffected);

  return {
    candidates,
    unexplained: [],
    perfectMatch: candidates.length > 0 && candidates[0].score === symptoms.filter(s => (63 - (s.receivedCount ?? 63)) > 0).length,
  };
}

/**
 * Combined diagnosis: uses Mode B when specific sources are available,
 * falls back to Mode A for count-only symptoms.
 */
export function diagnoseCombined(
  data: CoverageData,
  symptoms: DiagnosisSymptom[],
): DiagnosisResult {
  const hasSpecific = symptoms.some(s => s.missingSources && s.missingSources.length > 0);
  const hasCountOnly = symptoms.some(s => s.missingSources === undefined || s.missingSources.length === 0);

  if (hasSpecific && !hasCountOnly) {
    return diagnoseWithSources(data, symptoms);
  }
  if (!hasSpecific && hasCountOnly) {
    return diagnoseWithCount(data, symptoms);
  }

  // Mixed: use specific sources for those symptoms, count for others
  // Start with Mode B intersection, then filter by Mode A constraints
  const specificSymptoms = symptoms.filter(s => s.missingSources && s.missingSources.length > 0);
  const countSymptoms = symptoms.filter(s => !s.missingSources || s.missingSources.length === 0);

  const resultB = diagnoseWithSources(data, specificSymptoms);
  if (resultB.candidates.length === 0) return resultB;

  // Filter Mode B candidates by Mode A constraints
  const perDestCounts = new Map<number, Map<string, number>>();
  for (const [deliveryKey, linkKeys] of data.pathMap) {
    const destGid = parseInt(deliveryKey.split('-')[1]);
    let destMap = perDestCounts.get(destGid);
    if (!destMap) { destMap = new Map(); perDestCounts.set(destGid, destMap); }
    for (const lk of linkKeys) {
      destMap.set(lk, (destMap.get(lk) || 0) + 1);
    }
  }

  const filtered = resultB.candidates.filter(c => {
    return countSymptoms.every(s => {
      const missingCount = 63 - (s.receivedCount ?? 63);
      if (missingCount <= 0) return true;
      const destMap = perDestCounts.get(s.destGid);
      return destMap !== undefined && destMap.get(c.key) === missingCount;
    });
  });

  return {
    candidates: filtered,
    unexplained: resultB.unexplained,
    perfectMatch: filtered.length === 1,
  };
}

// ── Helpers for UI ─────────────────────────────────────────────────────

/** Get link endpoints as Coord3D for 3D visualization */
export function linkKeyToCoords(key: string): { from: Coord3D; to: Coord3D; dimension: 'x' | 'y' | 'z' } {
  const info = parseLinkKey(key);
  return {
    from: globalIdToCoord(info.fromGid),
    to: globalIdToCoord(info.toGid),
    dimension: info.dimension,
  };
}

/** For a given link, list all deliveries to a specific dest that use it */
export function getAffectedDeliveries(
  data: CoverageData,
  linkKey: string,
  destGid?: number,
): string[] {
  const set = data.coverageMap.get(linkKey);
  if (!set) return [];
  const arr = Array.from(set);
  if (destGid !== undefined) {
    return arr.filter(dk => parseInt(dk.split('-')[1]) === destGid);
  }
  return arr;
}

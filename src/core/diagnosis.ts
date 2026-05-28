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
  overExplainedCount?: number; // count-only/source-specific deliveries beyond the reported symptoms
}

export interface FaultSetSolution {
  links: CandidateLink[];
  totalMissing: number;
  covered: number;
  uncovered: string[];
  overExplained: string[];
}

export interface DiagnosisResult {
  candidates: CandidateLink[];
  solution: FaultSetSolution | null;
  unexplained: string[];      // deliveries not explained by selected fault set
  perfectMatch: boolean;      // selected fault set explains ALL symptoms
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

function formatDeliveryKey(deliveryKey: string): string {
  return deliveryKey.replace('-', '→');
}

function parseDeliveryKey(deliveryKey: string): { srcGid: number; destGid: number } {
  const [src, dest] = deliveryKey.split('-').map(Number);
  return { srcGid: src, destGid: dest };
}

function makeCandidate(
  data: CoverageData,
  linkKey: string,
  score: number,
  explains: string[],
  overExplainedCount = 0,
): CandidateLink {
  const info = parseLinkKey(linkKey);
  const affected = data.coverageMap.get(linkKey);
  return {
    key: linkKey,
    ...info,
    score,
    totalAffected: affected ? affected.size : 0,
    explains,
    overExplainedCount,
  };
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

function emptyDiagnosis(): DiagnosisResult {
  return { candidates: [], solution: null, unexplained: [], perfectMatch: false };
}

function collectMissingKeys(symptoms: DiagnosisSymptom[]): Set<string> {
  const missingKeys = new Set<string>();
  for (const s of symptoms) {
    if (!s.missingSources) continue;
    for (const srcGid of s.missingSources) {
      if (srcGid === s.destGid) continue;
      missingKeys.add(`${srcGid}-${s.destGid}`);
    }
  }
  return missingKeys;
}

function collectKnownReceivedKeys(symptoms: DiagnosisSymptom[], missingKeys: Set<string>): Set<string> {
  const knownReceived = new Set<string>();
  for (const s of symptoms) {
    if (!s.missingSources || s.missingSources.length === 0) continue;
    for (let srcGid = 0; srcGid < TOTAL_NODES; srcGid++) {
      if (srcGid === s.destGid) continue;
      const deliveryKey = `${srcGid}-${s.destGid}`;
      if (!missingKeys.has(deliveryKey)) {
        knownReceived.add(deliveryKey);
      }
    }
  }
  return knownReceived;
}

function buildSingleLinkCandidatesFromMissing(
  data: CoverageData,
  missingKeys: Set<string>,
  knownReceivedKeys = new Set<string>(),
): CandidateLink[] {
  const linkCounts = new Map<string, number>();
  const linkExplains = new Map<string, string[]>();
  const linkOver = new Map<string, number>();

  for (const dk of missingKeys) {
    const linkKeys = data.pathMap.get(dk);
    if (!linkKeys) continue;
    for (const lk of linkKeys) {
      linkCounts.set(lk, (linkCounts.get(lk) || 0) + 1);
      let arr = linkExplains.get(lk);
      if (!arr) { arr = []; linkExplains.set(lk, arr); }
      arr.push(formatDeliveryKey(dk));
    }
  }

  if (knownReceivedKeys.size > 0) {
    for (const [lk, affected] of data.coverageMap) {
      let over = 0;
      for (const dk of affected) {
        if (knownReceivedKeys.has(dk)) over++;
      }
      if (over > 0) linkOver.set(lk, over);
    }
  }

  return [...linkCounts.entries()]
    .sort((a, b) => {
      const overA = linkOver.get(a[0]) || 0;
      const overB = linkOver.get(b[0]) || 0;
      return overA - overB || b[1] - a[1] || (data.coverageMap.get(a[0])?.size || 0) - (data.coverageMap.get(b[0])?.size || 0);
    })
    .map(([lk, count]) => makeCandidate(data, lk, count, linkExplains.get(lk) || [], linkOver.get(lk) || 0));
}

function buildCountLinkCandidates(
  data: CoverageData,
  expectedMissingByDest: Map<number, number>,
): CandidateLink[] {
  const candidates: CandidateLink[] = [];

  for (const [lk, affected] of data.coverageMap) {
    const affectedByDest = new Map<number, string[]>();
    for (const dk of affected) {
      const { destGid } = parseDeliveryKey(dk);
      let deliveries = affectedByDest.get(destGid);
      if (!deliveries) { deliveries = []; affectedByDest.set(destGid, deliveries); }
      deliveries.push(dk);
    }

    let helpful = 0;
    let over = 0;
    const explains: string[] = [];
    for (const [destGid, deliveries] of affectedByDest) {
      const target = expectedMissingByDest.get(destGid) || 0;
      helpful += Math.min(deliveries.length, target);
      over += Math.max(0, deliveries.length - target);
      if (target > 0) {
        explains.push(...deliveries.map(formatDeliveryKey));
      }
    }

    if (helpful > 0 && over === 0) {
      candidates.push(makeCandidate(data, lk, explains.length, explains, over));
    }
  }

  candidates.sort((a, b) =>
    (a.overExplainedCount || 0) - (b.overExplainedCount || 0) ||
    b.score - a.score ||
    a.totalAffected - b.totalAffected);

  return candidates;
}

function solveFaultSetFromMissing(
  data: CoverageData,
  missingKeys: Set<string>,
  knownReceivedKeys: Set<string>,
): FaultSetSolution {
  const selected = new Set<string>();
  const covered = new Set<string>();
  const overExplained = new Set<string>();
  const linkKeys = [...data.coverageMap.keys()];

  while (covered.size < missingKeys.size && selected.size < linkKeys.length) {
    let best: {
      key: string;
      helpful: string[];
      over: string[];
      totalAffected: number;
    } | null = null;

    for (const lk of linkKeys) {
      if (selected.has(lk)) continue;
      const affected = data.coverageMap.get(lk);
      if (!affected) continue;

      const helpful: string[] = [];
      const over: string[] = [];
      for (const dk of affected) {
        if (missingKeys.has(dk) && !covered.has(dk)) {
          helpful.push(dk);
        } else if (knownReceivedKeys.has(dk) && !overExplained.has(dk)) {
          over.push(dk);
        }
      }
      if (helpful.length === 0) continue;

      const isBetter = !best ||
        ((best.over.length > 0) !== (over.length > 0)
          ? over.length === 0
          : helpful.length !== best.helpful.length
            ? helpful.length > best.helpful.length
            : over.length !== best.over.length
              ? over.length < best.over.length
              : affected.size < best.totalAffected);

      if (isBetter) {
        best = { key: lk, helpful, over, totalAffected: affected.size };
      }
    }

    if (!best) break;

    selected.add(best.key);
    const affected = data.coverageMap.get(best.key);
    if (!affected) continue;
    for (const dk of affected) {
      if (missingKeys.has(dk)) covered.add(dk);
      if (knownReceivedKeys.has(dk)) overExplained.add(dk);
    }
  }

  const links = [...selected].map(lk => {
    const affected = data.coverageMap.get(lk) || new Set<string>();
    const explains = [...affected].filter(dk => missingKeys.has(dk)).map(formatDeliveryKey);
    return makeCandidate(data, lk, explains.length, explains);
  });

  const uncovered = [...missingKeys]
    .filter(dk => !covered.has(dk))
    .map(formatDeliveryKey);

  return {
    links,
    totalMissing: missingKeys.size,
    covered: missingKeys.size - uncovered.length,
    uncovered,
    overExplained: [...overExplained].map(formatDeliveryKey),
  };
}

function countExpectationsFromSymptoms(symptoms: DiagnosisSymptom[]): Map<number, number> {
  const expectedMissingByDest = new Map<number, number>();
  for (let destGid = 0; destGid < TOTAL_NODES; destGid++) {
    expectedMissingByDest.set(destGid, 0);
  }

  for (const s of symptoms) {
    const receivedCount = Math.max(0, Math.min(63, s.receivedCount ?? 63));
    const missingCount = 63 - receivedCount;
    expectedMissingByDest.set(s.destGid, missingCount);
  }
  return expectedMissingByDest;
}

function solveFaultSetFromCounts(
  data: CoverageData,
  expectedMissingByDest: Map<number, number>,
): FaultSetSolution {
  const totalMissing = [...expectedMissingByDest.values()].reduce((sum, count) => sum + count, 0);
  const selected = new Set<string>();
  const coveredDeliveries = new Set<string>();
  const coveredByDest = new Map<number, number>();
  const overExplained = new Set<string>();
  const linkKeys = [...data.coverageMap.keys()];

  const coveredSlots = () => {
    let covered = 0;
    for (const [destGid, target] of expectedMissingByDest) {
      if (target <= 0) continue;
      covered += Math.min(coveredByDest.get(destGid) || 0, target);
    }
    return covered;
  };

  while (coveredSlots() < totalMissing && selected.size < linkKeys.length) {
    let best: {
      key: string;
      helpful: number;
      overflow: number;
      totalAffected: number;
    } | null = null;

    for (const lk of linkKeys) {
      if (selected.has(lk)) continue;
      const affected = data.coverageMap.get(lk);
      if (!affected) continue;

      const newByDest = new Map<number, number>();
      for (const dk of affected) {
        if (coveredDeliveries.has(dk)) continue;
        const { destGid } = parseDeliveryKey(dk);
        newByDest.set(destGid, (newByDest.get(destGid) || 0) + 1);
      }

      let helpful = 0;
      let overflow = 0;
      for (const [destGid, count] of newByDest) {
        const current = coveredByDest.get(destGid) || 0;
        const target = expectedMissingByDest.get(destGid) || 0;
        const remaining = Math.max(0, target - current);
        helpful += Math.min(count, remaining);
        overflow += Math.max(0, count - remaining);
      }
      if (helpful === 0) continue;
      if (overflow > 0) continue;

      const isBetter = !best ||
        (helpful !== best.helpful
          ? helpful > best.helpful
          : affected.size < best.totalAffected);

      if (isBetter) {
        best = { key: lk, helpful, overflow, totalAffected: affected.size };
      }
    }

    if (!best) break;

    selected.add(best.key);
    const affected = data.coverageMap.get(best.key);
    if (!affected) continue;
    for (const dk of affected) {
      if (coveredDeliveries.has(dk)) continue;
      const { destGid } = parseDeliveryKey(dk);
      const target = expectedMissingByDest.get(destGid) || 0;

      coveredDeliveries.add(dk);
      const nextCount = (coveredByDest.get(destGid) || 0) + 1;
      coveredByDest.set(destGid, nextCount);
      if (nextCount > target) {
        overExplained.add(dk);
      }
    }
  }

  const links = [...selected].map(lk => {
    const affected = data.coverageMap.get(lk) || new Set<string>();
    const explains = [...affected]
      .filter(dk => {
        const { destGid } = parseDeliveryKey(dk);
        return (expectedMissingByDest.get(destGid) || 0) > 0;
      })
      .map(formatDeliveryKey);
    return makeCandidate(data, lk, explains.length, explains);
  });

  const uncovered: string[] = [];
  for (const [destGid, target] of expectedMissingByDest) {
    if (target <= 0) continue;
    const missing = target - Math.min(coveredByDest.get(destGid) || 0, target);
    if (missing > 0) {
      uncovered.push(`Node ${destGid}: ${missing} deliveries`);
    }
  }

  return {
    links,
    totalMissing,
    covered: totalMissing - uncovered.reduce((sum, text) => {
      const match = text.match(/: (\d+) deliveries/);
      return sum + (match ? parseInt(match[1]) : 0);
    }, 0),
    uncovered,
    overExplained: [...overExplained].map(formatDeliveryKey),
  };
}

/**
 * Mode B: diagnose given specific missing (src, dest) pairs.
 * Finds links whose failure explains the most missing deliveries.
 */
export function diagnoseWithSources(
  data: CoverageData,
  symptoms: DiagnosisSymptom[],
): DiagnosisResult {
  const missingKeys = collectMissingKeys(symptoms);
  if (missingKeys.size === 0) {
    return emptyDiagnosis();
  }

  const knownReceivedKeys = collectKnownReceivedKeys(symptoms, missingKeys);
  const singleLinkCandidates = buildSingleLinkCandidatesFromMissing(data, missingKeys, knownReceivedKeys);
  const solution = solveFaultSetFromMissing(data, missingKeys, knownReceivedKeys);

  return {
    candidates: singleLinkCandidates,
    solution,
    unexplained: solution.uncovered,
    perfectMatch: solution.uncovered.length === 0 && solution.overExplained.length === 0,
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
  const expectedMissingByDest = countExpectationsFromSymptoms(symptoms);
  const totalMissing = [...expectedMissingByDest.values()].reduce((sum, count) => sum + count, 0);
  if (totalMissing === 0) {
    return emptyDiagnosis();
  }

  const solution = solveFaultSetFromCounts(data, expectedMissingByDest);
  const candidates = buildCountLinkCandidates(data, expectedMissingByDest);

  return {
    candidates,
    solution,
    unexplained: solution.uncovered,
    perfectMatch: solution.uncovered.length === 0 && solution.overExplained.length === 0,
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

  // Mixed input has different certainty levels. Solve both parts and present the
  // union of selected links; source-specific symptoms still carry exact delivery IDs.
  const specificSymptoms = symptoms.filter(s => s.missingSources && s.missingSources.length > 0);
  const countSymptoms = symptoms.filter(s => !s.missingSources || s.missingSources.length === 0);

  const sourceResult = diagnoseWithSources(data, specificSymptoms);
  const countResult = diagnoseWithCount(data, countSymptoms);
  const mergedLinks = new Map<string, CandidateLink>();
  for (const link of sourceResult.solution?.links || []) mergedLinks.set(link.key, link);
  for (const link of countResult.solution?.links || []) mergedLinks.set(link.key, link);
  const mergedCandidates = new Map<string, CandidateLink>();
  for (const link of sourceResult.candidates) mergedCandidates.set(link.key, link);
  for (const link of countResult.candidates) {
    const existing = mergedCandidates.get(link.key);
    if (!existing || (link.overExplainedCount || 0) < (existing.overExplainedCount || 0) || link.score > existing.score) {
      mergedCandidates.set(link.key, link);
    }
  }
  const uncovered = [
    ...(sourceResult.solution?.uncovered || []),
    ...(countResult.solution?.uncovered || []),
  ];
  const overExplained = [
    ...(sourceResult.solution?.overExplained || []),
    ...(countResult.solution?.overExplained || []),
  ];
  const totalMissing =
    (sourceResult.solution?.totalMissing || 0) +
    (countResult.solution?.totalMissing || 0);
  const covered =
    (sourceResult.solution?.covered || 0) +
    (countResult.solution?.covered || 0);
  const links = [...mergedLinks.values()];
  const solution: FaultSetSolution | null = totalMissing > 0
    ? { links, totalMissing, covered, uncovered, overExplained }
    : null;
  const candidates = [...mergedCandidates.values()].sort((a, b) =>
    (a.overExplainedCount || 0) - (b.overExplainedCount || 0) ||
    b.score - a.score ||
    a.totalAffected - b.totalAffected);

  return {
    candidates,
    solution,
    unexplained: uncovered,
    perfectMatch: uncovered.length === 0 && overExplained.length === 0 && links.length > 0,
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

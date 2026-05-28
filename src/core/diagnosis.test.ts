import { describe, expect, it } from 'vitest';
import {
  buildCoverageMap,
  diagnoseWithCount,
  diagnoseWithSources,
  type CoverageData,
  type DiagnosisSymptom,
} from './diagnosis';
import { TOTAL_NODES } from './types';

function setEquals<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function symptomsFromDeliveries(deliveries: Set<string>): DiagnosisSymptom[] {
  const byDest = new Map<number, number[]>();
  for (const delivery of deliveries) {
    const [src, dest] = delivery.split('-').map(Number);
    let sources = byDest.get(dest);
    if (!sources) { sources = []; byDest.set(dest, sources); }
    sources.push(src);
  }

  return [...byDest.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([destGid, missingSources]) => ({
      destGid,
      missingSources: missingSources.sort((a, b) => a - b),
    }));
}

function findNonSingleLinkUnion(data: CoverageData): Set<string> {
  const linkKeys = [...data.coverageMap.keys()]
    .filter(key => (data.coverageMap.get(key)?.size || 0) > 0)
    .sort((a, b) => (data.coverageMap.get(a)?.size || 0) - (data.coverageMap.get(b)?.size || 0));

  for (let i = 0; i < linkKeys.length; i++) {
    for (let j = i + 1; j < linkKeys.length; j++) {
      const union = new Set([
        ...(data.coverageMap.get(linkKeys[i]) || []),
        ...(data.coverageMap.get(linkKeys[j]) || []),
      ]);
      const hasSingleLinkMatch = linkKeys.some(key => setEquals(data.coverageMap.get(key) || new Set(), union));
      if (!hasSingleLinkMatch) return union;
    }
  }

  throw new Error('Could not find a non-single-link coverage union');
}

describe('diagnosis multi-fault support', () => {
  it('covers source-specific symptoms that require more than one faulty link', () => {
    const data = buildCoverageMap();
    const missingDeliveries = findNonSingleLinkUnion(data);
    const result = diagnoseWithSources(data, symptomsFromDeliveries(missingDeliveries));

    expect(result.solution).not.toBeNull();
    expect(result.solution!.totalMissing).toBe(missingDeliveries.size);
    expect(result.solution!.covered).toBe(missingDeliveries.size);
    expect(result.solution!.links.length).toBeGreaterThan(1);
    expect(result.candidates.length).toBeGreaterThanOrEqual(result.solution!.links.length);
    expect(result.unexplained).toEqual([]);
    expect(result.perfectMatch).toBe(true);
  });

  it('handles count-only symptoms for all 64 destination routers', () => {
    const data = buildCoverageMap();
    const symptoms: DiagnosisSymptom[] = Array.from({ length: TOTAL_NODES }, (_, destGid) => ({
      destGid,
      receivedCount: 0,
    }));
    const result = diagnoseWithCount(data, symptoms);

    expect(result.solution).not.toBeNull();
    expect(result.solution!.totalMissing).toBe(TOTAL_NODES * (TOTAL_NODES - 1));
    expect(result.solution!.covered).toBe(result.solution!.totalMissing);
    expect(result.solution!.links.length).toBeGreaterThan(0);
    expect(result.candidates.length).toBe(data.coverageMap.size);
    expect(result.unexplained).toEqual([]);
    expect(result.perfectMatch).toBe(true);
  });

  it('treats omitted count-only destinations as healthy routers', () => {
    const data = buildCoverageMap();
    const result = diagnoseWithCount(data, [
      { destGid: 63, receivedCount: 62 },
      { destGid: 2, receivedCount: 62 },
    ]);

    expect(result.candidates).toEqual([]);
    expect(result.solution!.links).toEqual([]);
    expect(result.solution!.covered).toBe(0);
    expect(result.unexplained).toEqual(['Node 2: 1 deliveries', 'Node 63: 1 deliveries']);
  });
});

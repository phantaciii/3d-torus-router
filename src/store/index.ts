import { create } from 'zustand';
import type { Coord3D, RouteStep, MulticastTreeNode } from '../core/types';
import { TOTAL_NODES } from '../core/types';
import { computeP2PRoute, computeMulticastTree } from '../core/path-builder';
import {
  buildCoverageMap, diagnoseCombined,
  type CoverageData, type DiagnosisSymptom, type DiagnosisResult,
} from '../core/diagnosis';

export type AppMode = 'p2p' | 'multicast' | 'diagnosis';

export interface AppState {
  mode: AppMode;
  showWrapLinks: boolean;
  animationSpeed: number;
  playbackStep: number;
  isPlaying: boolean;

  // P2P
  p2pSrc: Coord3D | null;
  p2pDst: Coord3D | null;
  p2pRoute: RouteStep[] | null;

  // Multicast
  mcastSrc: Coord3D | null;
  mcastMask: bigint;
  mcastTree: MulticastTreeNode | null;

  // Hover
  hoveredNode: Coord3D | null;

  // Preset
  activePreset: string | null;

  // Diagnosis
  diagSymptoms: DiagnosisSymptom[];
  diagResult: DiagnosisResult | null;
  diagCoverage: CoverageData | null;
  diagInputMode: 'count' | 'sources';

  // Actions
  setMode: (mode: AppMode) => void;
  toggleWrapLinks: () => void;
  setAnimationSpeed: (speed: number) => void;
  setPlaybackStep: (step: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setHoveredNode: (node: Coord3D | null) => void;

  // P2P actions
  selectP2PNode: (coord: Coord3D) => void;
  clearP2P: () => void;

  // Multicast actions
  selectMcastSrc: (coord: Coord3D) => void;
  toggleMcastDest: (coord: Coord3D) => void;
  setMcastMask: (mask: bigint) => void;
  clearMcast: () => void;

  // Presets
  loadPreset: (name: string) => void;

  // Diagnosis actions
  addDiagSymptom: (destGid: number) => void;
  addDiagSymptoms: (destGids: number[]) => void;
  addAllDiagSymptoms: () => void;
  setAllDiagReceivedCount: (receivedCount: number) => void;
  updateDiagSymptom: (destGid: number, update: Partial<DiagnosisSymptom>) => void;
  removeDiagSymptom: (destGid: number) => void;
  setDiagInputMode: (mode: 'count' | 'sources') => void;
  runDiagnosis: () => void;
  clearDiagnosis: () => void;
}

function coordToGlobalId(c: Coord3D): number {
  return c.x * 16 + c.y * 4 + c.z;
}

function coordsEqual(a: Coord3D | null, b: Coord3D): boolean {
  return a !== null && a.x === b.x && a.y === b.y && a.z === b.z;
}

export const useStore = create<AppState>((set, get) => ({
  mode: 'p2p',
  showWrapLinks: true,
  animationSpeed: 1,
  playbackStep: -1,
  isPlaying: false,

  p2pSrc: null,
  p2pDst: null,
  p2pRoute: null,

  mcastSrc: null,
  mcastMask: 0n,
  mcastTree: null,

  hoveredNode: null,
  activePreset: null,

  diagSymptoms: [],
  diagResult: null,
  diagCoverage: null,
  diagInputMode: 'count',

  setMode: (mode) => {
    set({ mode, playbackStep: -1, isPlaying: false, activePreset: null });
    if (mode === 'diagnosis' && !get().diagCoverage) {
      const coverage = buildCoverageMap();
      set({ diagCoverage: coverage });
    }
  },
  toggleWrapLinks: () => set((s) => ({ showWrapLinks: !s.showWrapLinks })),
  setAnimationSpeed: (speed) => set({ animationSpeed: speed }),
  setPlaybackStep: (step) => set({ playbackStep: step }),
  setIsPlaying: (playing) => set({ isPlaying: playing }),
  setHoveredNode: (node) => set({ hoveredNode: node }),

  selectP2PNode: (coord) => {
    const { p2pSrc, p2pDst } = get();
    if (p2pSrc === null) {
      set({ p2pSrc: coord, p2pDst: null, p2pRoute: null, playbackStep: -1, isPlaying: false, activePreset: null });
    } else if (p2pDst === null) {
      const route = computeP2PRoute(p2pSrc, coord);
      set({ p2pDst: coord, p2pRoute: route, playbackStep: -1, isPlaying: false });
    } else {
      // Reset and start over
      set({ p2pSrc: coord, p2pDst: null, p2pRoute: null, playbackStep: -1, isPlaying: false, activePreset: null });
    }
  },

  clearP2P: () => set({ p2pSrc: null, p2pDst: null, p2pRoute: null, playbackStep: -1, isPlaying: false, activePreset: null }),

  selectMcastSrc: (coord) => {
    const { mcastMask, mcastSrc } = get();
    if (coordsEqual(mcastSrc, coord)) return;
    set({ mcastSrc: coord, activePreset: null });
    if (mcastMask !== 0n) {
      const tree = computeMulticastTree(coord, mcastMask);
      set({ mcastTree: tree });
    }
  },

  toggleMcastDest: (coord) => {
    const { mcastSrc, mcastMask } = get();
    const gid = coordToGlobalId(coord);
    const bit = 1n << BigInt(gid);
    const newMask = mcastMask ^ bit;
    set({ mcastMask: newMask, activePreset: null });
    if (mcastSrc) {
      const tree = newMask !== 0n ? computeMulticastTree(mcastSrc, newMask) : null;
      set({ mcastTree: tree });
    }
  },

  setMcastMask: (mask) => {
    const { mcastSrc } = get();
    set({ mcastMask: mask, activePreset: null });
    if (mcastSrc && mask !== 0n) {
      const tree = computeMulticastTree(mcastSrc, mask);
      set({ mcastTree: tree });
    } else {
      set({ mcastTree: null });
    }
  },

  clearMcast: () => set({ mcastSrc: null, mcastMask: 0n, mcastTree: null, activePreset: null }),

  loadPreset: (name) => {
    const preset = PRESETS[name];
    if (!preset) return;
    set({ activePreset: name });
    if (preset.mode === 'p2p') {
      const route = computeP2PRoute(preset.src, preset.dst!);
      set({
        mode: 'p2p',
        p2pSrc: preset.src,
        p2pDst: preset.dst!,
        p2pRoute: route,
        playbackStep: -1,
        isPlaying: false,
      });
    } else {
      const tree = computeMulticastTree(preset.src, preset.mask!);
      set({
        mode: 'multicast',
        mcastSrc: preset.src,
        mcastMask: preset.mask!,
        mcastTree: tree,
      });
    }
  },

  addDiagSymptom: (destGid) => {
    const { diagSymptoms, diagInputMode } = get();
    if (diagSymptoms.some(s => s.destGid === destGid)) return;
    const symptom: DiagnosisSymptom = { destGid };
    if (diagInputMode === 'count') {
      symptom.receivedCount = 62; // default: missing 1
    } else {
      symptom.missingSources = [];
    }
    set({ diagSymptoms: [...diagSymptoms, symptom], diagResult: null });
  },

  addDiagSymptoms: (destGids) => {
    const { diagSymptoms, diagInputMode } = get();
    const byDest = new Map(diagSymptoms.map(s => [s.destGid, s]));
    for (const destGid of destGids) {
      if (destGid < 0 || destGid >= TOTAL_NODES || byDest.has(destGid)) continue;
      byDest.set(destGid, diagInputMode === 'count'
        ? { destGid, receivedCount: 62 }
        : { destGid, missingSources: [] });
    }
    set({
      diagSymptoms: [...byDest.values()].sort((a, b) => a.destGid - b.destGid),
      diagResult: null,
    });
  },

  addAllDiagSymptoms: () => {
    const { diagSymptoms, diagInputMode } = get();
    const byDest = new Map(diagSymptoms.map(s => [s.destGid, s]));
    for (let destGid = 0; destGid < TOTAL_NODES; destGid++) {
      if (byDest.has(destGid)) continue;
      byDest.set(destGid, diagInputMode === 'count'
        ? { destGid, receivedCount: 62 }
        : { destGid, missingSources: [] });
    }
    set({
      diagSymptoms: [...byDest.values()].sort((a, b) => a.destGid - b.destGid),
      diagResult: null,
    });
  },

  setAllDiagReceivedCount: (receivedCount) => {
    const clamped = Math.max(0, Math.min(63, receivedCount));
    const { diagSymptoms } = get();
    set({
      diagSymptoms: diagSymptoms.map(s => ({ ...s, receivedCount: clamped })),
      diagResult: null,
    });
  },

  updateDiagSymptom: (destGid, update) => {
    const { diagSymptoms } = get();
    set({
      diagSymptoms: diagSymptoms.map(s =>
        s.destGid === destGid ? { ...s, ...update } : s
      ),
      diagResult: null,
    });
  },

  removeDiagSymptom: (destGid) => {
    const { diagSymptoms } = get();
    set({
      diagSymptoms: diagSymptoms.filter(s => s.destGid !== destGid),
      diagResult: null,
    });
  },

  setDiagInputMode: (mode) => set({ diagInputMode: mode, diagSymptoms: [], diagResult: null }),

  runDiagnosis: () => {
    const { diagCoverage, diagSymptoms } = get();
    if (!diagCoverage || diagSymptoms.length === 0) return;
    const result = diagnoseCombined(diagCoverage, diagSymptoms);
    set({ diagResult: result });
  },

  clearDiagnosis: () => set({ diagSymptoms: [], diagResult: null }),
}));

interface Preset {
  label: string;
  description: string;
  mode: AppMode;
  src: Coord3D;
  dst?: Coord3D;
  mask?: bigint;
}

export const PRESETS: Record<string, Preset> = {
  'distance2-tie': {
    label: 'Distance-2 Tie (X)',
    description: 'src=(0,0,0) dst=(0,0,2): tie-break always goes East (positive), not West',
    mode: 'p2p',
    src: { x: 0, y: 0, z: 0 },
    dst: { x: 2, y: 0, z: 0 },
  },
  'wrap-dateline': {
    label: 'Wrap + Dateline',
    description: 'src=(0,0,0) dst=(0,0,3): wraps West, crosses dateline, VC0→VC1',
    mode: 'p2p',
    src: { x: 0, y: 0, z: 0 },
    dst: { x: 3, y: 0, z: 0 },
  },
  'self-delivery': {
    label: 'Self-Delivery',
    description: 'src=dst=(2,2,2): local delivery, no hops',
    mode: 'p2p',
    src: { x: 2, y: 2, z: 2 },
    dst: { x: 2, y: 2, z: 2 },
  },
  'mcast-local-fanout': {
    label: 'Multicast: Local Fanout',
    description: 'Source at center (2,2,2) with destinations in all 6 directions',
    mode: 'multicast',
    src: { x: 2, y: 2, z: 2 },
    mask: (1n << BigInt(coordToGlobalId({ x: 3, y: 2, z: 2 }))) | // East
          (1n << BigInt(coordToGlobalId({ x: 1, y: 2, z: 2 }))) | // West
          (1n << BigInt(coordToGlobalId({ x: 2, y: 3, z: 2 }))) | // North
          (1n << BigInt(coordToGlobalId({ x: 2, y: 1, z: 2 }))) | // South
          (1n << BigInt(coordToGlobalId({ x: 2, y: 2, z: 3 }))) | // Up
          (1n << BigInt(coordToGlobalId({ x: 2, y: 2, z: 1 }))),   // Down
  },
  'mcast-from-east': {
    label: 'Multicast: East→West Allowed',
    description: 'Shows that from East input, West direction IS allowed (only East blocked)',
    mode: 'multicast',
    src: { x: 0, y: 0, z: 0 },
    mask: (1n << BigInt(coordToGlobalId({ x: 3, y: 0, z: 0 }))) | // Far East
          (1n << BigInt(coordToGlobalId({ x: 1, y: 1, z: 0 }))) | // North of East neighbor
          (1n << BigInt(coordToGlobalId({ x: 2, y: 0, z: 1 }))),   // Up from further East
  },
  'multi-dim-path': {
    label: 'Multi-Dimension DOR',
    description: 'src=(0,0,0) dst=(3,3,3): routes X→Y→Z through all dimensions with wraps',
    mode: 'p2p',
    src: { x: 0, y: 0, z: 0 },
    dst: { x: 3, y: 3, z: 3 },
  },
};

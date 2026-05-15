import { describe, it, expect } from 'vitest';
import { computeRouterLocal, getInjectionVC } from './router-local';
import { computeP2PRoute, computeMulticastTree } from './path-builder';
import {
  TOTAL_NODES,
  DEST_LOCAL, DEST_DOWN, DEST_UP, DEST_NORTH, DEST_WEST, DEST_SOUTH, DEST_EAST,
  coordToGlobalId, globalIdToCoord,
} from './types';
import type { Port } from './types';
import p2pVectors from './testdata/p2p-golden-vectors.json';
import mcastVectors from './testdata/mcast-golden-vectors.json';

function bit(dest: number, pos: number): boolean {
  return (dest & (1 << pos)) !== 0;
}

function popcount(n: number): number {
  let count = 0;
  while (n) { count += n & 1; n >>= 1; }
  return count;
}

describe('coordToGlobalId / globalIdToCoord', () => {
  it('round-trips all 64 nodes', () => {
    for (let x = 0; x < 4; x++)
      for (let y = 0; y < 4; y++)
        for (let z = 0; z < 4; z++) {
          const gid = coordToGlobalId({ x, y, z });
          expect(gid).toBe(x * 16 + y * 4 + z);
          const c = globalIdToCoord(gid);
          expect(c).toEqual({ x, y, z });
        }
  });
});

describe('getInjectionVC', () => {
  it('P2P injects at VC0', () => expect(getInjectionVC('p2p')).toBe(0));
  it('Multicast injects at VC2', () => expect(getInjectionVC('multicast')).toBe(2));
});

describe('computeRouterLocal P2P', () => {
  it('self-delivery: dest=local, vc unchanged', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 0, y: 0, z: 0 }, 0n, 'local', 0);
    expect(r.dest).toBe(1 << DEST_LOCAL);
    expect(r.nextVC).toBe(0);
    expect(r.datelineCrossed).toBe(false);
  });

  it('simple East: (0,0,0) -> (1,0,0)', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 1, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_EAST)).toBe(true);
    expect(popcount(r.dest)).toBe(1);
    expect(r.datelineCrossed).toBe(false);
    expect(r.nextVC).toBe(0);
  });

  it('wrap West: (0,0,0) -> (3,0,0) crosses dateline', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 3, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_WEST)).toBe(true);
    expect(r.datelineCrossed).toBe(true);
    expect(r.nextVC).toBe(1);
  });

  it('DOR X-first: (0,0,0) -> (2,3,1) outputs East only', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 2, y: 3, z: 1 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_EAST)).toBe(true);
    expect(popcount(r.dest)).toBe(1);
  });

  it('Y routing after X: (2,0,0) -> (2,3,0) wraps South (0->3 is wrap)', () => {
    const r = computeRouterLocal({ x: 2, y: 0, z: 0 }, 'p2p', { x: 2, y: 3, z: 0 }, 0n, 'east', 0);
    expect(bit(r.dest, DEST_SOUTH)).toBe(true);
    expect(popcount(r.dest)).toBe(1);
    expect(r.datelineCrossed).toBe(true); // Y dateline: 0->3
  });

  it('Z routing after X,Y: (2,3,0) -> (2,3,1) outputs Up', () => {
    const r = computeRouterLocal({ x: 2, y: 3, z: 0 }, 'p2p', { x: 2, y: 3, z: 1 }, 0n, 'north', 0);
    expect(bit(r.dest, DEST_UP)).toBe(true);
  });

  // Distance-2 tie cases (AC-1.1)
  it('distance-2 tie X: (0,0,0) -> (2,0,0) goes East (not West)', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 2, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_EAST)).toBe(true);
    expect(bit(r.dest, DEST_WEST)).toBe(false);
  });

  it('distance-2 tie X: (2,0,0) -> (0,0,0) goes West', () => {
    const r = computeRouterLocal({ x: 2, y: 0, z: 0 }, 'p2p', { x: 0, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_WEST)).toBe(true);
    expect(bit(r.dest, DEST_EAST)).toBe(false);
  });

  it('distance-2 tie Y: (0,0,0) -> (0,2,0) goes North', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 0, y: 2, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_NORTH)).toBe(true);
  });

  it('distance-2 tie Z: (0,0,0) -> (0,0,2) goes Up', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 0, y: 0, z: 2 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_UP)).toBe(true);
  });

  // VC transitions (AC-2)
  it('VC1 is sticky: stays VC1 even without dateline crossing', () => {
    const r = computeRouterLocal({ x: 1, y: 0, z: 0 }, 'p2p', { x: 2, y: 0, z: 0 }, 0n, 'west', 1);
    expect(r.nextVC).toBe(1);
    expect(r.datelineCrossed).toBe(false);
  });

  it('non-dateline wrap does NOT promote: node 1->3', () => {
    const r = computeRouterLocal({ x: 1, y: 0, z: 0 }, 'p2p', { x: 3, y: 0, z: 0 }, 0n, 'local', 0);
    expect(r.datelineCrossed).toBe(false);
    expect(r.nextVC).toBe(0);
  });

  it('VC1 never demotes to VC0', () => {
    const r = computeRouterLocal({ x: 1, y: 0, z: 0 }, 'p2p', { x: 2, y: 0, z: 0 }, 0n, 'west', 1);
    expect(r.nextVC).toBe(1);
  });

  // 3->0 wrap promotion (X axis)
  it('wrap East 3->0 crosses dateline and promotes VC', () => {
    const r = computeRouterLocal({ x: 3, y: 0, z: 0 }, 'p2p', { x: 0, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_EAST)).toBe(true);
    expect(r.datelineCrossed).toBe(true);
    expect(r.nextVC).toBe(1);
  });

  // Y-axis wrap 3->0 promotion
  it('wrap North Y: 3->0 crosses dateline and promotes VC', () => {
    const r = computeRouterLocal({ x: 0, y: 3, z: 0 }, 'p2p', { x: 0, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_NORTH)).toBe(true);
    expect(r.datelineCrossed).toBe(true);
    expect(r.nextVC).toBe(1);
  });

  // Y-axis wrap: also check nextVC (not just datelineCrossed)
  it('Y wrap South 0->3 crosses dateline and promotes VC', () => {
    const r = computeRouterLocal({ x: 2, y: 0, z: 0 }, 'p2p', { x: 2, y: 3, z: 0 }, 0n, 'east', 0);
    expect(bit(r.dest, DEST_SOUTH)).toBe(true);
    expect(r.datelineCrossed).toBe(true);
    expect(r.nextVC).toBe(1);
  });

  // Z-axis wrap tests
  it('Z wrap Up 3->0 crosses dateline and promotes VC', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 3 }, 'p2p', { x: 0, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_UP)).toBe(true);
    expect(r.datelineCrossed).toBe(true);
    expect(r.nextVC).toBe(1);
  });

  it('Z wrap Down 0->3 crosses dateline and promotes VC', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'p2p', { x: 0, y: 0, z: 3 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(r.datelineCrossed).toBe(true);
    expect(r.nextVC).toBe(1);
  });

  // Distance-2 tie: opposite polarities for Y and Z
  it('distance-2 tie Y: (0,2,0) -> (0,0,0) goes South', () => {
    const r = computeRouterLocal({ x: 0, y: 2, z: 0 }, 'p2p', { x: 0, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_SOUTH)).toBe(true);
    expect(bit(r.dest, DEST_NORTH)).toBe(false);
  });

  it('distance-2 tie Z: (0,0,2) -> (0,0,0) goes Down', () => {
    const r = computeRouterLocal({ x: 0, y: 0, z: 2 }, 'p2p', { x: 0, y: 0, z: 0 }, 0n, 'local', 0);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(bit(r.dest, DEST_UP)).toBe(false);
  });

  // At-destination with VC1 preserves VC1
  it('at destination with VC1: preserves VC1', () => {
    const r = computeRouterLocal({ x: 2, y: 0, z: 0 }, 'p2p', { x: 2, y: 0, z: 0 }, 0n, 'west', 1);
    expect(r.dest).toBe(1 << DEST_LOCAL);
    expect(r.nextVC).toBe(1);
    expect(r.datelineCrossed).toBe(false);
  });

  // P2P never produces multiple direction bits
  it('all 4096 P2P pairs produce exactly 1 dest bit', () => {
    for (let srcId = 0; srcId < TOTAL_NODES; srcId++) {
      const src = globalIdToCoord(srcId);
      for (let dstId = 0; dstId < TOTAL_NODES; dstId++) {
        const dst = globalIdToCoord(dstId);
        const r = computeRouterLocal(src, 'p2p', dst, 0n, 'local', 0);
        expect(popcount(r.dest)).toBe(1);
      }
    }
  });
});

describe('computeRouterLocal Multicast', () => {
  // AC-3: Per-port pruning
  it('from Local: forwards E,W,N,S,U,D but NOT local (self-delivery suppressed)', () => {
    // Mask with all 64 bits set
    const allMask = (1n << 64n) - 1n;
    const r = computeRouterLocal({ x: 2, y: 2, z: 2 }, 'multicast', { x: 0, y: 0, z: 0 }, allMask, 'local', 2);
    expect(bit(r.dest, DEST_EAST)).toBe(true);
    expect(bit(r.dest, DEST_WEST)).toBe(true);
    expect(bit(r.dest, DEST_NORTH)).toBe(true);
    expect(bit(r.dest, DEST_SOUTH)).toBe(true);
    expect(bit(r.dest, DEST_UP)).toBe(true);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(bit(r.dest, DEST_LOCAL)).toBe(false); // self-delivery suppressed
  });

  it('from East: blocks East only, West allowed', () => {
    const allMask = (1n << 64n) - 1n;
    const r = computeRouterLocal({ x: 2, y: 2, z: 2 }, 'multicast', { x: 0, y: 0, z: 0 }, allMask, 'east', 2);
    expect(bit(r.dest, DEST_EAST)).toBe(false);
    expect(bit(r.dest, DEST_WEST)).toBe(true);
    expect(bit(r.dest, DEST_NORTH)).toBe(true);
    expect(bit(r.dest, DEST_SOUTH)).toBe(true);
    expect(bit(r.dest, DEST_UP)).toBe(true);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(bit(r.dest, DEST_LOCAL)).toBe(true);
  });

  it('from West: blocks West only, East allowed', () => {
    const allMask = (1n << 64n) - 1n;
    const r = computeRouterLocal({ x: 2, y: 2, z: 2 }, 'multicast', { x: 0, y: 0, z: 0 }, allMask, 'west', 2);
    expect(bit(r.dest, DEST_EAST)).toBe(true);
    expect(bit(r.dest, DEST_WEST)).toBe(false);
    expect(bit(r.dest, DEST_NORTH)).toBe(true);
    expect(bit(r.dest, DEST_SOUTH)).toBe(true);
    expect(bit(r.dest, DEST_UP)).toBe(true);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(bit(r.dest, DEST_LOCAL)).toBe(true);
  });

  it('from North: blocks E, W, North', () => {
    const allMask = (1n << 64n) - 1n;
    const r = computeRouterLocal({ x: 2, y: 2, z: 2 }, 'multicast', { x: 0, y: 0, z: 0 }, allMask, 'north', 2);
    expect(bit(r.dest, DEST_EAST)).toBe(false);
    expect(bit(r.dest, DEST_WEST)).toBe(false);
    expect(bit(r.dest, DEST_NORTH)).toBe(false);
    expect(bit(r.dest, DEST_SOUTH)).toBe(true);
    expect(bit(r.dest, DEST_UP)).toBe(true);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(bit(r.dest, DEST_LOCAL)).toBe(true);
  });

  it('from South: blocks E, W, South', () => {
    const allMask = (1n << 64n) - 1n;
    const r = computeRouterLocal({ x: 2, y: 2, z: 2 }, 'multicast', { x: 0, y: 0, z: 0 }, allMask, 'south', 2);
    expect(bit(r.dest, DEST_EAST)).toBe(false);
    expect(bit(r.dest, DEST_WEST)).toBe(false);
    expect(bit(r.dest, DEST_SOUTH)).toBe(false);
    expect(bit(r.dest, DEST_NORTH)).toBe(true);
    expect(bit(r.dest, DEST_UP)).toBe(true);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(bit(r.dest, DEST_LOCAL)).toBe(true);
  });

  it('from Up: blocks E, W, N, S, Up', () => {
    const allMask = (1n << 64n) - 1n;
    const r = computeRouterLocal({ x: 2, y: 2, z: 2 }, 'multicast', { x: 0, y: 0, z: 0 }, allMask, 'up', 2);
    expect(bit(r.dest, DEST_EAST)).toBe(false);
    expect(bit(r.dest, DEST_WEST)).toBe(false);
    expect(bit(r.dest, DEST_NORTH)).toBe(false);
    expect(bit(r.dest, DEST_SOUTH)).toBe(false);
    expect(bit(r.dest, DEST_UP)).toBe(false);
    expect(bit(r.dest, DEST_DOWN)).toBe(true);
    expect(bit(r.dest, DEST_LOCAL)).toBe(true);
  });

  it('from Down: blocks E, W, N, S, Down', () => {
    const allMask = (1n << 64n) - 1n;
    const r = computeRouterLocal({ x: 2, y: 2, z: 2 }, 'multicast', { x: 0, y: 0, z: 0 }, allMask, 'down', 2);
    expect(bit(r.dest, DEST_EAST)).toBe(false);
    expect(bit(r.dest, DEST_WEST)).toBe(false);
    expect(bit(r.dest, DEST_NORTH)).toBe(false);
    expect(bit(r.dest, DEST_SOUTH)).toBe(false);
    expect(bit(r.dest, DEST_UP)).toBe(true);
    expect(bit(r.dest, DEST_DOWN)).toBe(false);
    expect(bit(r.dest, DEST_LOCAL)).toBe(true);
  });

  // AC-6: Multicast always VC2
  it('multicast always uses VC2', () => {
    const mask = 1n << 10n;
    const r = computeRouterLocal({ x: 0, y: 0, z: 0 }, 'multicast', { x: 0, y: 0, z: 0 }, mask, 'local', 0);
    expect(r.nextVC).toBe(2);
  });

  // AC-5: Source self-delivery
  it('source self-delivery suppressed on local injection', () => {
    const srcGid = coordToGlobalId({ x: 1, y: 1, z: 1 });
    const mask = 1n << BigInt(srcGid); // only the source
    const r = computeRouterLocal({ x: 1, y: 1, z: 1 }, 'multicast', { x: 0, y: 0, z: 0 }, mask, 'local', 2);
    expect(bit(r.dest, DEST_LOCAL)).toBe(false);
    expect(r.dest).toBe(0);
  });

  it('transit node delivers locally when mask bit set', () => {
    const transitGid = coordToGlobalId({ x: 1, y: 0, z: 0 });
    // Mask has (1,0,0) and (2,0,0)
    const mask = (1n << BigInt(transitGid)) | (1n << BigInt(coordToGlobalId({ x: 2, y: 0, z: 0 })));
    const r = computeRouterLocal({ x: 1, y: 0, z: 0 }, 'multicast', { x: 0, y: 0, z: 0 }, mask, 'west', 2);
    expect(bit(r.dest, DEST_LOCAL)).toBe(true);
    expect(bit(r.dest, DEST_EAST)).toBe(true);
  });
});

describe('computeP2PRoute', () => {
  it('self-delivery: single step', () => {
    const steps = computeP2PRoute({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(steps.length).toBe(1);
    expect(steps[0].direction).toBe('Local');
  });

  it('adjacent East: 2 steps', () => {
    const steps = computeP2PRoute({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    expect(steps.length).toBe(2);
    expect(steps[0].direction).toBe('E');
    expect(steps[1].direction).toBe('Local');
  });

  it('multi-dimension path follows DOR X->Y->Z', () => {
    const steps = computeP2PRoute({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 });
    const directions = steps.map(s => s.direction);
    // Should be E, N, U, Local
    expect(directions).toEqual(['E', 'N', 'U', 'Local']);
  });

  it('wrap-around with dateline crossing', () => {
    const steps = computeP2PRoute({ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 });
    expect(steps[0].direction).toBe('W');
    expect(steps[0].datelineCrossed).toBe(true);
    expect(steps[0].vcAfter).toBe(1);
    expect(steps[1].direction).toBe('Local');
  });

  it('VC1 remains sticky through subsequent non-wrap hops', () => {
    // (0,0,0) -> (3,1,0): wraps West (dateline, VC0->VC1), then routes North (stays VC1)
    const steps = computeP2PRoute({ x: 0, y: 0, z: 0 }, { x: 3, y: 1, z: 0 });
    expect(steps[0].direction).toBe('W');
    expect(steps[0].datelineCrossed).toBe(true);
    expect(steps[0].vcAfter).toBe(1);
    // After wrap, VC1 should stick through the Y hop
    expect(steps[1].direction).toBe('N');
    expect(steps[1].vcBefore).toBe(1);
    expect(steps[1].vcAfter).toBe(1);
    expect(steps[1].datelineCrossed).toBe(false);
    expect(steps[2].direction).toBe('Local');
  });

  it('all 4096 routes terminate at destination', () => {
    for (let srcId = 0; srcId < TOTAL_NODES; srcId++) {
      const src = globalIdToCoord(srcId);
      for (let dstId = 0; dstId < TOTAL_NODES; dstId++) {
        const dst = globalIdToCoord(dstId);
        const steps = computeP2PRoute(src, dst);
        const lastStep = steps[steps.length - 1];
        expect(lastStep.direction).toBe('Local');
        expect(lastStep.node).toEqual(dst);
      }
    }
  });
});

describe('computeMulticastTree', () => {
  it('single destination produces a path', () => {
    const dstGid = coordToGlobalId({ x: 2, y: 0, z: 0 });
    const mask = 1n << BigInt(dstGid);
    const tree = computeMulticastTree({ x: 0, y: 0, z: 0 }, mask);
    expect(tree.node).toEqual({ x: 0, y: 0, z: 0 });
    expect(tree.deliverLocal).toBe(false); // source self-delivery suppressed
    expect(tree.children.length).toBeGreaterThan(0);
  });

  it('multicast tree does not use wrap-around links', () => {
    const allMask = (1n << 64n) - 1n;
    const tree = computeMulticastTree({ x: 0, y: 0, z: 0 }, allMask);

    function checkNoWrap(node: typeof tree) {
      for (const child of node.children) {
        const from = node.node;
        const to = child.target.node;
        // No wrap means no 3->0 or 0->3 in any dimension
        const dx = Math.abs(from.x - to.x);
        const dy = Math.abs(from.y - to.y);
        const dz = Math.abs(from.z - to.z);
        expect(dx).toBeLessThanOrEqual(1);
        expect(dy).toBeLessThanOrEqual(1);
        expect(dz).toBeLessThanOrEqual(1);
        checkNoWrap(child.target);
      }
    }
    checkNoWrap(tree);
  });

  it('empty mask produces no children', () => {
    const tree = computeMulticastTree({ x: 0, y: 0, z: 0 }, 0n);
    expect(tree.children.length).toBe(0);
    expect(tree.deliverLocal).toBe(false);
  });

  it('delivers to exactly the set of masked destinations (excluding source)', () => {
    // Source (1,1,1), destinations: (2,1,1), (1,2,1), (1,1,2), (1,1,1) [self]
    const dests = [
      { x: 2, y: 1, z: 1 },
      { x: 1, y: 2, z: 1 },
      { x: 1, y: 1, z: 2 },
      { x: 1, y: 1, z: 1 }, // self - should be suppressed at source
    ];
    let mask = 0n;
    for (const d of dests) {
      mask |= 1n << BigInt(coordToGlobalId(d));
    }
    const tree = computeMulticastTree({ x: 1, y: 1, z: 1 }, mask);

    // Collect all delivered nodes
    const delivered: string[] = [];
    function collectDelivered(node: typeof tree) {
      if (node.deliverLocal) {
        delivered.push(`${node.node.x},${node.node.y},${node.node.z}`);
      }
      for (const child of node.children) {
        collectDelivered(child.target);
      }
    }
    collectDelivered(tree);

    // Source self-delivery suppressed, but transit nodes deliver
    expect(delivered).toContain('2,1,1');
    expect(delivered).toContain('1,2,1');
    expect(delivered).toContain('1,1,2');
    expect(delivered).not.toContain('1,1,1'); // self-delivery suppressed
    // No duplicate deliveries
    expect(new Set(delivered).size).toBe(delivered.length);
  });
});

describe('dest[6:0] bit ordering', () => {
  it('matches RTL: {east[6], south[5], west[4], north[3], up[2], down[1], local[0]}', () => {
    expect(DEST_EAST).toBe(6);
    expect(DEST_SOUTH).toBe(5);
    expect(DEST_WEST).toBe(4);
    expect(DEST_NORTH).toBe(3);
    expect(DEST_UP).toBe(2);
    expect(DEST_DOWN).toBe(1);
    expect(DEST_LOCAL).toBe(0);
  });
});

interface GoldenVector {
  routerCoord: { x: number; y: number; z: number };
  mode: string;
  dst: { x: number; y: number; z: number };
  mask: string;
  inputPort: string;
  curVC: number;
  expectedDest: number;
  expectedNextVC: number;
}

describe('RTL golden vectors: P2P', () => {
  const vectors = p2pVectors as GoldenVector[];

  it(`loads ${vectors.length} P2P vectors`, () => {
    expect(vectors.length).toBe(8192);
  });

  it('all P2P vectors match RTL output', () => {
    let mismatches = 0;
    const failures: string[] = [];

    for (const v of vectors) {
      const result = computeRouterLocal(
        v.routerCoord,
        'p2p',
        v.dst,
        0n,
        v.inputPort as Port,
        v.curVC,
      );

      if (result.dest !== v.expectedDest || result.nextVC !== v.expectedNextVC) {
        mismatches++;
        if (failures.length < 10) {
          failures.push(
            `(${v.routerCoord.x},${v.routerCoord.y},${v.routerCoord.z})->(${v.dst.x},${v.dst.y},${v.dst.z}) VC${v.curVC}: ` +
            `got dest=${result.dest},vc=${result.nextVC} expected dest=${v.expectedDest},vc=${v.expectedNextVC}`
          );
        }
      }
    }

    if (mismatches > 0) {
      expect.fail(`${mismatches} P2P vectors mismatched RTL:\n${failures.join('\n')}`);
    }
  });
});

describe('RTL golden vectors: Multicast', () => {
  const vectors = mcastVectors as GoldenVector[];

  it(`loads ${vectors.length} multicast vectors`, () => {
    expect(vectors.length).toBeGreaterThan(0);
  });

  it('all multicast vectors match RTL output', () => {
    let mismatches = 0;
    const failures: string[] = [];

    for (const v of vectors) {
      const mask = BigInt('0x' + v.mask);
      const result = computeRouterLocal(
        v.routerCoord,
        'multicast',
        v.dst,
        mask,
        v.inputPort as Port,
        v.curVC,
      );

      if (result.dest !== v.expectedDest || result.nextVC !== v.expectedNextVC) {
        mismatches++;
        if (failures.length < 10) {
          failures.push(
            `(${v.routerCoord.x},${v.routerCoord.y},${v.routerCoord.z}) port=${v.inputPort} mask=${v.mask}: ` +
            `got dest=${result.dest},vc=${result.nextVC} expected dest=${v.expectedDest},vc=${v.expectedNextVC}`
          );
        }
      }
    }

    if (mismatches > 0) {
      expect.fail(`${mismatches} multicast vectors mismatched RTL:\n${failures.join('\n')}`);
    }
  });
});

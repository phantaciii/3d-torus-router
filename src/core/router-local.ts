/**
 * Router-local computation engine.
 * Mirrors RC.sv combinational logic exactly.
 * This is the primary correctness boundary.
 */
import type { Coord3D, Port, RouterLocalResult } from './types';
import {
  NOC_SIZE, DEST_LOCAL, DEST_DOWN, DEST_UP,
  DEST_NORTH, DEST_WEST, DEST_SOUTH, DEST_EAST,
  coordToGlobalId,
} from './types';

// Port ID encoding matching RTL (RC.sv i_port field)
const PORT_ID: Record<Port, number> = {
  local: 1, east: 2, west: 3, north: 4, south: 5, up: 6, down: 7,
};

/**
 * Compute router-local routing decision.
 * Given current router coordinates, packet mode/destination, input port, and current VC,
 * produces the output dest[6:0] and next VC exactly as RC.sv does.
 */
export function computeRouterLocal(
  coord: Coord3D,
  mode: 'p2p' | 'multicast',
  dst: Coord3D,
  mask: bigint,
  inputPort: Port,
  curVC: number,
): RouterLocalResult {
  if (mode === 'p2p') {
    return computeP2P(coord, dst, curVC);
  } else {
    return computeMulticast(coord, mask, inputPort, curVC);
  }
}

function computeP2P(coord: Coord3D, dst: Coord3D, curVC: number): RouterLocalResult {
  const { x: XID, y: YID, z: ZID } = coord;
  const { x: XDEST, y: YDEST, z: ZDEST } = dst;

  // DOR predicates: strictly X first, then Y, then Z
  const routingX = XDEST !== XID;
  const routingY = XDEST === XID && YDEST !== YID;
  const routingZ = XDEST === XID && YDEST === YID && ZDEST !== ZID;

  let dest = 0;
  let datelineCrossed = false;

  if (!routingX && !routingY && !routingZ) {
    // At destination - local delivery
    dest = 1 << DEST_LOCAL;
  } else if (routingX) {
    // Route in X dimension
    // RTL uses direct comparison with special wrap cases
    const goEast = (XDEST > XID && !(XID === 0 && XDEST === NOC_SIZE - 1)) ||
                   (XID === NOC_SIZE - 1 && XDEST === 0);
    const goWest = (XDEST < XID && !(XID === NOC_SIZE - 1 && XDEST === 0)) ||
                   (XID === 0 && XDEST === NOC_SIZE - 1);

    if (goEast) {
      dest = 1 << DEST_EAST;
    } else if (goWest) {
      dest = 1 << DEST_WEST;
    }

    // Dateline crossing: only at boundary (N-1 <-> 0)
    datelineCrossed = (XID === NOC_SIZE - 1 && XDEST === 0) ||
                      (XID === 0 && XDEST === NOC_SIZE - 1);
  } else if (routingY) {
    const goNorth = (YDEST > YID && !(YID === 0 && YDEST === NOC_SIZE - 1)) ||
                    (YID === NOC_SIZE - 1 && YDEST === 0);
    const goSouth = (YDEST < YID && !(YID === NOC_SIZE - 1 && YDEST === 0)) ||
                    (YID === 0 && YDEST === NOC_SIZE - 1);

    if (goNorth) {
      dest = 1 << DEST_NORTH;
    } else if (goSouth) {
      dest = 1 << DEST_SOUTH;
    }

    datelineCrossed = (YID === NOC_SIZE - 1 && YDEST === 0) ||
                      (YID === 0 && YDEST === NOC_SIZE - 1);
  } else if (routingZ) {
    const goUp = (ZDEST > ZID && !(ZID === 0 && ZDEST === NOC_SIZE - 1)) ||
                 (ZID === NOC_SIZE - 1 && ZDEST === 0);
    const goDown = (ZDEST < ZID && !(ZID === NOC_SIZE - 1 && ZDEST === 0)) ||
                   (ZID === 0 && ZDEST === NOC_SIZE - 1);

    if (goUp) {
      dest = 1 << DEST_UP;
    } else if (goDown) {
      dest = 1 << DEST_DOWN;
    }

    datelineCrossed = (ZID === NOC_SIZE - 1 && ZDEST === 0) ||
                      (ZID === 0 && ZDEST === NOC_SIZE - 1);
  }

  // VC transition logic (matches RC.sv)
  // Multicast always VC2, handled in computeMulticast
  // P2P: if already VC1, stay VC1 (sticky). If crossing dateline, promote to VC1.
  let nextVC = curVC;
  if (routingX || routingY || routingZ) {
    if (curVC === 1 || datelineCrossed) {
      nextVC = 1;
    } else {
      nextVC = 0;
    }
  }
  // At destination: carry through cur_vc unchanged (nextVC = curVC, already set)

  return { dest, nextVC, datelineCrossed };
}

function computeMulticast(
  coord: Coord3D,
  mask: bigint,
  inputPort: Port,
  _curVC: number,
): RouterLocalResult {
  const { x: XID, y: YID, z: ZID } = coord;
  const iPort = PORT_ID[inputPort];

  // Scan mask for destinations in each direction
  // Multicast uses linear (non-wrap) comparison only
  let hasEast = false, hasWest = false;
  let hasNorth = false, hasSouth = false;
  let hasUp = false, hasDown = false;
  let hasLocal = false;

  for (let x = 0; x < NOC_SIZE; x++) {
    for (let y = 0; y < NOC_SIZE; y++) {
      for (let z = 0; z < NOC_SIZE; z++) {
        const gid = coordToGlobalId({ x, y, z });
        if ((mask >> BigInt(gid)) & 1n) {
          if (x > XID) hasEast = true;
          if (x < XID) hasWest = true;
          if (x === XID && y > YID) hasNorth = true;
          if (x === XID && y < YID) hasSouth = true;
          if (x === XID && y === YID && z > ZID) hasUp = true;
          if (x === XID && y === YID && z < ZID) hasDown = true;
          if (x === XID && y === YID && z === ZID) hasLocal = true;
        }
      }
    }
  }

  // Apply DOR pruning based on input port
  let allowEast = false, allowWest = false;
  let allowNorth = false, allowSouth = false;
  let allowUp = false, allowDown = false;
  let allowLocal = false;

  switch (iPort) {
    case 1: // Local injection
      allowEast = hasEast;
      allowWest = hasWest;
      allowNorth = hasNorth;
      allowSouth = hasSouth;
      allowUp = hasUp;
      allowDown = hasDown;
      // Source self-delivery suppressed on local injection
      allowLocal = false;
      break;
    case 2: // From East - block East only, West allowed
      allowEast = false;
      allowWest = hasWest;
      allowNorth = hasNorth;
      allowSouth = hasSouth;
      allowUp = hasUp;
      allowDown = hasDown;
      allowLocal = hasLocal;
      break;
    case 3: // From West - block West only, East allowed
      allowEast = hasEast;
      allowWest = false;
      allowNorth = hasNorth;
      allowSouth = hasSouth;
      allowUp = hasUp;
      allowDown = hasDown;
      allowLocal = hasLocal;
      break;
    case 4: // From North - block E, W, North
      allowEast = false;
      allowWest = false;
      allowNorth = false;
      allowSouth = hasSouth;
      allowUp = hasUp;
      allowDown = hasDown;
      allowLocal = hasLocal;
      break;
    case 5: // From South - block E, W, South
      allowEast = false;
      allowWest = false;
      allowNorth = hasNorth;
      allowSouth = false;
      allowUp = hasUp;
      allowDown = hasDown;
      allowLocal = hasLocal;
      break;
    case 6: // From Up - block E, W, N, S, Up
      allowEast = false;
      allowWest = false;
      allowNorth = false;
      allowSouth = false;
      allowUp = false;
      allowDown = hasDown;
      allowLocal = hasLocal;
      break;
    case 7: // From Down - block E, W, N, S, Down
      allowEast = false;
      allowWest = false;
      allowNorth = false;
      allowSouth = false;
      allowUp = hasUp;
      allowDown = false;
      allowLocal = hasLocal;
      break;
  }

  let dest = 0;
  if (allowEast) dest |= 1 << DEST_EAST;
  if (allowSouth) dest |= 1 << DEST_SOUTH;
  if (allowWest) dest |= 1 << DEST_WEST;
  if (allowNorth) dest |= 1 << DEST_NORTH;
  if (allowUp) dest |= 1 << DEST_UP;
  if (allowDown) dest |= 1 << DEST_DOWN;
  if (allowLocal) dest |= 1 << DEST_LOCAL;

  // Multicast always uses VC2
  return { dest, nextVC: 2, datelineCrossed: false };
}

/**
 * Source injection VC assignment.
 * Separate from RC transit logic per AC-13.
 */
export function getInjectionVC(mode: 'p2p' | 'multicast'): number {
  return mode === 'p2p' ? 0 : 2;
}

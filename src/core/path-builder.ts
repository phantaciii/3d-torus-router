/**
 * Path and tree builder layer.
 * Calls computeRouterLocal hop-by-hop to build end-to-end paths/trees.
 */
import type { Coord3D, Port, Direction, RouteStep, MulticastTreeNode, MulticastTreeEdge } from './types';
import {
  NOC_SIZE, DEST_LOCAL, DEST_DOWN, DEST_UP,
  DEST_NORTH, DEST_WEST, DEST_SOUTH, DEST_EAST,
  destBitToPort, portToDirection,
} from './types';
import { computeRouterLocal, getInjectionVC } from './router-local';

const DEST_BITS = [DEST_EAST, DEST_SOUTH, DEST_WEST, DEST_NORTH, DEST_UP, DEST_DOWN, DEST_LOCAL];

function nextCoord(coord: Coord3D, port: Port): Coord3D {
  const { x, y, z } = coord;
  switch (port) {
    case 'east':  return { x: (x + 1) % NOC_SIZE, y, z };
    case 'west':  return { x: (x - 1 + NOC_SIZE) % NOC_SIZE, y, z };
    case 'north': return { x, y: (y + 1) % NOC_SIZE, z };
    case 'south': return { x, y: (y - 1 + NOC_SIZE) % NOC_SIZE, z };
    case 'up':    return { x, y, z: (z + 1) % NOC_SIZE };
    case 'down':  return { x, y, z: (z - 1 + NOC_SIZE) % NOC_SIZE };
    case 'local': return { x, y, z };
  }
}

function oppositePort(port: Port): Port {
  const map: Record<Port, Port> = {
    east: 'west', west: 'east', north: 'south', south: 'north',
    up: 'down', down: 'up', local: 'local',
  };
  return map[port];
}

/**
 * Compute P2P route from src to dst.
 * Returns ordered list of route steps (one per hop including source and destination).
 */
export function computeP2PRoute(src: Coord3D, dst: Coord3D): RouteStep[] {
  const steps: RouteStep[] = [];
  let current = { ...src };
  let curVC = getInjectionVC('p2p'); // VC0
  let inPort: Port = 'local';

  for (let hop = 0; hop < NOC_SIZE * 3 + 1; hop++) { // max hops safety
    const result = computeRouterLocal(current, 'p2p', dst, 0n, inPort, curVC);

    // Find which direction bit is set
    let outPort: Port = 'local';
    let direction: Direction = 'Local';
    for (const bit of DEST_BITS) {
      if (result.dest & (1 << bit)) {
        outPort = destBitToPort(bit);
        direction = portToDirection(outPort);
        break;
      }
    }

    steps.push({
      node: { ...current },
      inPort,
      outPort,
      vcBefore: curVC,
      vcAfter: result.nextVC,
      datelineCrossed: result.datelineCrossed,
      direction,
    });

    if (outPort === 'local') {
      break; // Delivered
    }

    // Move to next router
    const next = nextCoord(current, outPort);
    inPort = oppositePort(outPort);
    curVC = result.nextVC;
    current = next;
  }

  return steps;
}

/**
 * Compute multicast tree from src with given mask.
 * Returns a tree rooted at the source node.
 */
export function computeMulticastTree(src: Coord3D, mask: bigint): MulticastTreeNode {
  return buildMulticastSubtree(src, mask, 'local', getInjectionVC('multicast'));
}

function buildMulticastSubtree(
  coord: Coord3D,
  mask: bigint,
  inPort: Port,
  curVC: number,
): MulticastTreeNode {
  const result = computeRouterLocal(coord, 'multicast', { x: 0, y: 0, z: 0 }, mask, inPort, curVC);
  const deliverLocal = (result.dest & (1 << DEST_LOCAL)) !== 0;

  const children: MulticastTreeEdge[] = [];

  // For each output direction (except local), recurse
  for (const bit of [DEST_EAST, DEST_SOUTH, DEST_WEST, DEST_NORTH, DEST_UP, DEST_DOWN]) {
    if (result.dest & (1 << bit)) {
      const outPort = destBitToPort(bit);
      const direction = portToDirection(outPort);
      const neighbor = nextCoord(coord, outPort);
      const neighborInPort = oppositePort(outPort);

      const childNode = buildMulticastSubtree(
        neighbor,
        mask,
        neighborInPort,
        result.nextVC,
      );

      children.push({ direction, outPort, target: childNode });
    }
  }

  return {
    node: { ...coord },
    inPort,
    vcBefore: curVC,
    vcAfter: result.nextVC,
    children,
    deliverLocal,
  };
}

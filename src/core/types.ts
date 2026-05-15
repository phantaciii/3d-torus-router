export interface Coord3D {
  x: number;
  y: number;
  z: number;
}

export type Port = 'local' | 'east' | 'west' | 'north' | 'south' | 'up' | 'down';
export type Direction = 'E' | 'W' | 'N' | 'S' | 'U' | 'D' | 'Local';
export type Mode = 'p2p' | 'multicast';

export interface RouterLocalResult {
  dest: number;           // 7-bit: {east[6], south[5], west[4], north[3], up[2], down[1], local[0]}
  nextVC: number;         // 0, 1, or 2
  datelineCrossed: boolean;
}

export interface RouteStep {
  node: Coord3D;
  inPort: Port;
  outPort: Port;
  vcBefore: number;
  vcAfter: number;
  datelineCrossed: boolean;
  direction: Direction;
}

export interface MulticastTreeNode {
  node: Coord3D;
  inPort: Port;
  vcBefore: number;
  vcAfter: number;
  children: MulticastTreeEdge[];
  deliverLocal: boolean;
}

export interface MulticastTreeEdge {
  direction: Direction;
  outPort: Port;
  target: MulticastTreeNode;
}

// dest[6:0] bit positions matching RTL: {east, south, west, north, up, down, local}
export const DEST_LOCAL = 0;
export const DEST_DOWN  = 1;
export const DEST_UP    = 2;
export const DEST_NORTH = 3;
export const DEST_WEST  = 4;
export const DEST_SOUTH = 5;
export const DEST_EAST  = 6;

// Network constants
export const NOC_SIZE = 4;
export const TOTAL_NODES = NOC_SIZE ** 3; // 64

export function coordToGlobalId(c: Coord3D): number {
  return c.x * NOC_SIZE * NOC_SIZE + c.y * NOC_SIZE + c.z;
}

export function globalIdToCoord(id: number): Coord3D {
  const x = Math.floor(id / (NOC_SIZE * NOC_SIZE));
  const y = Math.floor((id % (NOC_SIZE * NOC_SIZE)) / NOC_SIZE);
  const z = id % NOC_SIZE;
  return { x, y, z };
}

export function portToDirection(port: Port): Direction {
  const map: Record<Port, Direction> = {
    east: 'E', west: 'W', north: 'N', south: 'S', up: 'U', down: 'D', local: 'Local',
  };
  return map[port];
}

export function destBitToPort(bit: number): Port {
  const map: Record<number, Port> = {
    [DEST_LOCAL]: 'local',
    [DEST_DOWN]: 'down',
    [DEST_UP]: 'up',
    [DEST_NORTH]: 'north',
    [DEST_WEST]: 'west',
    [DEST_SOUTH]: 'south',
    [DEST_EAST]: 'east',
  };
  return map[bit];
}

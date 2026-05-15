import type { Coord3D } from '../core/types';
import { NOC_SIZE, coordToGlobalId } from '../core/types';

export interface TopoNode {
  coord: Coord3D;
  gid: number;
  position: [number, number, number];
}

export interface TopoLink {
  from: Coord3D;
  to: Coord3D;
  isWrap: boolean;
  dimension: 'x' | 'y' | 'z';
}

const SPACING = 2.5;

export function generateNodes(): TopoNode[] {
  const nodes: TopoNode[] = [];
  for (let x = 0; x < NOC_SIZE; x++) {
    for (let y = 0; y < NOC_SIZE; y++) {
      for (let z = 0; z < NOC_SIZE; z++) {
        const coord = { x, y, z };
        nodes.push({
          coord,
          gid: coordToGlobalId(coord),
          position: [x * SPACING, y * SPACING, z * SPACING],
        });
      }
    }
  }
  return nodes;
}

export function generateLinks(): TopoLink[] {
  const links: TopoLink[] = [];

  for (let x = 0; x < NOC_SIZE; x++) {
    for (let y = 0; y < NOC_SIZE; y++) {
      for (let z = 0; z < NOC_SIZE; z++) {
        // X dimension: connect to x+1
        if (x < NOC_SIZE - 1) {
          links.push({
            from: { x, y, z },
            to: { x: x + 1, y, z },
            isWrap: false,
            dimension: 'x',
          });
        } else {
          // Wrap link: x=3 -> x=0
          links.push({
            from: { x, y, z },
            to: { x: 0, y, z },
            isWrap: true,
            dimension: 'x',
          });
        }

        // Y dimension: connect to y+1
        if (y < NOC_SIZE - 1) {
          links.push({
            from: { x, y, z },
            to: { x, y: y + 1, z },
            isWrap: false,
            dimension: 'y',
          });
        } else {
          links.push({
            from: { x, y, z },
            to: { x, y: 0, z },
            isWrap: true,
            dimension: 'y',
          });
        }

        // Z dimension: connect to z+1
        if (z < NOC_SIZE - 1) {
          links.push({
            from: { x, y, z },
            to: { x, y, z: z + 1 },
            isWrap: false,
            dimension: 'z',
          });
        } else {
          links.push({
            from: { x, y, z },
            to: { x, y, z: 0 },
            isWrap: true,
            dimension: 'z',
          });
        }
      }
    }
  }

  return links;
}

export function coordToPosition(c: Coord3D): [number, number, number] {
  return [c.x * SPACING, c.y * SPACING, c.z * SPACING];
}

export function getCenter(): [number, number, number] {
  const half = (NOC_SIZE - 1) * SPACING / 2;
  return [half, half, half];
}

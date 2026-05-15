import type { Coord3D } from './types';

/** Display a coordinate in the user's (Z, Y, X) convention. */
export function displayCoord(c: Coord3D): string {
  return `(${c.z},${c.y},${c.x})`;
}

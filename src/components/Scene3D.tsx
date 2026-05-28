import { useRef, useMemo, useState, useCallback } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { useStore } from '../store';
import type { Coord3D } from '../core/types';
import { coordToGlobalId } from '../core/types';
import { linkKeyToCoords } from '../core/diagnosis';
import {
  generateNodes, generateLinks, coordToPosition, getCenter,
  type TopoNode, type TopoLink,
} from './topology';

function coordsEqual(a: Coord3D, b: Coord3D): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function getNodeColor(
  coord: Coord3D,
  mode: string,
  p2pSrc: Coord3D | null,
  p2pDst: Coord3D | null,
  mcastSrc: Coord3D | null,
  mcastMask: bigint,
  isOnPath: boolean,
  isOnTree: boolean,
  diagSymptomGids: Set<number>,
): string {
  if (mode === 'diagnosis') {
    const gid = coordToGlobalId(coord);
    if (diagSymptomGids.has(gid)) return '#ec4899'; // pink for symptom nodes
    return '#6b7280';
  }
  if (mode === 'p2p') {
    if (p2pSrc && coordsEqual(coord, p2pSrc)) return '#22c55e'; // green
    if (p2pDst && coordsEqual(coord, p2pDst)) return '#ef4444'; // red
    if (isOnPath) return '#3b82f6'; // blue
  } else {
    if (mcastSrc && coordsEqual(coord, mcastSrc)) return '#22c55e'; // green
    const gid = coordToGlobalId(coord);
    if ((mcastMask >> BigInt(gid)) & 1n) return '#f97316'; // orange (destination)
    if (isOnTree) return '#f59e0b'; // amber (transit)
  }
  return '#6b7280'; // gray default
}

function NodeSphere({ node, onClick }: { node: TopoNode; onClick: (coord: Coord3D) => void }) {
  const meshRef = useRef<THREE.Mesh>(null);
  const [hovered, setHovered] = useState(false);

  const store = useStore();
  const { mode, p2pSrc, p2pDst, p2pRoute, mcastSrc, mcastMask, mcastTree, hoveredNode, playbackStep, diagSymptoms } = store;

  const diagSymptomGids = useMemo(() => new Set(diagSymptoms.map(s => s.destGid)), [diagSymptoms]);

  const isOnPath = useMemo(() => {
    if (mode !== 'p2p' || !p2pRoute) return false;
    if (playbackStep >= 0) {
      return p2pRoute.slice(0, playbackStep + 1).some(s => coordsEqual(s.node, node.coord));
    }
    return p2pRoute.some(s => coordsEqual(s.node, node.coord));
  }, [mode, p2pRoute, node.coord, playbackStep]);

  const isOnTree = useMemo(() => {
    if (mode !== 'multicast' || !mcastTree) return false;
    function check(n: typeof mcastTree): boolean {
      if (!n) return false;
      if (coordsEqual(n.node, node.coord)) return true;
      return n.children.some(c => check(c.target));
    }
    return check(mcastTree);
  }, [mode, mcastTree, node.coord]);

  const color = getNodeColor(node.coord, mode, p2pSrc, p2pDst, mcastSrc, mcastMask, isOnPath, isOnTree, diagSymptomGids);

  const isHovered = hoveredNode && coordsEqual(hoveredNode, node.coord);
  const scale = hovered || isHovered ? 1.3 : 1;

  const handlePointerEnter = useCallback(() => {
    setHovered(true);
    store.setHoveredNode(node.coord);
    document.body.style.cursor = 'pointer';
  }, [node.coord, store]);

  const handlePointerLeave = useCallback(() => {
    setHovered(false);
    store.setHoveredNode(null);
    document.body.style.cursor = 'default';
  }, [store]);

  return (
    <mesh
      ref={meshRef}
      position={node.position}
      scale={scale}
      onClick={(e) => { e.stopPropagation(); onClick(node.coord); }}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
    >
      <sphereGeometry args={[0.25, 16, 16]} />
      <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.3} />
      {hovered && (
        <Html distanceFactor={10} style={{ pointerEvents: 'none' }}>
          <div className="bg-gray-900 text-white px-2 py-1 rounded text-xs whitespace-nowrap border border-gray-600">
            ({node.coord.z},{node.coord.y},{node.coord.x}) ID:{node.gid}
          </div>
        </Html>
      )}
    </mesh>
  );
}

function bezierArc(from: [number, number, number], mid: [number, number, number], to: [number, number, number], segs = 16): [number, number, number][] {
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const u = 1 - t;
    pts.push([
      u * u * from[0] + 2 * u * t * mid[0] + t * t * to[0],
      u * u * from[1] + 2 * u * t * mid[1] + t * t * to[1],
      u * u * from[2] + 2 * u * t * mid[2] + t * t * to[2],
    ]);
  }
  return pts;
}

function LinkLine({ link }: { link: TopoLink }) {
  const showWrapLinks = useStore(s => s.showWrapLinks);

  if (link.isWrap && !showWrapLinks) return null;

  const fromPos = coordToPosition(link.from);
  const toPos = coordToPosition(link.to);

  if (link.isWrap) {
    const mid = wrapMidpoint(fromPos, toPos, link.dimension);
    const arcPts = bezierArc(fromPos, mid, toPos);

    return (
      <Line
        points={arcPts}
        color="#b8860b"
        lineWidth={1}
        transparent
        opacity={0.4}
      />
    );
  }

  return (
    <Line
      points={[fromPos, toPos]}
      color="#4b5563"
      lineWidth={1.5}
    />
  );
}

function isWrapHop(from: Coord3D, to: Coord3D): 'x' | 'y' | 'z' | null {
  if (Math.abs(from.x - to.x) > 1) return 'x';
  if (Math.abs(from.y - to.y) > 1) return 'y';
  if (Math.abs(from.z - to.z) > 1) return 'z';
  return null;
}

function wrapMidpoint(from: [number, number, number], to: [number, number, number], dim: 'x' | 'y' | 'z'): [number, number, number] {
  const mid: [number, number, number] = [
    (from[0] + to[0]) / 2,
    (from[1] + to[1]) / 2,
    (from[2] + to[2]) / 2,
  ];
  const offset = 3.0;
  // Displace PERPENDICULAR to the wrap axis so the arc curves visibly outside the grid
  // X wraps → curve outward in Y; Y wraps → curve outward in Z; Z wraps → curve outward in X
  if (dim === 'x') mid[1] = Math.max(from[1], to[1]) + offset;
  else if (dim === 'y') mid[2] = Math.max(from[2], to[2]) + offset;
  else mid[0] = Math.max(from[0], to[0]) + offset;
  return mid;
}

function P2PPathLines() {
  const { p2pRoute, playbackStep } = useStore();
  if (!p2pRoute || p2pRoute.length < 2) return null;

  const visibleSteps = playbackStep >= 0
    ? p2pRoute.slice(0, playbackStep + 1)
    : p2pRoute;

  // Build line segments, curving through a midpoint for wrap hops
  const segments: { points: [number, number, number][]; isWrap: boolean }[] = [];
  for (let i = 0; i < visibleSteps.length - 1; i++) {
    const from = coordToPosition(visibleSteps[i].node);
    const to = coordToPosition(visibleSteps[i + 1].node);
    const wrapDim = isWrapHop(visibleSteps[i].node, visibleSteps[i + 1].node);
    if (wrapDim) {
      const mid = wrapMidpoint(from, to, wrapDim);
      const arcPts = bezierArc(from, mid, to);
      segments.push({ points: arcPts, isWrap: true });
    } else {
      segments.push({ points: [from, to], isWrap: false });
    }
  }

  return (
    <>
      {segments.map((seg, i) => (
        <Line key={`seg-${i}`} points={seg.points} color={seg.isWrap ? '#f59e0b' : '#3b82f6'} lineWidth={seg.isWrap ? 5 : 3} dashed={seg.isWrap} dashSize={0.25} gapSize={0.1} />
      ))}
      {visibleSteps.map((step, i) => {
        if (step.direction === 'Local') return null;
        const pos = coordToPosition(step.node);
        return (
          <Html key={i} position={pos} distanceFactor={12} style={{ pointerEvents: 'none' }}>
            <div className="text-blue-400 text-xs font-bold bg-gray-900/80 px-1 rounded">
              {step.direction}
              {step.datelineCrossed && <span className="text-yellow-400 ml-1">DL</span>}
            </div>
          </Html>
        );
      })}
      {/* Show VC transitions */}
      {visibleSteps.map((step, i) => {
        if (step.vcBefore !== step.vcAfter) {
          const pos = coordToPosition(step.node);
          return (
            <Html key={`vc-${i}`} position={[pos[0], pos[1] - 0.5, pos[2]]} distanceFactor={12} style={{ pointerEvents: 'none' }}>
              <div className="text-yellow-300 text-xs bg-gray-900/80 px-1 rounded">
                VC{step.vcBefore}→VC{step.vcAfter}
              </div>
            </Html>
          );
        }
        return null;
      })}
    </>
  );
}

function MulticastTreeLines() {
  const mcastTree = useStore(s => s.mcastTree);
  if (!mcastTree) return null;

  const lines: { from: [number, number, number]; to: [number, number, number]; direction: string }[] = [];
  const fanoutLabels: { pos: [number, number, number]; count: number; coord: string }[] = [];

  function traverse(node: typeof mcastTree) {
    if (!node) return;
    if (node.children.length > 0) {
      fanoutLabels.push({
        pos: coordToPosition(node.node),
        count: node.children.length,
        coord: `(${node.node.z},${node.node.y},${node.node.x})`,
      });
    }
    for (const child of node.children) {
      lines.push({
        from: coordToPosition(node.node),
        to: coordToPosition(child.target.node),
        direction: child.direction,
      });
      traverse(child.target);
    }
  }
  traverse(mcastTree);

  return (
    <>
      {lines.map((line, i) => (
        <group key={i}>
          <Line points={[line.from, line.to]} color="#f97316" lineWidth={2.5} />
          <Html
            position={[
              (line.from[0] + line.to[0]) / 2,
              (line.from[1] + line.to[1]) / 2,
              (line.from[2] + line.to[2]) / 2,
            ]}
            distanceFactor={12}
            style={{ pointerEvents: 'none' }}
          >
            <div className="text-orange-400 text-xs font-bold bg-gray-900/80 px-1 rounded">
              {line.direction}
            </div>
          </Html>
        </group>
      ))}
      {fanoutLabels.map((label, i) => (
        <Html
          key={`fan-${i}`}
          position={[label.pos[0], label.pos[1] + 0.5, label.pos[2]]}
          distanceFactor={12}
          style={{ pointerEvents: 'none' }}
        >
          <div className="text-amber-300 text-xs bg-gray-900/80 px-1 rounded border border-amber-500/50">
            x{label.count}
          </div>
        </Html>
      ))}
    </>
  );
}

function AnimatedPlayback() {
  const { p2pRoute, isPlaying, animationSpeed, playbackStep } = useStore();
  const setPlaybackStep = useStore(s => s.setPlaybackStep);
  const setIsPlaying = useStore(s => s.setIsPlaying);
  const timeRef = useRef(0);

  useFrame((_, delta) => {
    if (!isPlaying || !p2pRoute) return;
    timeRef.current += delta * animationSpeed;
    if (timeRef.current > 0.5) {
      timeRef.current = 0;
      const nextStep = playbackStep + 1;
      if (nextStep >= p2pRoute.length) {
        setIsPlaying(false);
      } else {
        setPlaybackStep(nextStep);
      }
    }
  });

  return null;
}

function DiagnosisFaultLinks() {
  const diagResult = useStore(s => s.diagResult);
  const links = diagResult?.solution?.links.length ? diagResult.solution.links : diagResult?.candidates || [];
  if (links.length === 0) return null;

  return (
    <>
      {links.slice(0, 12).map((c, i) => {
        const { from, to } = linkKeyToCoords(c.key);
        const fromPos = coordToPosition(from);
        const toPos = coordToPosition(to);
        const isExactSet = Boolean(diagResult?.solution?.links.length);
        const isTop = i === 0 && !isExactSet;
        return (
          <group key={c.key}>
            <Line
              points={[fromPos, toPos]}
              color={isTop || isExactSet ? '#ef4444' : '#f97316'}
              lineWidth={isTop || isExactSet ? 5 : 3}
            />
            <Html
              position={[
                (fromPos[0] + toPos[0]) / 2,
                (fromPos[1] + toPos[1]) / 2 + 0.4,
                (fromPos[2] + toPos[2]) / 2,
              ]}
              distanceFactor={10}
              style={{ pointerEvents: 'none' }}
            >
              <div className={`text-xs font-bold px-1 rounded ${isTop || isExactSet ? 'bg-red-900 text-red-300 border border-red-500' : 'bg-orange-900 text-orange-300'}`}>
                F{i + 1} {c.dimension.toUpperCase()} ({c.score})
              </div>
            </Html>
          </group>
        );
      })}
    </>
  );
}

function CoordAxes() {
  const gridEnd = 7.5; // 3 * SPACING(2.5)
  const axisStart = -1.2;
  const axisEnd = gridEnd + 1.2;
  const origin: [number, number, number] = [axisStart, axisStart, axisStart];

  return (
    <>
      {/* Axis lines */}
      <Line points={[origin, [axisEnd, axisStart, axisStart]]} color="#ef4444" lineWidth={4} />
      <Line points={[origin, [axisStart, axisEnd, axisStart]]} color="#22c55e" lineWidth={4} />
      <Line points={[origin, [axisStart, axisStart, axisEnd]]} color="#3b82f6" lineWidth={4} />

      {/* Arrowhead cones */}
      <mesh position={[axisEnd, axisStart, axisStart]} rotation={[0, 0, -Math.PI / 2]}>
        <coneGeometry args={[0.15, 0.5, 8]} />
        <meshBasicMaterial color="#ef4444" />
      </mesh>
      <mesh position={[axisStart, axisEnd, axisStart]}>
        <coneGeometry args={[0.15, 0.5, 8]} />
        <meshBasicMaterial color="#22c55e" />
      </mesh>
      <mesh position={[axisStart, axisStart, axisEnd]} rotation={[Math.PI / 2, 0, 0]}>
        <coneGeometry args={[0.15, 0.5, 8]} />
        <meshBasicMaterial color="#3b82f6" />
      </mesh>

      {/* Axis labels */}
      <Html position={[axisEnd + 0.5, axisStart, axisStart]} distanceFactor={12} style={{ pointerEvents: 'none' }}>
        <span className="text-red-400 text-sm font-bold drop-shadow-lg">X (E/W)</span>
      </Html>
      <Html position={[axisStart, axisEnd + 0.5, axisStart]} distanceFactor={12} style={{ pointerEvents: 'none' }}>
        <span className="text-green-400 text-sm font-bold drop-shadow-lg">Y (N/S)</span>
      </Html>
      <Html position={[axisStart, axisStart, axisEnd + 0.5]} distanceFactor={12} style={{ pointerEvents: 'none' }}>
        <span className="text-blue-400 text-sm font-bold drop-shadow-lg">Z (U/D)</span>
      </Html>

    </>
  );
}

export default function Scene3D() {
  const nodes = useMemo(() => generateNodes(), []);
  const links = useMemo(() => generateLinks(), []);
  const center = useMemo(() => getCenter(), []);
  const mode = useStore(s => s.mode);

  const handleNodeClick = useCallback((coord: Coord3D) => {
    const store = useStore.getState();
    if (store.mode === 'p2p') {
      store.selectP2PNode(coord);
    } else if (store.mode === 'multicast') {
      if (!store.mcastSrc) {
        store.selectMcastSrc(coord);
      } else {
        store.toggleMcastDest(coord);
      }
    } else if (store.mode === 'diagnosis') {
      const gid = coordToGlobalId(coord);
      const existing = store.diagSymptoms.find(s => s.destGid === gid);
      if (existing) {
        store.removeDiagSymptom(gid);
      } else {
        store.addDiagSymptom(gid);
      }
    }
  }, []);

  return (
    <Canvas camera={{ position: [12, -8, 12], fov: 50, up: [0, 0, 1] }}>
      <ambientLight intensity={0.5} />
      <pointLight position={[15, 15, 15]} intensity={1} />
      <pointLight position={[-5, -5, -5]} intensity={0.3} />

      <group position={[-center[0], -center[1], -center[2]]}>
        {nodes.map(node => (
          <NodeSphere key={node.gid} node={node} onClick={handleNodeClick} />
        ))}
        {links.map((link, i) => (
          <LinkLine key={i} link={link} />
        ))}
        {mode === 'p2p' && <P2PPathLines />}
        {mode === 'multicast' && <MulticastTreeLines />}
        {mode === 'diagnosis' && <DiagnosisFaultLinks />}
        <CoordAxes />
      </group>

      <AnimatedPlayback />
      <OrbitControls makeDefault enableDamping dampingFactor={0.1} />
    </Canvas>
  );
}

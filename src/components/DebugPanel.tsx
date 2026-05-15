import { useStore } from '../store';
import type { Coord3D, MulticastTreeNode } from '../core/types';
import { computeRouterLocal } from '../core/router-local';

function coordStr(c: Coord3D): string {
  return `(${c.x},${c.y},${c.z})`;
}

function destBits(dest: number): string {
  return '0b' + dest.toString(2).padStart(7, '0');
}

function P2PDebug() {
  const { p2pRoute, p2pSrc, p2pDst, playbackStep } = useStore();
  if (!p2pRoute || !p2pSrc || !p2pDst) return <div className="text-xs text-gray-500 italic">No route selected</div>;

  return (
    <div className="space-y-1">
      <table className="w-full text-[10px]">
        <thead>
          <tr className="text-gray-500 border-b border-gray-700">
            <th className="text-left py-0.5">#</th>
            <th className="text-left">Node</th>
            <th className="text-left">In</th>
            <th className="text-left">Out</th>
            <th className="text-left">dest</th>
            <th className="text-left">VC</th>
            <th className="text-left">DL</th>
          </tr>
        </thead>
        <tbody>
          {p2pRoute.map((step, i) => {
            const isActive = playbackStep < 0 || i <= playbackStep;
            const result = computeRouterLocal(step.node, 'p2p', p2pDst, 0n, step.inPort, step.vcBefore);
            return (
              <tr
                key={i}
                className={`border-b border-gray-800 ${isActive ? '' : 'opacity-30'} ${
                  i === playbackStep ? 'bg-blue-900/30' : ''
                }`}
              >
                <td className="py-0.5 text-gray-500">{i}</td>
                <td className="font-mono">{coordStr(step.node)}</td>
                <td className="text-gray-400">{step.inPort}</td>
                <td className="text-blue-400">{step.direction}</td>
                <td className="font-mono text-purple-400">{destBits(result.dest)}</td>
                <td>
                  {step.vcBefore !== step.vcAfter ? (
                    <span className="text-yellow-400">{step.vcBefore}→{step.vcAfter}</span>
                  ) : (
                    <span className="text-gray-400">{step.vcBefore}</span>
                  )}
                </td>
                <td>
                  {step.datelineCrossed && <span className="text-yellow-400">Y</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MulticastDebug() {
  const mcastTree = useStore(s => s.mcastTree);
  const mcastMask = useStore(s => s.mcastMask);
  if (!mcastTree) return <div className="text-xs text-gray-500 italic">No tree computed</div>;

  const rows: { depth: number; node: Coord3D; inPort: string; fanout: number; deliver: boolean; vc: number; dest: number }[] = [];

  function traverse(n: MulticastTreeNode, depth: number) {
    const result = computeRouterLocal(n.node, 'multicast', { x: 0, y: 0, z: 0 }, mcastMask, n.inPort as any, n.vcBefore);
    rows.push({
      depth,
      node: n.node,
      inPort: n.inPort,
      fanout: n.children.length,
      deliver: n.deliverLocal,
      vc: n.vcAfter,
      dest: result.dest,
    });
    for (const child of n.children) {
      traverse(child.target, depth + 1);
    }
  }
  traverse(mcastTree, 0);

  return (
    <div className="space-y-1">
      <table className="w-full text-[10px]">
        <thead>
          <tr className="text-gray-500 border-b border-gray-700">
            <th className="text-left py-0.5">Node</th>
            <th className="text-left">In</th>
            <th className="text-left">dest</th>
            <th className="text-left">Fan</th>
            <th className="text-left">Dlv</th>
            <th className="text-left">VC</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-gray-800">
              <td className="py-0.5 font-mono">
                <span style={{ paddingLeft: row.depth * 8 }}>{coordStr(row.node)}</span>
              </td>
              <td className="text-gray-400">{row.inPort}</td>
              <td className="font-mono text-purple-400">{destBits(row.dest)}</td>
              <td className="text-orange-400">{row.fanout}</td>
              <td>{row.deliver && <span className="text-green-400">Y</span>}</td>
              <td className="text-gray-400">{row.vc}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function DebugPanel() {
  const mode = useStore(s => s.mode);

  return (
    <div className="w-full md:w-64 bg-gray-900 border-t md:border-t-0 md:border-l border-gray-700 p-3 flex flex-col gap-3 overflow-y-auto">
      <h3 className="text-sm font-bold text-white">Router Debug</h3>
      <div className="text-[10px] text-gray-500">
        Per-hop routing decisions
      </div>
      {mode === 'p2p' ? <P2PDebug /> : <MulticastDebug />}
    </div>
  );
}

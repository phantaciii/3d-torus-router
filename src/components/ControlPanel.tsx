import { useStore, PRESETS } from '../store';
import type { Coord3D } from '../core/types';
import { coordToGlobalId } from '../core/types';
import { displayCoord } from '../core/display';

function coordStr(c: Coord3D | null): string {
  return c ? displayCoord(c) : '-';
}

function ModeSelector() {
  const { mode, setMode } = useStore();
  return (
    <div className="flex gap-1">
      <button
        onClick={() => setMode('p2p')}
        className={`flex-1 px-3 py-1.5 rounded text-sm font-medium transition ${
          mode === 'p2p' ? 'bg-blue-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
        }`}
      >
        P2P
      </button>
      <button
        onClick={() => setMode('multicast')}
        className={`flex-1 px-3 py-1.5 rounded text-sm font-medium transition ${
          mode === 'multicast' ? 'bg-orange-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
        }`}
      >
        Multicast
      </button>
    </div>
  );
}

function P2PInfo() {
  const { p2pSrc, p2pDst, p2pRoute, clearP2P, playbackStep, setPlaybackStep, isPlaying, setIsPlaying } = useStore();

  return (
    <div className="space-y-2">
      <div className="flex justify-between items-center">
        <h3 className="text-sm font-semibold text-gray-300">P2P Route</h3>
        <button onClick={clearP2P} className="text-xs text-gray-500 hover:text-gray-300">Clear</button>
      </div>
      <div className="text-xs space-y-1">
        <div className="flex justify-between">
          <span className="text-gray-500">Source:</span>
          <span className="text-green-400 font-mono">{coordStr(p2pSrc)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Dest:</span>
          <span className="text-red-400 font-mono">{coordStr(p2pDst)}</span>
        </div>
        {p2pRoute && (
          <>
            <div className="flex justify-between">
              <span className="text-gray-500">Hops:</span>
              <span className="font-mono">{p2pRoute.length - 1}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Path:</span>
              <span className="font-mono text-blue-400">
                {p2pRoute.map(s => s.direction).join(' → ')}
              </span>
            </div>
            {/* Playback controls */}
            <div className="flex gap-1 mt-2">
              <button
                onClick={() => {
                  setPlaybackStep(0);
                  setIsPlaying(true);
                }}
                className="flex-1 px-2 py-1 bg-blue-700 hover:bg-blue-600 rounded text-xs"
                disabled={isPlaying}
              >
                Play
              </button>
              <button
                onClick={() => setPlaybackStep(Math.max(0, playbackStep - 1))}
                className="px-2 py-1 bg-gray-700 hover:bg-gray-600 rounded text-xs"
              >
                ←
              </button>
              <button
                onClick={() => setPlaybackStep(Math.min(p2pRoute.length - 1, playbackStep + 1))}
                className="px-2 py-1 bg-gray-700 hover:bg-gray-600 rounded text-xs"
              >
                →
              </button>
              <button
                onClick={() => setPlaybackStep(-1)}
                className="px-2 py-1 bg-gray-700 hover:bg-gray-600 rounded text-xs"
              >
                All
              </button>
            </div>
            {playbackStep >= 0 && (
              <div className="text-gray-400 text-xs">
                Step {playbackStep + 1}/{p2pRoute.length}
              </div>
            )}
          </>
        )}
        {!p2pSrc && <div className="text-gray-500 italic">Click a node to select source</div>}
        {p2pSrc && !p2pDst && <div className="text-gray-500 italic">Click another node for destination</div>}
      </div>
    </div>
  );
}

function MulticastInfo() {
  const { mcastSrc, mcastMask, mcastTree, clearMcast } = useStore();

  const destCount = useMemo_countBits(mcastMask);
  const hexMask = mcastMask.toString(16).toUpperCase().padStart(16, '0');

  return (
    <div className="space-y-2">
      <div className="flex justify-between items-center">
        <h3 className="text-sm font-semibold text-gray-300">Multicast Tree</h3>
        <button onClick={clearMcast} className="text-xs text-gray-500 hover:text-gray-300">Clear</button>
      </div>
      <div className="text-xs space-y-1">
        <div className="flex justify-between">
          <span className="text-gray-500">Source:</span>
          <span className="text-green-400 font-mono">{coordStr(mcastSrc)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Destinations:</span>
          <span className="font-mono">{destCount}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-gray-500">Mask:</span>
          <span className="font-mono text-orange-400 text-[10px]">0x{hexMask}</span>
        </div>
        {mcastTree && (
          <div className="flex justify-between">
            <span className="text-gray-500">Tree nodes:</span>
            <span className="font-mono">{countTreeNodes(mcastTree)}</span>
          </div>
        )}
        {!mcastSrc && <div className="text-gray-500 italic">Click a node to select source</div>}
        {mcastSrc && destCount === 0 && <div className="text-gray-500 italic">Click nodes to add destinations</div>}
      </div>
    </div>
  );
}

function memoized_countBits(mask: bigint): number {
  let count = 0;
  let m = mask;
  while (m > 0n) {
    count += Number(m & 1n);
    m >>= 1n;
  }
  return count;
}
const useMemo_countBits = memoized_countBits;

function countTreeNodes(node: { children: { target: typeof node }[] }): number {
  let count = 1;
  for (const child of node.children) {
    count += countTreeNodes(child.target);
  }
  return count;
}

function MaskGrid() {
  const { mcastSrc, mcastMask, setMcastMask } = useStore();

  if (!mcastSrc) return null;

  const handleHexInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const val = BigInt('0x' + e.target.value.replace(/[^0-9a-fA-F]/g, ''));
      setMcastMask(val & ((1n << 64n) - 1n));
    } catch { /* ignore invalid */ }
  };

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-gray-300">Mask Editor</h3>
      <div className="space-y-1">
        {[0, 1, 2, 3].map(z => (
          <div key={z}>
            <div className="text-[10px] text-gray-500 mb-0.5">Z={z}</div>
            <div className="grid grid-cols-4 gap-0.5">
              {[0, 1, 2, 3].map(y =>
                [0, 1, 2, 3].map(x => {
                  const gid = coordToGlobalId({ x, y, z });
                  const isSet = (mcastMask >> BigInt(gid)) & 1n;
                  const isSrc = mcastSrc && mcastSrc.x === x && mcastSrc.y === y && mcastSrc.z === z;
                  return (
                    <button
                      key={`${x}-${y}`}
                      onClick={() => {
                        const bit = 1n << BigInt(gid);
                        setMcastMask(mcastMask ^ bit);
                      }}
                      className={`w-6 h-6 text-[9px] font-mono rounded transition ${
                        isSrc ? 'bg-green-700 text-green-200' :
                        isSet ? 'bg-orange-700 text-orange-200' :
                        'bg-gray-700 text-gray-400 hover:bg-gray-600'
                      }`}
                      title={`(${z},${y},${x}) ID:${gid}`}
                    >
                      {gid}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ))}
      </div>
      <input
        type="text"
        value={mcastMask.toString(16).toUpperCase().padStart(16, '0')}
        onChange={handleHexInput}
        className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs font-mono text-orange-400"
        placeholder="Hex mask"
      />
    </div>
  );
}

function Presets() {
  const { activePreset, loadPreset } = useStore();

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-gray-300">Presets</h3>
      <div className="space-y-1">
        {Object.entries(PRESETS).map(([key, preset]) => (
          <button
            key={key}
            onClick={() => loadPreset(key)}
            className={`w-full text-left px-2 py-1.5 rounded text-xs transition ${
              activePreset === key ? 'bg-purple-700 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
            }`}
          >
            <div className="font-medium">{preset.label}</div>
            <div className="text-gray-400 text-[10px]">{preset.description}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function Controls() {
  const { showWrapLinks, toggleWrapLinks, animationSpeed, setAnimationSpeed } = useStore();

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-gray-300">Display</h3>
      <label className="flex items-center gap-2 text-xs cursor-pointer">
        <input
          type="checkbox"
          checked={showWrapLinks}
          onChange={toggleWrapLinks}
          className="rounded"
        />
        <span>Show wrap links</span>
      </label>
      <div className="text-xs">
        <span className="text-gray-500">Speed: </span>
        <input
          type="range"
          min={0.25}
          max={4}
          step={0.25}
          value={animationSpeed}
          onChange={(e) => setAnimationSpeed(parseFloat(e.target.value))}
          className="w-full"
        />
        <span className="text-gray-400">{animationSpeed}x</span>
      </div>
    </div>
  );
}

export default function ControlPanel() {
  const mode = useStore(s => s.mode);

  return (
    <div className="w-full lg:w-72 bg-gray-900 border-t lg:border-t-0 lg:border-l border-gray-700 p-4 flex flex-col gap-4 overflow-y-auto">
      <h2 className="text-lg font-bold text-white">3D Torus Router</h2>
      <ModeSelector />
      {mode === 'p2p' ? <P2PInfo /> : <MulticastInfo />}
      {mode === 'multicast' && <MaskGrid />}
      <Presets />
      <Controls />
    </div>
  );
}

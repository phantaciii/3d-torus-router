import Scene3D from './components/Scene3D';
import ControlPanel from './components/ControlPanel';
import DebugPanel from './components/DebugPanel';

function App() {
  return (
    <div className="flex h-screen w-screen bg-gray-950">
      {/* 3D viewport */}
      <div className="flex-1 relative">
        <Scene3D />
      </div>

      {/* Right panels */}
      <div className="flex">
        <DebugPanel />
        <ControlPanel />
      </div>
    </div>
  );
}

export default App;

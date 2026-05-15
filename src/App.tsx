import Scene3D from './components/Scene3D';
import ControlPanel from './components/ControlPanel';
import DebugPanel from './components/DebugPanel';

function App() {
  return (
    <div className="flex flex-col lg:flex-row h-screen w-screen bg-gray-950">
      {/* 3D viewport */}
      <div className="flex-1 relative min-h-[50vh] lg:min-h-0">
        <Scene3D />
      </div>

      {/* Right panels - stack on mobile/tablet, side by side on desktop */}
      <div className="flex flex-col lg:flex-row lg:flex-none overflow-y-auto lg:overflow-visible max-h-[50vh] lg:max-h-none">
        <DebugPanel />
        <ControlPanel />
      </div>
    </div>
  );
}

export default App;

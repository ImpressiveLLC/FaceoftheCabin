// Browser fixture only. Mount the real edit/add entry points without app startup or a session.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppContext, DeviceDiscoveryOverlay, DmAddView, DmEditForm } from '../src/App.jsx';
import { ThemeProvider } from '../src/ThemeProvider.jsx';

const auth = { signedIn: true, authedFetch: window.fetch.bind(window) };
const device = { deviceId: 'existing', location: 'cabin', name: 'Private name', attributes: { model: 'Private model' } };

function Existing() {
  const [mode, setMode] = useState(null);
  return mode
    ? <DeviceDiscoveryOverlay auth={auth} device={device} mode={mode} onClose={() => setMode(null)} />
    : <DmEditForm auth={auth} device={device} onOpenDiscovery={(_, next) => setMode(next)} />;
}

createRoot(document.getElementById('fixture')).render(
  <ThemeProvider>
    <AppContext.Provider value={{ devices: [device], locationCfg: { id: 'cabin' } }}>
      <div className="panel-content" data-panel="devices">
        {location.hash === '#edit' ? <Existing /> : <DmAddView auth={auth} />}
      </div>
    </AppContext.Provider>
  </ThemeProvider>
);

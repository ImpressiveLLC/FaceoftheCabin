// Playwright-only entry. No app bootstrap, storage session, or live authentication.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppContext, MnSeeView } from '../src/App.jsx';
import { ThemeProvider } from '../src/ThemeProvider.jsx';

const devices = ['fixture-left', 'z2m-temp_kitchen', 'fixture-right'].map((deviceId, index) => ({
  deviceId, name: ['Left', 'Kitchen', 'Right'][index], location: 'cabin',
  type: 'TEMPERATURE_SENSOR', state: 'ONLINE',
  attributes: { enabled: true, temperature: 20, humidity: window.fixtureHumidity },
}));

createRoot(document.getElementById('fixture')).render(
  <ThemeProvider>
    <AppContext.Provider value={{ devices, displayConfigs: {} }}>
      <div className="panel-content" data-panel="monitoring">
        <MnSeeView devices={devices} activeLocation="cabin" active={false}
          sharedPreferencesEnabled={false} auth={{ signedIn: true, authedFetch: window.fetch.bind(window) }} />
      </div>
    </AppContext.Provider>
  </ThemeProvider>
);

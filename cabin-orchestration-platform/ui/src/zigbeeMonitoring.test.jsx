import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { AppContext, MnSeeView } from './App';
import { ThemeProvider } from './ThemeProvider';
import { collapseDuplicateZigbeeServices, duplicateOfZigbeeParent } from './zigbeeServices';

// DeviceRegistry.putLifecycleAttributes writes all three fields independently of the reading.
const status = (deviceLifecycle, enabled) => ({
  deviceLifecycle, enabled, candidate: deviceLifecycle === 'CANDIDATE',
});
const parent = (lifecycle = 'ASSIGNED', enabled = true) => ({
  deviceId: 'z2m-kitchen', name: 'Kitchen', type: 'TEMPERATURE_SENSOR', location: 'cabin', state: 'ONLINE',
  attributes: { ...status(lifecycle, enabled), vendorReportedFields: ['temperature', 'humidity'] },
});
const child = (lifecycle, enabled, humidity = 87, id = 'humidity') => ({
  deviceId: 'ha-cabin-sensor-kitchen-' + id, name: id, type: 'HUMIDITY_SENSOR', location: 'cabin', state: 'ONLINE',
  attributes: { ...status(lifecycle, enabled), parentDeviceId: 'z2m-kitchen',
    entityId: 'sensor.kitchen_' + id, device_class: 'humidity', humidity },
});

function check(rows, visible, expectedHumidity) {
  const before = structuredClone(rows);
  for (const input of [rows, [...rows].reverse()]) {
    const cards = collapseDuplicateZigbeeServices(input);
    expect.soft(cards.map(d => d.deviceId).sort()).toEqual(visible);
    expect.soft(cards.find(d => d.deviceId === 'z2m-kitchen').attributes.humidity).toBe(expectedHumidity);
    expect(rows).toEqual(before);
  }
}

const single = ['z2m-kitchen'];
const separate = ['ha-cabin-sensor-kitchen-humidity', 'z2m-kitchen'];
const sibling = child('ASSIGNED', true, 42, 'second');

describe('Zigbee duplicate visibility and humidity after a restart', () => {
  it.each(['ASSIGNED', 'AVAILABLE', 'CANDIDATE'])('hides a disabled %s duplicate without borrowing its 87%%', lifecycle => {
    const disabled = child(lifecycle, false);
    check([parent(), disabled], single, undefined);
    check([parent(), disabled, sibling], single, 42);
  });

  it.each(['CANDIDATE', 'AVAILABLE'])('keeps an enabled %s child separate from the parent', lifecycle => {
    const service = child(lifecycle, true);
    check([parent(), service], separate, undefined);
    check([parent(), service, sibling], separate, 42);
    expect(duplicateOfZigbeeParent(service, new Map([['z2m-kitchen', parent()]]))).toBeNull();
  });

  it.each(['ASSIGNED', 'AVAILABLE'])('fills an enabled %s parent only when blank', lifecycle => {
    const device = parent(lifecycle);
    check([device, child('ASSIGNED', true, 42)], single, 42);
    device.attributes.humidity = 0;
    check([device, child('ASSIGNED', true, 42)], single, 0);
  });

  it('does not absorb a child into a candidate or disabled parent', () => {
    check([parent('CANDIDATE'), child('ASSIGNED', true)], separate, undefined);
    check([parent('ASSIGNED', false), child('ASSIGNED', true)], separate, undefined);
  });

  // registry.visible() excludes these rows. Exercise the boundary if supplied directly.
  it.each(['DEFERRED', 'IGNORED'])('does not copy readings to or from a %s row', lifecycle => {
    check([parent(), child(lifecycle, true)], separate, undefined);
    check([parent(lifecycle), child('ASSIGNED', true)], separate, undefined);
  });

  it('does not infer eligibility from missing registry fields', () => {
    const service = child('ASSIGNED', true);
    delete service.attributes.deviceLifecycle;
    check([parent(), service], separate, undefined);
    const noFlag = child('ASSIGNED', true);
    delete noFlag.attributes.enabled;
    check([parent(), noFlag], separate, undefined);
    const device = parent();
    delete device.attributes.enabled;
    check([device, child('ASSIGNED', true)], separate, undefined);
  });
});

describe('MnSeeView humidity tiles', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it.each([
    ['disabled duplicate', [parent(), child('ASSIGNED', false)], [['Kitchen', '—']]],
    ['enabled sibling', [parent(), child('ASSIGNED', false), sibling], [['Kitchen', '— · 42%']]],
    ['candidate child', [parent(), child('CANDIDATE', true)], [['Kitchen', '—'], ['humidity', '87%']]],
    ['available child', [parent(), child('AVAILABLE', true)], [['Kitchen', '—'], ['humidity', '87%']]],
    ['assigned child', [parent(), child('ASSIGNED', true)], [['Kitchen', '— · 87%']]],
    // Both rows survive collapse here. The downstream enabled filter drops only the parent.
    ['disabled parent', [parent('ASSIGNED', false), child('ASSIGNED', true)], [['humidity', '87%']]],
  ])('renders %s through the real tile filters', async (_, devices, expected) => {
    const authedFetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal('fetch', authedFetch);
    await act(async () => {
      render(<ThemeProvider><AppContext.Provider value={{ devices, displayConfigs: {} }}>
        <MnSeeView devices={devices} activeLocation="cabin" active={false} auth={{ signedIn: false, authedFetch }} />
      </AppContext.Provider></ThemeProvider>);
    });
    const tiles = Array.from(document.querySelectorAll('.kpi-tile'), tile =>
      ['.kpi-label', '.kpi-value'].map(selector => tile.querySelector(selector).textContent.trim()));
    expect(tiles).toEqual(expected);
  });
});

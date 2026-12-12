import { describe, it, expect } from 'vitest';
import { electricalMonitoringDevices, electricalValue, monitoringDeviceTarget, valueSegments } from './electricalMonitoring';
import { collapseDuplicateZigbeeServices } from './zigbeeServices';
import { kpiTileFor } from './App';

const parent = (id, location = 'cabin', energy = 48.32) => ({deviceId:id, name:id, type:'POWER_METER', location, attributes:{enabled:true, deviceLifecycle:'ASSIGNED', vendorReportedFields:['power','voltage', ...(energy == null ? [] : ['energy'])], power:0, voltage:122.3, ...(energy == null ? {} : {energy})}});
const child = (id, pid, field, value, extra = {}) => ({deviceId:id, name:id, type:'POWER_METER', location:'cabin', attributes:{enabled:true, deviceLifecycle:'ASSIGNED', parentDeviceId:pid, entityId:`sensor.${id}`, sourceReportedFields:[field], [field]:value, ...extra}});
describe('one physical smart-switch card', () => {
  it('keeps heater, breaker and differently named same-model plugs at both locations; removes duplicate source services', () => {
    const heater=parent('heater'), breaker=parent('breaker'), other=parent('arbitrary','home');
    const result=electricalMonitoringDevices([heater,breaker,other,child('heater_power','heater','power',0)]);
    expect(result.map(d=>d.deviceId)).toEqual(['heater','breaker','arbitrary']);
    expect(result[0].attributes.power).toBe(0);
    expect(result[0].attributes.energy).toBe(48.32);
  });
  it('never adds energy for the SONOFF W/V/A-only source or enables candidates', () => {
    const sonoff=parent('sonoff','cabin',null);
    const disabled={...parent('disabled'),attributes:{enabled:false,deviceLifecycle:'ASSIGNED'}};
    const candidate={...parent('candidate'),attributes:{enabled:false,deviceLifecycle:'CANDIDATE'}};
    const result=electricalMonitoringDevices([sonoff,disabled,candidate]);
    expect(result[0].attributes.energy).toBeUndefined();
    expect(result[1]).toBe(disabled);
    expect(result[2]).toBe(candidate);
  });
  it('groups enabled services without enabling their parent and isolates locations', () => {
    const disabled={...parent('p'),attributes:{enabled:false,deviceLifecycle:'ASSIGNED'}};
    const service=child('power','p','power',12);
    const result = electricalMonitoringDevices([disabled,service]);
    expect(result).toHaveLength(1);
    expect(result[0].attributes.enabled).toBe(false);
    expect(result[0].attributes.monitoringGroup).toBe(true);
    expect(result[0].attributes.power).toBe(12);
    expect(electricalMonitoringDevices([parent('p','home'),service])).toHaveLength(2);
  });
  it('uses existing unambiguous switch state, never a relay command or configuration threshold', () => {
    const switchService={...child('relay','p','state','ON'),type:'HOME_ASSISTANT_ENTITY',attributes:{enabled:true,parentDeviceId:'p',entityId:'switch.relay',state:'ON'}};
    const result=electricalMonitoringDevices([parent('p'),switchService]);
    expect(result[0].attributes.mappedSwitchState).toBe('ON');
    expect(switchService.attributes).not.toHaveProperty('mappedSwitchState');
    const conflicting={...switchService,deviceId:'other',attributes:{...switchService.attributes,state:'OFF'}};
    expect(electricalMonitoringDevices([parent('p'),switchService,conflicting])[0].attributes.mappedSwitchState).toBeUndefined();
  });
});

describe('fallback readings from multiple Zigbee names for one switch', () => {
  const meter = {deviceId:'z2m-primary', type:'POWER_METER', location:'cabin', attributes:{
    canonicalPhysicalId:'z2m-primary', ieeeAddress:'0x1234567890abcdef', smartSwitch:true,
    enabled:true, deviceLifecycle:'ASSIGNED'
  }};
  const alias = (deviceId, values) => ({...meter, deviceId, attributes:{
    ...meter.attributes, enabled:false, deviceLifecycle:'AVAILABLE', ...values
  }});
  const first = alias('z2m-first', {power:0, state:'ON'});
  const second = alias('z2m-second', {power:123, state:'OFF'});
  const project = (...rows) => electricalMonitoringDevices([meter, ...rows])[0].attributes;

  it.each([[first, second], [second, first]])('shows uncertainty despite a configuration switch (order %#)', (a, b) => {
    const config = {deviceId:'ha-config', location:'cabin', type:'HOME_ASSISTANT_ENTITY',
      attributes:{enabled:true, parentDeviceId:meter.deviceId, entityId:'switch.metering_only_mode', state:'OFF'}};
    const rows = [meter, a, b, config];
    const before = structuredClone(rows);
    const [card] = collapseDuplicateZigbeeServices(electricalMonitoringDevices(rows));
    expect(kpiTileFor(card, 'F')).toMatchObject({
      deviceId:meter.deviceId, value:'Power unavailable · Energy unavailable · State unknown'
    });
    expect(card.attributes.measurementSources).not.toHaveProperty('power');
    expect(rows).toEqual(before);
  });

  it('retains agreement field by field without inventing a unique source', () => {
    const a = alias('z2m-a', {power:0, state:'ON', voltage:120, current:0.5});
    const b = alias('z2m-b', {power:0, state:'OFF', voltage:121});
    for (const attrs of [project(a, b), project(b, a)]) {
      expect(electricalValue(attrs)).toBe('0 W · Energy unavailable · State unknown');
      expect(attrs.voltage).toBeUndefined();
      expect(attrs.current).toBe(0.5);
      expect(attrs.measurementSources).toEqual({current:a.deviceId});
    }
    const other = alias('z2m-other', {power:123, state:'ON'});
    expect(electricalValue(project(first, other))).toBe('Power unavailable · Energy unavailable · ON');
  });

  it('keeps a unique zero and its source despite a conflict in another location', () => {
    const attrs = project({...second, location:'home'}, first);
    expect(electricalValue(attrs)).toBe('0 W · Energy unavailable · ON');
    expect(attrs.measurementSources.power).toBe(first.deviceId);
  });

  it('keeps parent values, native field ownership and a single measurement service ahead of aliases', () => {
    const own = {...meter, attributes:{...meter.attributes, power:5, state:'ON', sourceReportedFields:['voltage']}};
    const service = child('ha-current', meter.deviceId, 'current', 0.25);
    const extra = alias('z2m-extra', {voltage:120, current:2});
    const [card] = electricalMonitoringDevices([own, first, second, extra, service]);
    expect(electricalValue(card.attributes)).toBe('5 W · Energy unavailable · ON');
    expect(card.attributes.voltage).toBeUndefined();
    expect(card.attributes.current).toBe(0.25);
    expect(card.attributes.measurementSources).toEqual({
      power:meter.deviceId, voltage:meter.deviceId, current:service.deviceId
    });
  });
});

describe('source identity and ambiguity', () => {
  it('groups a renamed SONOFF through the backend canonical identity without enabling its alias', () => {
    const original={deviceId:'z2m-0x1234567890abcdef',location:'cabin',type:'HOME_ASSISTANT_ENTITY',
      attributes:{enabled:false,deviceLifecycle:'ASSIGNED',smartSwitch:true}};
    const alias={...original,deviceId:'z2m-new-name',attributes:{enabled:false,candidate:true,
      smartSwitch:true,canonicalPhysicalId:original.deviceId,power:99}};
    const meter={deviceId:'ha-power',location:'cabin',type:'POWER_METER',
      attributes:{enabled:true,parentDeviceId:original.deviceId,entityId:'sensor.power',
      serviceRole:'measurement',sourceReportedFields:['power'],power:0}};
    const result=electricalMonitoringDevices([original,alias,meter]);
    expect(result[0].attributes.power).toBe(0);
    expect(result[0].attributes.energy).toBeUndefined();
    expect(result[0].attributes.enabled).toBe(false);
    expect(result[1]).toBe(alias);
  });
  it('keeps diagnostics and competing sources visible instead of choosing a value', () => {
    const p={deviceId:'p',location:'home',type:'POWER_METER',attributes:{enabled:true}};
    const child=(id,role='measurement')=>({deviceId:id,location:'home',type:'POWER_METER',
      attributes:{enabled:true,parentDeviceId:'p',entityId:'sensor.'+id,
        sourceReportedFields:['power'],serviceRole:role,power:10}});
    const result=electricalMonitoringDevices([p,child('a'),child('b'),child('diagnostic','diagnostic')]);
    expect(result).toHaveLength(4);
    expect(result[0].attributes.power).toBeUndefined();
  });
});

it('retains an orphan service in parent details without inventing kWh or a duplicate blank card', () => {
 const p={deviceId:'p',location:'cabin',type:'POWER_METER',attributes:{enabled:true,power:0}};
 const orphan={deviceId:'old-energy',location:'cabin',type:'POWER_METER',attributes:{
   enabled:true,parentDeviceId:'p',serviceRole:'unresolved',sourceReportedFields:[]}};
 const result=electricalMonitoringDevices([p,orphan]);
 expect(result).toHaveLength(1);
 expect(result[0].attributes.unresolvedServiceCount).toBe(1);
 expect(result[0].attributes.energy).toBeUndefined();
});

it('preserves temperature cards even if old backend metadata mistakenly marks a switch', () => {
 const temp={deviceId:'temp_kitchen',type:'TEMPERATURE_SENSOR',location:'cabin',
   attributes:{enabled:true,smartSwitch:true,temperature:21,voltage:3100}};
 expect(electricalMonitoringDevices([temp])[0]).toBe(temp);
});
it('resolves physical aliases but refuses cycles and cross-location navigation', () => {
 const p={deviceId:'parent',location:'cabin',attributes:{}};
 const a={deviceId:'alias',location:'cabin',attributes:{canonicalPhysicalId:'parent'}};
 const c={deviceId:'child',location:'cabin',attributes:{parentDeviceId:'alias'}};
 expect(monitoringDeviceTarget('child',[p,a,c])).toBe('parent');
 expect(monitoringDeviceTarget('child',[{...p,location:'home'},a,c])).toBe('alias');
 expect(monitoringDeviceTarget('child',[{...p,attributes:{parentDeviceId:'child'}},a,c])).toBe('child');
});


describe('relay status stays independent of power draw', () => {
  it.each(['ON', 'OFF'])('shows %s even when the attached load draws zero watts', state => {
    const device = parent('switch');
    device.attributes.state = state;
    const [card] = electricalMonitoringDevices([device]);
    expect(electricalValue(card.attributes)).toBe(`0 W \u00b7 48.32 kWh \u00b7 ${state}`);
  });
  it('does not infer off from zero watts or online connectivity', () => {
    const device = {...parent('switch'), state:'ONLINE'};
    const [card] = electricalMonitoringDevices([device]);
    expect(card.attributes.mappedSwitchState).toBeUndefined();
    expect(electricalValue(card.attributes)).toBe('0 W \u00b7 48.32 kWh \u00b7 State unknown');
  });
});

describe('smart-switch card always shows power and relay state together (post-#248 regression)', () => {
  const s61 = (extra = {}) => ({deviceId:'z2m-0xa4c1381f3884ffff', name:'Smart Switch | Dehumidifier', type:'HOME_ASSISTANT_ENTITY', location:'cabin',
    attributes:{enabled:true, deviceLifecycle:'ASSIGNED', smartSwitch:true, canonicalPhysicalId:'z2m-0xa4c1381f3884ffff', ...extra}});
  const renamed = (extra = {}) => ({deviceId:'z2m-Smart_Switch_Zigbee_|_Dehumidifier', name:'Smart Switch Zigbee | Dehumidifier', type:'POWER_METER', location:'cabin',
    attributes:{enabled:false, deviceLifecycle:'CANDIDATE', candidate:true, smartSwitch:true, canonicalPhysicalId:'z2m-0xa4c1381f3884ffff', ...extra}});
  it('takes live watts and ON from a renamed alias when the assigned row is empty', () => {
    const result = electricalMonitoringDevices([s61(), renamed({state:'ON', power:263.26, voltage:122.8})]);
    const card = result.find(d => d.deviceId === 'z2m-0xa4c1381f3884ffff');
    expect(card.attributes.power).toBe(263.26);
    expect(card.attributes.mappedSwitchState).toBe('ON');
    expect(electricalValue(card.attributes)).toBe('263.26 W · Energy unavailable · ON');
  });
  it('shows ON at 0 W as ON and 0 W, and OFF independently of watts', () => {
    const on = electricalMonitoringDevices([{...parent('p'), attributes:{...parent('p').attributes, state:'ON', power:0}}])[0];
    expect(electricalValue(on.attributes)).toContain('0 W');
    expect(electricalValue(on.attributes)).toMatch(/ ON$/);
    const off = electricalMonitoringDevices([{...parent('q'), attributes:{...parent('q').attributes, state:'OFF', power:0}}])[0];
    expect(electricalValue(off.attributes)).toMatch(/ OFF$/);
  });
  it('never infers a state: an unreported relay says State unknown, even at 0 W and ONLINE', () => {
    const p = {...parent('p'), state:'ONLINE'};
    const card = electricalMonitoringDevices([p])[0];
    expect(card.attributes.mappedSwitchState).toBeUndefined();
    expect(electricalValue(card.attributes)).toMatch(/0 W.*State unknown$/);
  });
  it('shows watts and ON from the HA children when the parent reports neither', () => {
    const sw = {deviceId:'sw', type:'HOME_ASSISTANT_ENTITY', location:'cabin', attributes:{enabled:true, parentDeviceId:'z2m-0xa4c1381f3884ffff', entityId:'switch.x', state:'ON'}};
    const pw = child('pw', 'z2m-0xa4c1381f3884ffff', 'power', 263.26, {serviceRole:'measurement'});
    const card = electricalMonitoringDevices([s61(), sw, pw]).find(d => d.deviceId === 'z2m-0xa4c1381f3884ffff');
    expect(electricalValue(card.attributes)).toBe('263.26 W · Energy unavailable · ON');
  });
});

describe('card value wording is never larger than the readings (valueSegments)', () => {
  const notes = value => valueSegments(value).filter(s => s.note).map(s => s.text);
  const readings = value => valueSegments(value).filter(s => !s.note).map(s => s.text);

  it('keeps numbers large and drops the wording around them', () => {
    expect(readings('263.26 W \u00b7 Energy unavailable \u00b7 ON')).toEqual(['263.26 W']);
    expect(notes('263.26 W \u00b7 Energy unavailable \u00b7 ON')).toEqual(['Energy unavailable', 'ON']);
    expect(notes('Power unavailable \u00b7 Energy unavailable \u00b7 State unknown')).toHaveLength(3);
    expect(readings('55.8\u00b0F \u00b7 49.8%')).toEqual(['55.8\u00b0F', '49.8%']);
    expect(notes('55.8\u00b0F \u00b7 49.8%')).toEqual([]);
  });

  it('leaves single plain values alone, so ONLINE, Dry and plain numbers stay as before', () => {
    for (const v of ['ONLINE', 'Dry', 'UNKNOWN', '42.96%', '928.35 ppm', '59.0\u00b0F']) expect(notes(v)).toEqual([]);
  });

  it('shrinks a lone unavailable or unknown message', () => {
    expect(notes('Voltage unavailable')).toEqual(['Voltage unavailable']);
    expect(notes('Measurement unavailable')).toEqual(['Measurement unavailable']);
  });

  it('is what electricalValue produces for the circled cards', () => {
    const text = electricalValue({ monitoringGroup: 'x', mappedSwitchState: 'OFF' });
    expect(readings(text)).toEqual([]);
    expect(notes(text)).toEqual(['Power unavailable', 'Energy unavailable', 'OFF']);
  });
});

describe('relay state precedence (breaker box, 2026-10-31)', () => {
  const relay = (id, entity, state) => ({deviceId:id, type:'HOME_ASSISTANT_ENTITY', location:'cabin',
    attributes:{enabled:true, deviceLifecycle:'ASSIGNED', parentDeviceId:'p', entityId:entity, state}});
  it('uses the parent own ON even when a configuration switch child reports OFF', () => {
    const p = {...parent('p'), attributes:{...parent('p').attributes, state:'ON', power:1.2}};
    const card = electricalMonitoringDevices([p, relay('r', 'switch.p', 'ON'), relay('m', 'switch.p_metering_only_mode', 'OFF')])[0];
    expect(card.attributes.mappedSwitchState).toBe('ON');
    expect(electricalValue(card.attributes)).toBe('1.2 W · 48.32 kWh · ON');
  });
  it('uses the parent own OFF over a child saying ON', () => {
    const p = {...parent('p'), attributes:{...parent('p').attributes, state:'OFF'}};
    expect(electricalMonitoringDevices([p, relay('r', 'switch.p', 'ON')])[0].attributes.mappedSwitchState).toBe('OFF');
  });
  it('still says State unknown when the parent has no state and the switch children disagree', () => {
    const card = electricalMonitoringDevices([parent('p'), relay('r', 'switch.p', 'ON'), relay('m', 'switch.m', 'OFF')])[0];
    expect(card.attributes.mappedSwitchState).toBeUndefined();
    expect(electricalValue(card.attributes)).toMatch(/State unknown$/);
  });
});

describe('electrical card digits (W-176)', () => {
  it('rounds long floats on a grouped card and leaves the stored values alone', () => {
    const attributes = Object.freeze({ monitoringGroup: true, mappedSwitchState: 'ON',
      power: 117.70000457763672, energy: 83.2394291920596 });
    expect(electricalValue(attributes)).toBe('117.7 W · 83.239 kWh · ON');
    expect(attributes.energy).toBe(83.2394291920596);
  });
  it('rounds a single-quantity service for each electrical field', () => {
    const one = (field, value) => electricalValue({ sourceReportedFields: [field], [field]: value });
    expect(one('power', 263.2600001)).toBe('263.26 W');
    expect(one('energy', 119.97000122)).toBe('119.97 kWh');
    expect(one('current', 0.045000001)).toBe('0.045 A');
    expect(one('voltage', 120.0)).toBe('120 V');
  });
  it('never shows a tiny or negative reading as zero', () => {
    const one = (field, value) => electricalValue({ sourceReportedFields: [field], [field]: value });
    expect(one('power', -12.3456)).toBe('-12.35 W');
    expect(one('power', -0.001)).toBe('-0.001 W');
    expect(one('current', 0.0000123)).toBe('0.000012 A');
    expect(one('power', -0)).toBe('0 W');
  });
  it('keeps the unavailable wording for anything that is not a finite number', () => {
    for (const energy of [undefined, null, 'unavailable', '83.2', NaN, Infinity]) {
      expect(electricalValue({ sourceReportedFields: ['energy'], energy })).toBe('Energy unavailable');
    }
  });
});

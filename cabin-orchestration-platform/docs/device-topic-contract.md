# MQTT Topic Contract

Use MQTT as the common event bus.

## Topics

```text
cabin/device/{deviceId}/state
cabin/device/{deviceId}/telemetry
cabin/event/{severity}
cabin/automation/{ruleId}/action
```

## Device identity

Use the generic device topics for MQTT-native devices. If a registered
ID belongs to another adapter, the bridge ignores generic reports for
that ID before updating status, catalog observations or telemetry events.
MqttBridgeService logs a warning for the first rejection of each device ID
and adapter pair after startup. Repeats are logged at debug level.
Check custom publishers when migrating a device. Give a separate MQTT
source its own ID instead of sharing a configured HTTP or Home Assistant ID.

Unknown IDs still enter discovery as disabled candidates. Dedicated camera,
network scan, presence and alarm topics retain their own handling. This
check does not distinguish two MQTT endpoints or establish when a sample
was measured.

## Example water pressure payload

```json
{
  "deviceId": "water-main-pressure",
  "psi": 52.4,
  "timestamp": "2026-06-08T12:00:00Z"
}
```

## Example smoke alarm payload

```json
{
  "deviceId": "kidde-smoke-main",
  "alarm": false,
  "battery": "ok",
  "timestamp": "2026-06-08T12:00:00Z"
}
```

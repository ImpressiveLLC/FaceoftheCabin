// Join the fixture's merged Zigbee rows with the original messages in publish order.
// Retained messages update the snapshot only. Null values do not report a reading.
export function publishedReports(testCase, sourceDeviceId, now) {
  const messages = testCase.messages.filter((m) => !m.retained);
  return testCase.published.map(({ ageMinutes, ...payload }, i) => {
    const incoming = messages[i].payload;
    const receivedKeys = Object.keys(incoming).filter((k) => incoming[k] != null);
    return {
      sourceDeviceId, eventType: "TELEMETRY", timestamp: new Date(now - ageMinutes * 60000).toISOString(),
      payload, provenance: { version: 1, receivedKeys, retained: false },
    };
  }).reverse();
}

// Shared radar constants for the Node side. Mirrors the browser payload
// so lib/model.ts, main.ts and the game page agree on sweep steps.
window = window || {};
window.RADAR_PAYLOAD = {
  sweepSteps: 360,
  rings: 4,
  protocols: []
};

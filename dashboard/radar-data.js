// Shared radar payload shape used by dashboard/data.js and game/radar-data.js.
// Kept dependency-free so both pages can inline it without a bundler.
window.RADAR_PAYLOAD = {
  sweepSteps: 360,
  rings: 4,
  protocols: []
};

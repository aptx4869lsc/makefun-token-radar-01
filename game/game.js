// Deterministic radar sweep for the token launch radar game.
// Draws concentric range rings and a rotating sweep line on a canvas.
// No randomness, no network: same input always draws the same frame.
//
// This round: reads SWEEP_STEPS from window.RADAR_CONFIG (set by the
// inline bootstrap below) so the sweep count stays in one place.
(function () {
  var canvas = document.getElementById('radar');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  var cx = canvas.width / 2;
  var cy = canvas.height / 2;
  var steps = (window.RADAR_CONFIG && window.RADAR_CONFIG.sweepSteps) || 360;
  var rings = (window.RADAR_PAYLOAD && window.RADAR_PAYLOAD.rings) || 4;
  var radius = Math.min(cx, cy) - 8;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (var r = 1; r <= rings; r++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (radius * r) / rings, 0, Math.PI * 2);
    ctx.strokeStyle = '#2a3550';
    ctx.stroke();
  }
  for (var s = 0; s < steps; s++) {
    var angle = (s / steps) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    ctx.strokeStyle = 'rgba(80,140,255,0.15)';
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + radius, cy);
  ctx.strokeStyle = '#5af';
  ctx.lineWidth = 2;
  ctx.stroke();
})();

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
  var maxR = Math.min(cx, cy) - 4;
  var steps = (window.RADAR_CONFIG && window.RADAR_CONFIG.sweepSteps) || 360;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Range rings
  for (var ring = 1; ring <= 4; ring++) {
    var r = (maxR / 4) * ring;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = ring === 4 ? '#3a4a6a' : '#1a2540';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Crosshair
  ctx.strokeStyle = '#1a2540';
  ctx.beginPath();
  ctx.moveTo(cx - maxR, cy);
  ctx.lineTo(cx + maxR, cy);
  ctx.moveTo(cx, cy - maxR);
  ctx.lineTo(cx, cy + maxR);
  ctx.stroke();

  // Sweep line — deterministic angle based on step index
  for (var i = 0; i < steps; i++) {
    var angle = (i / steps) * Math.PI * 2;
    var alpha = 0.02 + (i / steps) * 0.15;
    ctx.strokeStyle = 'rgba(80,200,255,' + alpha.toFixed(3) + ')';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR);
    ctx.stroke();
  }

  // Center dot
  ctx.fillStyle = '#50c8ff';
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fill();
})();

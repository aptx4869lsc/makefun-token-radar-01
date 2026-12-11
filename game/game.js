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
  var rings = 4;
  var maxR = Math.min(cx, cy) - 8;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#2a3550';
  ctx.lineWidth = 1;

  for (var r = 1; r <= rings; r++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (maxR * r) / rings, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + maxR, cy);
  ctx.stroke();

  var sweep = Math.PI / 2;
  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sweep) * maxR, cy + Math.sin(sweep) * maxR);
  ctx.stroke();

  ctx.fillStyle = '#4ade80';
  ctx.beginPath();
  ctx.arc(cx + Math.cos(sweep) * maxR, cy + Math.sin(sweep) * maxR, 3, 0, Math.PI * 2);
  ctx.fill();

  var blipAngle = (steps * 0.9) % (Math.PI * 2);
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(cx + Math.cos(blipAngle) * maxR * 0.6, cy + Math.sin(blipAngle) * maxR * 0.6, 4, 0, Math.PI * 2);
  ctx.fill();
})();

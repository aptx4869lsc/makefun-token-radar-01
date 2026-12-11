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
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#2a3550';
  ctx.lineWidth = 1;
  for (var r = 1; r <= rings; r++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (canvas.width / 2) * (r / rings), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + canvas.width / 2, cy);
  ctx.stroke();
  for (var i = 0; i < steps; i++) {
    var a = (i / steps) * Math.PI * 2;
    var x = cx + Math.cos(a) * (canvas.width / 2);
    var y = cy + Math.sin(a) * (canvas.width / 2);
    ctx.fillStyle = i % 2 === 0 ? '#3b82f6' : '#1e3a5f';
    ctx.fillRect(x - 1, y - 1, 2, 2);
  }
})();

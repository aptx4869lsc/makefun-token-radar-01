// Deterministic radar sweep for the token launch radar game.
// Draws concentric range rings and a rotating sweep line on a canvas.
// No randomness, no network: same input always draws the same frame.
(function () {
  var canvas = document.getElementById('radar');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  var cx = canvas.width / 2;
  var cy = canvas.height / 2;
  var steps = (window.RADAR_CONFIG && window.RADAR_CONFIG.sweepSteps) || 360;
  var rings = 4;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (var r = 1; r <= rings; r++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (r / rings) * (canvas.width / 2 - 10), 0, Math.PI * 2);
    ctx.strokeStyle = '#2a3550';
    ctx.stroke();
  }
  for (var s = 0; s < steps; s++) {
    var angle = (s / steps) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * (canvas.width / 2 - 10), cy + Math.sin(angle) * (canvas.height / 2 - 10));
    ctx.strokeStyle = 'rgba(80, 200, 255, 0.12)';
    ctx.stroke();
  }
}());

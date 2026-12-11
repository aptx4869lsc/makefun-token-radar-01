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
    ctx.arc(cx, cy, (r / rings) * (cx - 20), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(120,160,140,0.35)';
    ctx.stroke();
  }
  for (var i = 0; i < steps; i++) {
    var a = (i / steps) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * (cx - 20), cy + Math.sin(a) * (cy - 20));
    ctx.strokeStyle = 'rgba(15,122,90,0.06)';
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + (cx - 20), cy);
  ctx.strokeStyle = '#0f7a5a';
  ctx.lineWidth = 2;
  ctx.stroke();
})();

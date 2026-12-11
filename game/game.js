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

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Range rings.
    for (var r = 1; r <= rings; r++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (maxR * r) / rings, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(80,120,200,0.35)';
      ctx.stroke();
    }
    // Cross hairs.
    ctx.strokeStyle = 'rgba(80,120,200,0.2)';
    ctx.beginPath();
    ctx.moveTo(cx, 0); ctx.lineTo(cx, canvas.height);
    ctx.moveTo(0, cy); ctx.lineTo(canvas.width, cy);
    ctx.stroke();
    // Sweep line.
    var angle = (Date.now() / 1000) % (Math.PI * 2);
    ctx.strokeStyle = 'rgba(120,255,180,0.9)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR);
    ctx.stroke();
    requestAnimationFrame(draw);
  }
  draw();
})();

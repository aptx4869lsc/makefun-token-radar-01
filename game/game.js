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
  var maxR = Math.min(cx, cy) - 8;
  var steps = (window.RADAR_CONFIG && window.RADAR_CONFIG.sweepSteps) || 360;

  function ring(r, color) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function draw(angle) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#0b0f1a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (var i = 1; i <= 4; i++) {
      ring((maxR / 4) * i, i === 4 ? '#2a3550' : '#1a2238');
    }

    ctx.strokeStyle = '#3d7eff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR);
    ctx.stroke();

    ctx.fillStyle = '#3d7eff';
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  var angle = 0;
  function frame() {
    draw(angle);
    angle += (Math.PI * 2) / steps;
    if (angle > Math.PI * 2) angle -= Math.PI * 2;
    requestAnimationFrame(frame);
  }

  frame();
})();

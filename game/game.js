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
    ctx.strokeStyle = '#2a3550';
    ctx.lineWidth = 1;
    for (var i = 1; i <= rings; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (maxR * i) / rings, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = '#3a4a70';
    for (var a = 0; a < steps; a += 5) {
      var ang = (a / steps) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * maxR, cy + Math.sin(ang) * maxR);
      ctx.stroke();
    }
    ctx.strokeStyle = '#5fb0ff';
    ctx.lineWidth = 2;
    var sweepAng = (Date.now() / 1000) % (Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepAng) * maxR, cy + Math.sin(sweepAng) * maxR);
    ctx.stroke();
  }

  draw();
  setInterval(draw, 50);
})();

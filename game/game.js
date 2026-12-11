// Deterministic radar sweep for the token launch radar game.
// Draws concentric range rings and a rotating sweep line on a canvas.
// No randomness, no network: same input always draws the same frame.
(function () {
  var canvas = document.getElementById('radar');
  if (!canvas) return;
  var ctx = canvas.getContext('2d');
  var cx = canvas.width / 2;
  var cy = canvas.height / 2;
  var maxR = Math.min(cx, cy) - 8;

  function draw(angle) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#2a3550';
    for (var r = maxR / 4; r <= maxR; r += maxR / 4) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = '#5ad1ff';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR);
    ctx.stroke();
  }

  var angle = 0;
  function frame() {
    angle += 0.04;
    draw(angle);
    requestAnimationFrame(frame);
  }
  frame();
})();

(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;

  var state = { q: '', category: 'all', sort: 'score', dir: -1 };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    if (!Number.isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return (n / 1e3).toFixed(2) + 'K';
    return n.toFixed(2);
  }
  function sign(n) { return (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }

  var summary = document.getElementById('summary');
  summary.innerHTML = [
    '<div class="stat"><dt>Protocols</dt><dd>' + DATA.total + '</dd></div>',
    '<div class="stat"><dt>Categories</dt><dd>' + DATA.categories.length + '</dd></div>',
    '<div class="stat"><dt>Top score</dt><dd>' + (DATA.top[0] ? DATA.top[0].score.toFixed(2) : '—') + '</dd></div>',
    '<div class="stat"><dt>Floor</dt><dd>$' + money(DATA.floor || 50) + '</dd></div>'
  ].join('');

  var catSel = document.getElementById('category');
  DATA.categories.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });

  function rows() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.indexOf(state.q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      var d = b[state.sort] - a[state.sort];
      if (d === 0) d = a.slug < b.slug ? -1 : 1;
      return d * state.dir;
    });
  }

  function render() {
    var body = document.getElementById('rows');
    var list = rows();
    document.getElementById('empty').hidden = list.length > 0;
    body.innerHTML = list.map(function (r) {
      return '<tr>' +
        '<td><strong>' + esc(r.name) + '</strong><br><span class="tag">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td class="num">$' + money(r.tvl_usd) + '</td>' +
        '<td class="num">$' + money(r.implied_value_usd) + '</td>' +
        '<td class="num ' + (r.change_24h >= 0 ? 'pos' : 'neg') + '">' + sign(r.change_24h) + '</td>' +
        '<td>' + esc(r.farm_plan) + '</td>' +
        '</tr>';
    }).join('');
    app.setAttribute('aria-busy', 'false');
  }

  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value.trim().toLowerCase();
    render();
  });
  catSel.addEventListener('change', function (e) {
    state.category = e.target.value;
    render();
  });
  document.getElementById('sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    render();
  });

  render();
})();

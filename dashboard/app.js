// Token Radar's plain dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, and a per-protocol detail drawer with the farm plan.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var detail = document.getElementById('detail');
  var state = { q: '', category: 'all', selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  function money(n) { return usd.format(n); }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function filtered() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function rowHtml(r, i) {
    return '<tr data-name="' + r.name + '"><td>' + (i + 1) + '</td><td>' + r.name + '</td><td>' +
      r.category + '</td><td class="num">' + money(r.tvl_usd) + '</td><td class="num">' +
      money(r.implied_value_usd) + '</td><td><span class="tag">' + r.state + '</span></td></tr>';
  }

  function render() {
    var rows = filtered();
    var html = '<h1>Token Radar</h1><p class="lede">Pre-token protocols ranked by implied value. ' +
      'Model: ' + DATA.model + '. Live tokens are the market\'s own numbers.</p>';
    html += '<controls><input id="q" placeholder="Filter by name" value="' + state.q + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option value="' + c + '">' + c + '</option>'; }).join('') +
      '</select></controls>';
    html += '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Implied value</th><th>State</th></tr></thead><tbody>' +
      rows.map(rowHtml).join('') + '</tbody></table>';
    if (DATA.live.length) {
      html += '<p class="lede">Live: ' + DATA.live.map(function (l) { return l.name + ' (' + money(l.market_cap_usd) + ')'; }).join(', ') + '</p>';
    }
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; render(); });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; render(); });
    Array.prototype.forEach.call(app.querySelectorAll('tr[data-name]'), function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-name')); });
    });
  }

  function showDetail(name) {
    var r = DATA.rows.filter(function (x) { return x.name === name; })[0];
    if (!r) return;
    state.selected = name;
    detail.innerHTML = '<div class="panel"><h2>' + r.name + '</h2>' +
      '<p class="plan">' + r.farm_plan + '</p>' +
      '<dl><dt>Category</dt><dd>' + r.category + '</dd>' +
      '<dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd>' +
      '<dt>Implied value</dt><dd>' + money(r.implied_value_usd) + '</dd>' +
      '<dt>Score</dt><dd>' + r.score + '</dd></dl></div>';
  }

  render();
})();

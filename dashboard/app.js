// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, the model summary and a per-protocol detail drawer with the farm plan.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var rows = DATA.rows || [];
  var model = DATA.model || {};

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(n) { return n === null || n === undefined || !isFinite(n) ? '—' : usd.format(n); }
  function chainList(chains) { return (chains || []).join(', ') || '—'; }

  document.getElementById('summary').innerHTML =
    '<div class="panel model"><dl>' +
    '<dt>Formula</dt><dd>' + (model.formula || '—') + '</dd>' +
    '<dt>As of</dt><dd>' + (model.as_of || '—') + '</dd>' +
    '<dt>Cap</dt><dd>' + (model.cap_multiple || '—') + 'x TVL</dd>' +
    '</dl></div>';

  var head = '<tr><th class="rank">#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
    '<th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th></tr>';
  var body = rows.map(function (r) {
    var cls = r.momentum >= 0 ? 'up' : 'down';
    return '<tr><td class="rank">' + r.rank + '</td>' +
      '<td><span class="slug" data-slug="' + r.slug + '">' + r.name + '</span></td>' +
      '<td><span class="cat">' + r.category + '</span></td>' +
      '<td>' + chainList(r.chains) + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num momentum ' + cls + '">' + pct.format(r.momentum / 100) + '</td></tr>';
  }).join('');
  document.getElementById('table').innerHTML = '<div class="panel"><table><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';

  var board = document.getElementById('board');
  board.addEventListener('click', function (e) {
    var target = e.target;
    if (!target || !target.classList || !target.classList.contains('slug')) return;
    var slug = target.getAttribute('data-slug');
    var row = rows.find(function (r) { return r.slug === slug; });
    if (!row) return;
    var steps = (row.farm_steps || []).map(function (s) { return '<li>' + s + '</li>'; }).join('');
    document.getElementById('detail').hidden = false;
    document.getElementById('detail').innerHTML =
      '<div class="panel drawer"><h2>' + row.name + '</h2>' +
      '<p class="muted">' + row.category + ' · ' + chainList(row.chains) + ' · rank ' + row.rank + '</p>' +
      '<p>Implied value ' + money(row.implied_value_usd) + ' on TVL ' + money(row.tvl_usd) + '.</p>' +
      '<ol class="steps">' + steps + '</ol></div>';
    document.getElementById('detail').scrollIntoView({ behavior: 'smooth' });
  });
}());

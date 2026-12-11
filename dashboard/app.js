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

  function render() {
    var rows = filtered();
    var html = '<controls>' +
      '<input id="q" placeholder="Filter by name" value="' + state.q + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option value="' + c + '">' + c + '</option>'; }).join('') +
      '</select></controls>' +
      '<table><thead><tr>' +
      '<th class="rank">#</th><th>Protocol</th><th>Category</th>' +
      '<th class="num">TVL</th><th class="num">Implied value</th><th>Farm plan</th>' +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr data-name="' + r.name + '">' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td>' + r.name + '</td>' +
        '<td>' + r.category + '</td>' +
        '<td class="num">' + usd.format(r.tvl_usd) + '</td>' +
        '<td class="num">' + usd.format(r.implied_value_usd) + '</td>' +
        '<td class="farm">' + r.farm + '</td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () { show(tr.getAttribute('data-name')); });
    });
  }

  function show(name) {
    state.selected = name;
    var r = DATA.rows.filter(function (x) { return x.name === name; })[0];
    if (!r) return;
    detail.innerHTML = '<h2>' + r.name + '</h2>' +
      '<p class="meta">' + r.category + ' · rank ' + r.rank + ' · TVL ' + usd.format(r.tvl_usd) + '</p>' +
      '<p class="plan"><strong>Farm plan:</strong> ' + r.farm + '</p>';
  }

  render();
})();

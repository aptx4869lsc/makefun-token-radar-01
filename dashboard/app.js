// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'implied', selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v === null || v === undefined || !isFinite(v) ? '—' : usd.format(v); }
  function percent(v) { return v === null || v === undefined || !isFinite(v) ? '—' : pct.format(v / 100); }

  function cats() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = 1; });
    return Object.keys(seen).sort();
  }

  function fillCategories() {
    var sel = document.getElementById('category');
    cats().forEach(function (c) {
      var o = document.createElement('option');
      o.value = c; o.textContent = c;
      sel.appendChild(o);
    });
  }

  function visible() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      return r.name.toLowerCase().indexOf(q) >= 0 || r.slug.toLowerCase().indexOf(q) >= 0;
    }).slice();
  }

  function sorted(rows) {
    var key = state.sort;
    rows.sort(function (a, b) {
      var av = a[key] === null ? -Infinity : a[key];
      var bv = b[key] === null ? -Infinity : b[key];
      return bv - av || (a.slug < b.slug ? -1 : 1);
    });
    return rows;
  }

  function render() {
    var body = document.querySelector('#table tbody');
    body.innerHTML = '';
    sorted(visible()).forEach(function (r) {
      var tr = document.createElement('tr');
      tr.dataset.slug = r.slug;
      tr.innerHTML =
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + r.name + '</strong><div class="muted">' + r.slug + '</div></td>' +
        '<td><span class="tag">' + r.category + '</span></td>' +
        '<td class="num">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.momentum < 0 ? 'neg' : '') + '">' + percent(r.momentum) + '</td>';
      tr.addEventListener('click', function () { show(r.slug); });
      body.appendChild(tr);
    });
    document.getElementById('summary').textContent =
      DATA.rows.length + ' protocols, ' + money(DATA.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0)) +
      ' of implied value in total.';
  }

  function show(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    state.selected = slug;
    var d = document.getElementById('detail');
    d.hidden = false;
    var chains = r.chains.length ? r.chains.join(', ') : '—';
    d.innerHTML =
      '<h2>' + r.name + '</h2>' +
      '<p class="meta">' + r.slug + ' · ' + r.category + ' · chains: ' + chains + '</p>' +
      '<p><strong>Implied value:</strong> ' + money(r.implied_value_usd) +
      ' · <strong>TVL:</strong> ' + money(r.tvl_usd) +
      ' · <strong>Momentum:</strong> ' + percent(r.momentum) +
      ' · <strong>Fees 30d:</strong> ' + money(r.fee_30d_usd) +
      ' · <strong>Emissions:</strong> ' + money(r.emissions) + '</p>' +
      '<h3>Farm plan</h3>' +
      '<ol>' + r.farm_steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ol>';
    d.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value; render();
  });
  document.getElementById('category').addEventListener('change', function (e) {
    state.category = e.target.value; render();
  });
  document.getElementById('sort').addEventListener('change', function (e) {
    state.sort = e.target.value; render();
  });

  fillCategories();
  render();
})();

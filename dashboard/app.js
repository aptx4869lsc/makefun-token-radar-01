(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var modelEl = document.getElementById('model');
  var state = { q: '', category: 'all', sort: 'implied', dir: -1, selected: null };

  modelEl.textContent = 'Model: ' + DATA.model + ' · as of ' + DATA.as_of;

  var usd = function (n) { return n == null || !isFinite(n) ? '—' : '$' + Math.round(n).toLocaleString('en-US'); };

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && (r.name + r.slug + r.category).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      var av = a[state.sort], bv = b[state.sort];
      if (typeof av === 'string') return state.dir * av.localeCompare(bv);
      return state.dir * (av - bv);
    });
  }

  function render() {
    var rows = visible();
    var html = '<div class="filters">' +
      '<input id="q" placeholder="Search name or slug" value="' + state.q + '">' +
      '<select id="cat"><option value="all">All categories</option>' +
      categories().map(function (c) { return '<option' + (c === state.category ? ' selected' : '') + '>' + c + '</option>'; }).join('') +
      '</select></div>' +
      '<table><thead><tr>' +
      '<th data-sort="rank">#</th><th data-sort="name">Protocol</th>' +
      '<th data-sort="category">Category</th><th data-sort="chains">Chains</th>' +
      '<th data-sort="implied_value_usd" class="num">Implied value</th>' +
      '<th data-sort="tvl_usd" class="num">TVL</th>' +
      '<th data-sort="momentum" class="num">Momentum</th>' +
      '<th data-sort="fee_30d_usd" class="num">Fees 30d (est.)</th>' +
      '</tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr class="row" data-slug="' + r.slug + '">' +
        '<td>' + r.rank + '</td>' +
        '<td>' + r.name + '</td>' +
        '<td>' + r.category + '</td>' +
        '<td>' + (r.chains.length ? r.chains.slice(0, 2).join(' · ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') : '—') + '</td>' +
        '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num">' + (r.momentum >= 0 ? '+' : '') + (Math.round(r.momentum)) + '%</td>' +
        '<td class="num">' + usd(r.fee_30d_usd) + '</td>' +
        '</tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    app.removeAttribute('aria-busy');
    document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; render(); });
    document.getElementById('cat').addEventListener('change', function (e) { state.category = e.target.value; render(); });
    Array.prototype.forEach.call(document.querySelectorAll('th[data-sort]'), function (th) {
      th.addEventListener('click', function () {
        var key = th.getAttribute('data-sort');
        if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; }
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function () { open(tr.getAttribute('data-slug')); });
    });
  }

  function open(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    var d = document.createElement('div');
    d.className = 'drawer';
    d.innerHTML = '<div><h2>' + r.name + ' <small>#' + r.rank + '</small></h2>' +
      '<p>Category: ' + r.category + ' · Chains: ' + r.chains.join(', ') + '</p>' +
      '<p>Implied value: ' + usd(r.implied_value_usd) + ' · TVL: ' + usd(r.tvl_usd) +
      ' · Momentum: ' + Math.round((r.momentum - 1) * 100) + '% · Fees 30d: ' + usd(r.fee_30d_usd) + '</p>' +
      '<p>Emissions: ' + r.emissions + '</p>' +
      '<h3>Farm plan</h3><ol>' +
      r.farm_steps.map(function (s) { return '<li>' + s + '</li>'; }).join('') +
      '</ol><button type="button">Close</button></div>';
    d.addEventListener('click', function (e) { if (e.target === d || e.target.tagName === 'BUTTON') document.body.removeChild(d); });
    document.body.appendChild(d);
  }

  render();
})();

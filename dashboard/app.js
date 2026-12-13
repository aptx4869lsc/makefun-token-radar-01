// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a filterable table, a per-protocol detail drawer with the model's own
// inputs and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var tbody = document.querySelector('#rows tbody');
  var detail = document.getElementById('detail');
  var modelLine = document.getElementById('model');
  var state = { q: '', category: 'all', sort: 'implied', selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function usdStr(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return usd.format(v);
  }

  function momentumClass(v) {
    if (!v) return '';
    return v > 0 ? 'pos' : v < 0 ? 'neg' : '';
  }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function fillCategory() {
    var sel = document.getElementById('category');
    categories().forEach(function (c) {
      var opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      sel.appendChild(opt);
    });
  }

  function visibleRows() {
    var q = state.q.toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug).toLowerCase().indexOf(q) >= 0;
    });
    rows.sort(function (a, b) {
      var key = state.sort;
      var av = a[key], bv = b[key];
      if (key === 'momentum') { av = a.momentum || 0; bv = b.momentum || 0; }
      return (bv - av) || (a.rank - b.rank);
    });
    return rows;
  }

  function render() {
    var rows = visibleRows();
    var frag = document.createDocumentFragment();
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.dataset.slug = r.slug;
      tr.innerHTML =
        '<td>' + r.rank + '</td>' +
        '<td>' + r.name + '</td>' +
        '<td>' + r.category + '</td>' +
        '<td>' + r.chains.join(', ') + '</td>' +
        '<td class="num">' + usdStr(r.implied_value_usd) + '</td>' +
        '<td class="num">' + usdStr(r.tvl_usd) + '</td>' +
        '<td class="num ' + momentumClass(r.momentum) + '">' + (r.momentum ? pct.format(r.momentum / 100) : '—') + '</td>';
      frag.appendChild(tr);
    });
    tbody.innerHTML = '';
    tbody.appendChild(frag);
    if (state.selected) showDetail(state.selected);
  }

  function showDetail(slug) {
    var r = DATA.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) { detail.hidden = true; return; }
    state.selected = slug;
    var dl = '';
    [['Implied value', usdStr(r.implied_value_usd)], ['TVL', usdStr(r.tvl_usd)],
     ['Momentum', r.momentum ? pct.format(r.momentum / 100) : '—'],
     ['Category', r.category], ['Chains', r.chains.join(', ')]].forEach(function (pair) {
      dl += '<dt>' + pair[0] + '</dt><dd>' + pair[1] + '</dd>';
    });
    var steps = (r.farm_steps || []).map(function (s) { return '<li>' + s + '</li>'; }).join('');
    detail.innerHTML =
      '<h2>' + r.name + ' <small>(' + r.slug + ')</small></h2>' +
      '<dl>' + dl + '</dl>' +
      '<h3>Farm plan</h3><ol>' + steps + '</ol>';
    detail.hidden = false;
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
  tbody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr');
    if (tr && tr.dataset.slug) showDetail(tr.dataset.slug);
  });

  fillCategory();
  render();
  modelLine.textContent = 'Model: ' + (DATA.model || 'tvl x category multiple x momentum x freshness x chains, capped at 3x mcap');
})();

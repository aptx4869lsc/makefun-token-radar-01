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
  function chain(v) { return Array.isArray(v) && v.length ? v.join(', ') : '—'; }

  function byName(row) { return row.name + ' ' + row.slug; }

  function visible() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      return byName(r).toLowerCase().indexOf(q) >= 0;
    });
  }

  function sorted(rows) {
    var dir = state.sort === 'momentum' ? 1 : -1;
    return rows.slice().sort(function (a, b) {
      var av = state.sort === 'tvl' ? (a.tvl_usd || 0) : (a.implied_value_usd || 0);
      var bv = state.sort === 'tvl' ? (b.tvl_usd || 0) : (b.implied_value_usd || 0);
      if (av !== bv) return (bv - av) * dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function render() {
    var tbody = document.querySelector('#table tbody');
    var rows = sorted(visible());
    tbody.innerHTML = '';
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.dataset.slug = r.slug;
      var cells = [
        r.rank,
        byName(r),
        r.category,
        chain(r.chains),
        money(r.implied_value_usd),
        money(r.tvl_usd),
        r.momentum === null ? '—' : pct.format(r.momentum / 100),
        money(r.fee_30d_usd),
      ];
      cells.forEach(function (v, i) {
        var td = document.createElement('td');
        if (i >= 4) td.className = 'num';
        if (i === 6 && typeof v === 'string' && v.charAt(0) === '-') td.className += ' negative';
        td.textContent = String(v);
        tr.appendChild(td);
      });
      tr.addEventListener('click', function () { select(r.slug); });
      tbody.appendChild(tr);
    });
    document.getElementById('model').textContent = 'Model: ' + DATA.model + ' · as of ' + DATA.as_of;
  }

  function select(slug) {
    state.selected = slug;
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    var aside = document.getElementById('detail');
    aside.hidden = false;
    document.getElementById('detail-name').textContent = byName(row);
    var facts = document.getElementById('detail-facts');
    facts.innerHTML = '';
    [
      ['Rank', row.rank],
      ['Category', row.category],
      ['Chains', chain(row.chains)],
      ['Implied value', money(row.implied_value_usd)],
      ['TVL', money(row.tvl_usd)],
      ['Momentum', row.momentum === null ? '—' : pct.format(row.momentum / 100)],
      ['Fee 30d', money(row.fee_30d_usd)],
      ['Emissions', money(row.emissions)],
    ].forEach(function (pair) {
      var dt = document.createElement('dt');
      var dd = document.createElement('dd');
      dt.textContent = pair[0];
      dd.textContent = String(pair[1]);
      facts.appendChild(dt);
      facts.appendChild(dd);
    });
    var steps = document.getElementById('detail-steps');
    steps.innerHTML = '';
    (row.farm_steps || []).forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      steps.appendChild(li);
    });
  }

  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value;
    render();
  });
  document.getElementById('category').addEventListener('change', function (e) {
    state.category = e.target.value;
    render();
  });
  document.getElementById('sort').addEventListener('change', function (e) {
    state.sort = e.target.value;
    render();
  });

  var cats = DATA.rows.reduce(function (acc, r) {
    if (acc.indexOf(r.category) < 0) acc.push(r.category);
    return acc;
  }, []);
  cats.sort();
  var sel = document.getElementById('category');
  cats.forEach(function (c) {
    var opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    sel.appendChild(opt);
  });

  render();
})();

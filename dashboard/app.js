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
  var state = { q: '', category: 'all', onlyWatch: false, selected: null };

  function usd(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    var a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(0) + 'K';
    return v.toFixed(2);
  }
  function pct(v) { return (v * 100).toFixed(1) + '%'; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  if (modelLine) modelLine.textContent = 'Model: ' + (DATA.model || 'implied value');

  var cats = {};
  DATA.rows.forEach(function (r) { cats[r.category] = true; });
  var catSel = document.getElementById('category');
  Object.keys(cats).sort().forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });

  function visible() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }

  function render() {
    var rows = visible();
    tbody.textContent = '';
    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.dataset.slug = r.slug;
      tr.innerHTML =
        '<td class="num">' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong><small>' + esc(r.slug) + '</small></td>' +
        '<td>' + esc(r.category) + '</td>' +
        '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.momentum >= 1 ? 'pos' : 'neg') + '">' + pct(r.momentum) + '</td>' +
        '<td>' + esc((r.farm_steps || []).slice(0, 2).join(' ')) + '</td>';
      tr.addEventListener('click', function () { show(r); });
      tbody.appendChild(tr);
    });
    if (!rows.length) tbody.innerHTML = '<tr><td colspan="7">No protocol matches this filter.</td></tr>';
  }

  function show(r) {
    state.selected = r.slug;
    document.getElementById('detailTitle').textContent = r.name + ' — rank ' + r.rank;
    var dl = document.getElementById('detailFacts');
    dl.textContent = '';
    [['Category', r.category], ['Chains', (r.chains || []).join(', ') || '—'],
     ['Implied value', usd(r.implied_value_usd)], ['TVL', usd(r.tvl_usd)],
     ['Momentum', pct(r.momentum)], ['Fees 30d', usd(r.fee_30d_usd)],
     ['Emissions', usd(r.emissions)]].forEach(function (kv) {
      var dt = document.createElement('dt'); dt.textContent = kv[0];
      var dd = document.createElement('dd'); dd.textContent = kv[1];
      dl.appendChild(dt); dl.appendChild(dd);
    });
    var ol = document.getElementById('detailSteps');
    ol.textContent = '';
    (r.farm_steps || []).forEach(function (s) {
      var li = document.createElement('li'); li.textContent = s; ol.appendChild(li);
    });
    detail.hidden = false;
  }

  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value; render();
  });
  catSel.addEventListener('change', function (e) {
    state.category = e.target.value; render();
  });
  document.getElementById('onlyWatch').addEventListener('change', function (e) {
    state.onlyWatch = e.target.checked; render();
  });

  render();
})();

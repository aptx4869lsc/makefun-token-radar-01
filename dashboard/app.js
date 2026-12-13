(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v === null || v === undefined || !isFinite(v) ? '—' : usd.format(v); }
  function chain(v) { return Array.isArray(v) && v.length ? v.join(', ') : '—'; }

  function categories() {
    var seen = {};
    DATA.rows.forEach(function (r) { seen[r.category] = true; });
    return Object.keys(seen).sort();
  }

  function visible() {
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }

  function rowHtml(r) {
    var mom = r.momentum;
    var cls = mom >= 100 ? 'pos' : 'neg';
    return '<tr class="row" data-slug="' + r.slug + '">' +
      '<td>' + r.rank + '</td>' +
      '<td><strong>' + r.name + '</strong><div class="sub">' + r.slug + '</div></td>' +
      '<td>' + r.category + '</td>' +
      '<td>' + chain(r.chains) + '</td>' +
      '<td class="num">' + money(r.implied_value_usd) + '</td>' +
      '<td class="num">' + money(r.tvl_usd) + '</td>' +
      '<td class="num ' + cls + '">' + pct.format((mom - 100) / 100) + '</td>' +
      '<td class="num">' + money(r.fee_30d_usd) + '</td>' +
      '</tr>';
  }

  function detailHtml(r) {
    if (!r) return '';
    var steps = r.farm_steps.map(function (s) { return '<li>' + s + '</li>'; }).join('');
    return '<div class="panel" id="detail">' +
      '<h2>' + r.name + ' — farm plan</h2>' +
      '<dl class="kv">' +
      '<dt>Category</dt><dd>' + r.category + '</dd>' +
      '<dt>Implied value</dt><dd>' + money(r.implied_value_usd) + '</dd>' +
      '<dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd>' +
      '<dt>Momentum</dt><dd>' + pct.format((r.momentum - 100) / 100) + '</dd>' +
      '<dt>Fees 30d</dt><dd>' + money(r.fee_30d_usd) + '</dd>' +
      '<dt>Emissions</dt><dd>' + money(r.emissions) + '</dd>' +
      '</dl>' +
      '<h2 style="margin-top:16px">Steps</h2>' +
      '<ol>' + steps + '</ol>' +
      '</div>';
  }

  function render() {
    var cats = ['all'].concat(categories());
    var options = cats.map(function (c) {
      return '<option value="' + c + '"' + (state.category === c ? ' selected' : '') + '>' + c + '</option>';
    }).join('');
    var rows = visible().map(rowHtml).join('');
    var selected = visible().filter(function (r) { return r.slug === state.selected; })[0];
    app.innerHTML =
      '<h1>Token Radar</h1>' +
      '<p class="sub">Pre-token protocols priced by implied value. ' + (DATA.model ? DATA.model.formula : '') + '</p>' +
      '<div><input id="q" placeholder="Filter" value="' + state.q + '">' +
      '<select id="cat">' + options + '</select></div>' +
      '<table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th>Chains</th>' +
      '<th class="num">Implied</th><th class="num">TVL</th><th class="num">Momentum</th><th class="num">Fees</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      detailHtml(selected);
    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(document.querySelectorAll('tr.row'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        render();
      });
    });
    app.setAttribute('aria-busy', 'false');
  }

  render();
})();

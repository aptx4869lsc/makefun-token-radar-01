// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, a per-protocol detail panel with the model's own inputs and the
// protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('rows');
  var detail = document.getElementById('detail');
  var modelLine = document.getElementById('model-line');
  var farm = document.getElementById('farm');
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  if (modelLine && DATA.model) {
    modelLine.textContent = DATA.model.formula;
  }

  function money(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    return usd.format(v);
  }

  function render() {
    var tbody = app.querySelector('tbody');
    if (!tbody) return;
    tbody.textContent = '';
    DATA.rows.forEach(function (row) {
      var tr = document.createElement('tr');
      tr.dataset.slug = row.slug;
      var cells = [String(row.rank), row.name, row.category, money(row.implied_value_usd), money(row.tvl_usd), pct.format(row.momentum / 100)];
      cells.forEach(function (text) {
        var td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      });
      tr.addEventListener('click', function () { select(row.slug); });
      tbody.appendChild(tr);
    });
    if (DATA.rows.length) select(DATA.rows[0].slug);
  }

  function select(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    Array.prototype.forEach.call(app.querySelectorAll('tr'), function (tr) {
      tr.setAttribute('aria-current', tr.dataset.slug === slug ? 'true' : 'false');
    });
    var fields = document.getElementById('detail-fields');
    if (fields) {
      fields.textContent = '';
      [['Slug', row.slug], ['Category', row.category], ['Chains', row.chains.join(', ')], ['Implied value', money(row.implied_value_usd)], ['TVL', money(row.tvl_usd)], ['Momentum', pct.format(row.momentum / 100)], ['Fee 30d', money(row.fee_30d_usd)], ['Emissions', row.emissions === null ? '—' : String(row.emissions)]].forEach(function (pair) {
        var dt = document.createElement('dt');
        var dd = document.createElement('dd');
        dt.textContent = pair[0];
        dd.textContent = pair[1];
        fields.appendChild(dt);
        fields.appendChild(dd);
      });
    }
    if (farm) {
      farm.textContent = '';
      row.farm_steps.forEach(function (step) {
        var li = document.createElement('li');
        li.textContent = step;
        farm.appendChild(li);
      });
    }
  }

  render();
})();

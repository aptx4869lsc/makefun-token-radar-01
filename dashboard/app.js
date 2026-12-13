(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var rows = document.getElementById('rows');
  var detail = document.getElementById('detail');
  var detailName = document.getElementById('detail-name');
  var detailMeta = document.getElementById('detail-meta');
  var detailSteps = document.getElementById('detail-steps');
  var selected = null;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v == null || !isFinite(v) ? '—' : usd.format(v); }
  function pctOf(v) { return v == null || !isFinite(v) ? '—' : pct.format(v / 100); }

  DATA.rows.forEach(function (row) {
    var tr = document.createElement('tr');
    tr.tabIndex = 0;
    tr.dataset.slug = row.slug;
    var cells = [
      String(row.rank),
      row.name,
      row.category,
      (row.chains || []).join(', '),
      money(row.implied_value_usd),
      money(row.tvl_usd),
      pctOf(row.momentum),
      money(row.fee_30d_usd),
    ];
    cells.forEach(function (text, i) {
      var td = document.createElement(i === 0 ? 'th' : 'td');
      if (i >= 4) td.className = 'num';
      td.textContent = text;
      tr.appendChild(td);
    });
    tr.addEventListener('click', function () { pick(row.slug); });
    tr.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(row.slug); }
    });
    rows.appendChild(tr);
  });

  function pick(slug) {
    selected = slug;
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    detailName.textContent = row.name;
    detailMeta.textContent = row.category + ' · chains ' + (row.chains || []).join(', ') +
      ' · implied ' + money(row.implied_value_usd) + ' · TVL ' + money(row.tvl_usd);
    detailSteps.innerHTML = '';
    (row.farm_steps || []).forEach(function (step) {
      var li = document.createElement('li');
      li.textContent = step;
      detailSteps.appendChild(li);
    });
    detail.hidden = false;
    Array.prototype.forEach.call(rows.children, function (tr) {
      tr.setAttribute('aria-selected', tr.dataset.slug === slug ? 'true' : 'false');
    });
  }
}());

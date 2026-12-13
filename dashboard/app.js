(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !DATA.rows) return;
  var rows = document.getElementById('rows');
  var tbody = rows ? rows.querySelector('tbody') : null;
  var detailName = document.getElementById('detail-name');
  var detailMeta = document.getElementById('detail-meta');
  var detailSteps = document.getElementById('detail-steps');
  var selected = null;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function money(v) { return v === null || v === undefined || !Number.isFinite(v) ? '—' : usd.format(v); }
  function signed(v) { return v === null || v === undefined || !Number.isFinite(v) ? '—' : pct.format(v); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function render() {
    if (!tbody) return;
    var html = '';
    DATA.rows.forEach(function (row) {
      html += '<tr tabindex="0" aria-selected="false" data-slug="' + esc(row.slug) + '">' +
        '<td class="num">' + row.rank + '</td>' +
        '<td><strong>' + esc(row.name) + '</strong></td>' +
        '<td><span class="tag">' + esc(row.category) + '</span></td>' +
        '<td>' + esc((row.chains || []).join(', ')) + '</td>' +
        '<td class="num">' + money(row.implied_value_usd) + '</td>' +
        '<td class="num">' + money(row.tvl_usd) + '</td>' +
        '<td class="num ' + (row.momentum < 0 ? 'neg' : '') + '">' + signed(row.momentum) + '</td>' +
        '<td>' + (row.farm_steps || []).length + ' steps</td>' +
        '</tr>';
    });
    tbody.innerHTML = html;
    Array.prototype.forEach.call(tbody.querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () { pick(tr); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(tr); }
      });
    });
  }

  function pick(tr) {
    if (!tr) return;
    var slug = tr.getAttribute('data-slug');
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    if (selected) selected.setAttribute('aria-selected', 'false');
    tr.setAttribute('aria-selected', 'true');
    selected = tr;
    if (detailName) detailName.textContent = row.name + ' — ' + row.category;
    if (detailMeta) {
      detailMeta.textContent =
        'Implied ' + money(row.implied_value_usd) + ' · TVL ' + money(row.tvl_usd) +
        ' · momentum ' + signed(row.momentum) + ' · fees 30d ' + money(row.fee_30d_usd) +
        ' · emissions ' + money(row.emissions);
    }
    if (detailSteps) {
      detailSteps.innerHTML = (row.farm_steps || []).map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    }
  }

  render();
})();

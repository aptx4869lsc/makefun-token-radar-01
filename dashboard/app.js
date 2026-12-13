// Token Radar's plain dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and
// renders the ranked board, the model summary and a per-protocol detail drawer with the farm plan.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var rows = DATA.rows || [];
  var model = DATA.model || {};

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else node.setAttribute(k, attrs[k]);
      }
    }
    if (children) for (var i = 0; i < children.length; i++) node.appendChild(children[i]);
    return node;
  }

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return usd.format(n);
  }

  function momentumText(m) {
    if (m === null || m === undefined || !isFinite(m)) return '—';
    return pct.format(m - 1);
  }

  var modelCard = el('div', { class: 'model-card' }, [
    el('p', { text: model.formula || '' }),
    el('p', { text: 'As of ' + (model.as_of || '—') + ' · ' + (rows.length) + ' protocols' }),
  ]);
  document.getElementById('model').appendChild(modelCard);

  var tbody = document.querySelector('tbody');
  var detail = document.getElementById('detail');
  var detailBody = document.getElementById('detail-body');

  rows.forEach(function (row) {
    var tr = el('tr', {}, [
      el('td', { text: String(row.rank) }),
      el('td', { text: row.name }),
      el('td', { text: row.category }),
      el('td', { class: 'num', text: money(row.implied_value_usd) }),
      el('td', { class: 'num', text: money(row.tvl_usd) }),
      el('td', { class: 'num ' + (row.momentum >= 1 ? 'pos' : 'neg'), text: momentumText(row.momentum) }),
    ]);
    tr.addEventListener('click', function () { showDetail(row); });
    tbody.appendChild(tr);
  });

  function showDetail(row) {
    detailBody.innerHTML = '';
    detailBody.appendChild(el('h3', { text: row.name + ' · ' + row.category }));
    detailBody.appendChild(el('p', { text: 'Chains: ' + row.chains.join(', ') }));
    detailBody.appendChild(el('p', { text: 'Implied value: ' + money(row.implied_value_usd) + ' · TVL: ' + money(row.tvl_usd) }));
    detailBody.appendChild(el('p', { text: 'Fee 30d: ' + money(row.fee_30d_usd) + ' · Emissions: ' + money(row.emissions) }));
    var ol = el('ol');
    (row.farm_steps || []).forEach(function (s) { ol.appendChild(el('li', { text: s })); });
    detailBody.appendChild(ol);
    detail.hidden = false;
  }

  document.getElementById('board').setAttribute('aria-busy', 'false');
})();

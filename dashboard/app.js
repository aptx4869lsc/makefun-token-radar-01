// Token Radar's plain dashboard. Reads window.RADAR written beside dashboard/ by main.ts.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var rows = DATA.rows || [];
  var model = DATA.model || {};
  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

  document.getElementById('model-text').textContent = model.formula || '';
  document.getElementById('as-of').textContent = 'as of ' + (model.as_of || 'n/a');

  var tbody = document.querySelector('#rows tbody');
  if (!tbody) return;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var tr = document.createElement('tr');
    function td(text, cls) {
      var cell = document.createElement('td');
      cell.textContent = text;
      if (cls) cell.className = cls;
      return cell;
    }
    tr.appendChild(td(String(r.rank), 'rank'));
    tr.appendChild(td(r.name));
    tr.appendChild(td(r.category));
    var tvl = td('', 'num');
    tvl.textContent = usd.format(r.tvl_usd || 0);
    tr.appendChild(tvl);
    var imp = td('', 'num');
    imp.textContent = usd.format(r.implied_value_usd || 0);
    tr.appendChild(imp);
    var mom = td('', 'num');
    mom.textContent = pct.format((r.momentum || 0) - 1);
    mom.className = (r.momentum || 0) >= 1 ? 'positive' : 'negative';
    tr.appendChild(mom);
    tr.appendChild(td((r.farm_steps || []).length + ' steps'));
    tbody.appendChild(tr);
  }
  document.getElementById('board').setAttribute('aria-busy', 'false');
})();

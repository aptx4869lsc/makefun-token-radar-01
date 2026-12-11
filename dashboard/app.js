(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', sort: 'score', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var cats = ['all'];
  DATA.rows.forEach(function (r) { if (cats.indexOf(r.category) < 0) cats.push(r.category); });

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function visible() {
    var q = state.q.toLowerCase();
    return DATA.rows.filter(function (r) {
      return (state.category === 'all' || r.category === state.category) &&
        (!q || (r.name + ' ' + r.address).toLowerCase().indexOf(q) >= 0);
    });
  }

  function sorted(rows) {
    var key = state.sort === 'value' ? 'implied_value_usd' : state.sort === 'tvl' ? 'tvl_usd' : 'score';
    return rows.slice().sort(function (a, b) {
      var d = (a[key] - b[key]) || (a.score - b.score) || String(a.address).localeCompare(String(b.address));
      return d * state.dir;
    });
  }

  function plan(r) {
    if (r.state === 'issued') return ['Watch the secondary market before adding exposure.', 'Size the position to the liquidity you can exit in one session.'];
    if (r.tvl_usd === 0) return ['Nothing to farm yet: watch for the first liquidity event.', 'No position until the record shows real usage.'];
    var steps = ['Track the protocol on-chain before any announcement.', 'Size the position to the liquidity you can exit in one session.'];
    if (r.implied_value_usd > 0) steps.push('Farm the LP side while the implied value is still a claim, not a price.');
    return steps;
  }

  function rowHtml(r, i) {
    var tag = r.state === 'issued'
      ? '<span class="tag warn">issued</span>'
      : '<span class="tag">pre-token</span>';
    return '<tr data-address="' + esc(r.address) + '">' +
      '<td class="rank">' + (i + 1) + '</td>' +
      '<td><span class="name">' + esc(r.name) + '</span><br><small style="color:var(--muted)">' + esc(r.address) + '</small></td>' +
      '<td>' + esc(r.category) + ' ' + tag + '</td>' +
      '<td class="num">' + usd(r.tvl_usd) + '</td>' +
      '<td class="num">' + usd(r.implied_value_usd) + '</td>' +
      '<td class="num">' + r.score.toFixed(2) + '</td>' +
      '</tr>';
  }

  function render() {
    var rows = sorted(visible());
    var head = '<tr><th data-sort="rank">Rank</th><th>Protocol</th><th>Category</th>' +
      '<th class="num" data-sort="tvl">TVL</th><th class="num" data-sort="value">Implied</th>' +
      '<th class="num" data-sort="score">Score</th></tr>';
    var body = rows.length ? rows.map(rowHtml).join('') : '<tr><td colspan="6" class="empty">No protocol matches this filter.</td></tr>';
    app.innerHTML =
      '<h1>Token Radar</h1>' +
      '<p class="sub">Pre-token protocols ranked by implied value if the record stayed as it is. ' +
      'A board's implied value is this entry's own claim, not make.fun's.</p>' +
      '<div class="stats">' +
      '<div class="stat"><b>' + DATA.count + '</b><span>protocols</span></div>' +
      '<div class="stat"><b>' + usd(DATA.total_tvl_usd) + '</b><span>TVL tracked</span></div>' +
      '<div class="stat"><b>' + usd(DATA.total_implied_usd) + '</b><span>implied value</span></div>' +
      '<div class="stat"><b>' + usd(DATA.floor_usd) + '</b><span>floor</span></div>' +
      '</div>' +
      '<div class="bar">' +
      '<input id="q" placeholder="Filter name or address" value="' + esc(state.q) + '">' +
      '<select id="cat">' + cats.map(function (c) {
        return '<option value="' + esc(c) + '"' + (c === state.category ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('') + '</select>' +
      '</div>' +
      '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';

    document.getElementById('q').addEventListener('input', function (e) {
      state.q = e.target.value; render();
    });
    document.getElementById('cat').addEventListener('change', function (e) {
      state.category = e.target.value; render();
    });
    Array.prototype.forEach.call(app.querySelectorAll('th[data-sort]'), function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-sort');
        if (state.sort === k) state.dir = -state.dir;
        else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
        render();
      });
    });
    Array.prototype.forEach.call(app.querySelectorAll('tr[data-address]'), function (tr) {
      tr.addEventListener('click', function () { openDrawer(tr.getAttribute('data-address')); });
    });
  }

  function openDrawer(address) {
    var r = DATA.rows.filter(function (x) { return x.address === address; })[0];
    if (!r) return;
    state.selected = address;
    var d = document.getElementById('drawer');
    if (!d) {
      d = document.createElement('aside');
      d.id = 'drawer';
      d.className = 'drawer';
      document.body.appendChild(d);
    }
    var steps = plan(r);
    d.innerHTML =
      '<button class="close">Close</button>' +
      '<h3>' + esc(r.name) + '</h3>' +
      '<p class="sub">' + esc(r.address) + ' · ' + esc(r.category) + '</p>' +
      '<dl class="kv">' +
      '<dt>State</dt><dd>' + esc(r.state) + '</dd>' +
      '<dt>TVL</dt><dd>' + usd(r.tvl_usd) + '</dd>' +
      '<dt>FDV</dt><dd>' + usd(r.fdv_usd) + '</dd>' +
      '<dt>Implied value</dt><dd>' + usd(r.implied_value_usd) + '</dd>' +
      '<dt>Score</dt><dd>' + r.score.toFixed(2) + ' / 100</dd>' +
      '</dl>' +
      '<div class="plan"><h2>What I would do</h2><ol>' +
      steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol></div>' +
      (r.note ? '<p class="sub">' + esc(r.note) + '</p>' : '');
    d.classList.add('open');
    d.querySelector('.close').addEventListener('click', function () { d.classList.remove('open'); });
  }

  render();
})();

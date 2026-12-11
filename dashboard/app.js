(function () {
  'use strict';
  var DATA = window.RADAR;
  var board = [];
  if (!DATA || !document.getElementById('board')) return;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat('en-US');

  function el(tag, attrs, body) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (body) n.textContent = body;
    return n;
  }

  function card(k, v) {
    var c = el('div', { class: 'card' });
    c.appendChild(el('div', { class: 'k' }, k));
    c.appendChild(el('div', { class: 'v' }, v));
    return c;
  }

  function row(r) {
    var tr = el('tr');
    tr.appendChild(el('td', { class: 'slug' }, r.slug));
    tr.appendChild(el('td', {}, r.name));
    tr.appendChild(el('td', {}, usd.format(r.implied_value_usd)));
    tr.appendChild(el('td', {}, Math.round(r.confidence * 100) + '%'));
    tr.appendChild(el('td', {}, el('span', { class: 'state' }, r.state)));
    tr.appendChild(el('td', { class: 'plan' }, r.farm_plan));
    return tr;
  }

  var main = document.getElementById('board');
  main.setAttribute('aria-busy', 'false');

  var head = el('h1', {}, 'Token Radar');
  main.appendChild(head);
  main.appendChild(el('p', { class: 'sub' }, 'Pre-token protocols ranked by implied value if the record stayed as it is.'));

  var cards = el('div', { class: 'cards' });
  cards.appendChild(card('Protocols', String(DATA.count)));
  cards.appendChild(card('Implied total', usd.format(DATA.total_implied)));
  (DATA.top || []).forEach(function (t) {
    cards.appendChild(card(t.slug, usd.format(t.implied_value_usd)));
  });
  main.appendChild(cards);

  var table = el('table', {});
  var thead = el('thead', {}, el('tr', {}, [
    el('th', {}, 'Slug'),
    el('th', {}, 'Protocol'),
    el('th', {}, 'Implied'),
    el('th', {}, 'Confidence'),
    el('th', {}, 'State'),
    el('th', {}, 'Farm plan')
  ]));
  table.appendChild(thead);
  var tbody = el('tbody', {});
  board.forEach(function (r) { tbody.appendChild(row(r)); });
  table.appendChild(tbody);
  main.appendChild(table);
  main.appendChild(el('p', { class: 'sub' }, 'Static page: no network, no framework, data from /output/data.js.'));
}());

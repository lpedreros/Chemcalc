// The pay page of a lettering order. The address holds either the order's pay token, after the #, or the Stripe
// session that was just paid. Everything shown comes from the lettering-order function, and the page never asks for a
// second payment by itself.
(function () {
  'use strict';

  var ORDER_KEY = 'chemcalc-lettering-order';
  var TRIES = 6, WAIT_MS = 3000, ANSWER_MS = 25000;
  var UNKNOWN_LINK = 'This payment link is not one of ours.';
  var NO_ANSWER = 'We could not load your order. Check your connection and try again.';
  var STILL_CHECKING = 'Your payment is still being checked. You don\'t need to pay again. We will email you.';

  var token = (/^#t=([A-Za-z0-9_-]+)$/.exec(location.hash) || [])[1] || '';
  var session = new URLSearchParams(location.search).get('paid') || '';
  var el = {};
  ['Title', 'Test', 'Note', 'Pieces', 'Sums', 'Refund', 'Pay', 'Again', 'Change', 'Contact'].forEach(function (name) {
    el[name.toLowerCase()] = document.getElementById('lp' + name);
  });

  function show(node, text) {
    node.hidden = false;
    if (text !== undefined) node.textContent = text;
  }
  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function clear() {
    ['test', 'pieces', 'sums', 'refund', 'pay', 'again', 'change', 'contact'].forEach(function (name) { el[name].hidden = true; });
    el.pieces.textContent = '';
    el.sums.textContent = '';
    el.pay.disabled = false;
  }
  function row(label, value, strong) {
    var line = make('div', strong ? 'lp-row lp-row--due' : 'lp-row');
    line.appendChild(make('dt', '', label));
    line.appendChild(make('dd', '', value));
    el.sums.appendChild(line);
    el.sums.hidden = false;
  }

  // One question to the function: its answer, or { status, error } when it refuses or nothing comes back.
  function ask(body) {
    var sb = typeof _sb !== 'undefined' && _sb ? _sb : null;
    if (!sb) return Promise.resolve({ status: 0 });
    var stop = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (stop) stop.abort(); }, ANSWER_MS);
    return sb.functions.invoke('lettering-order', stop ? { body: body, signal: stop.signal } : { body: body }).then(function (res) {
      clearTimeout(timer);
      if (!res.error && res.data) return { data: res.data };
      var response = res.error && res.error.context;
      var status = response && response.status ? response.status : 0;
      if (!status || !response.json) return { status: status };
      return response.json().then(function (out) { return { status: status, error: out && out.error }; }, function () { return { status: status }; });
    }, function () { clearTimeout(timer); return { status: 0 }; });
  }

  // The order kept in this browser is cleared once it is paid.
  function forget(number) {
    try {
      var saved = JSON.parse(localStorage.getItem(ORDER_KEY));
      if (saved && saved.attempt && saved.attempt.number === number) localStorage.removeItem(ORDER_KEY);
    } catch (e) { /* storage is off */ }
  }

  function trouble(text, again) {
    clear();
    el.title.textContent = 'Your lettering order';
    show(el.note, text);
    show(el.again);
    el.again.onclick = again;
  }

  /* ---------- an order that is to be paid ---------- */

  var PART = { deposit: 'Half down', balance: 'The rest of the price', full: 'Due now' };

  function order(data) {
    clear();
    el.title.textContent = 'Order L-' + data.number;
    if (data.test) show(el.test);
    if (data.cancelled) {
      show(el.note, 'This order was cancelled. Questions? Email us.');
      show(el.contact);
      return;
    }
    data.pieces.forEach(function (p) {
      el.pieces.appendChild(make('li', 'lo-piece', p.type + ': ' + p.text.replace(/\n+/g, ' / ') + ', ' + p.size + (data.price ? '' : ', ' + p.price)));
    });
    el.pieces.hidden = false;
    if (data.price) row('Price', data.price);
    if (data.shipping && data.shipping !== '$0.00') row('Shipping and handling', data.shipping);
    if (data.paid) row('Paid', data.paid);

    if (data.checking) {
      show(el.note, STILL_CHECKING);
    } else if (data.due) {
      el.note.hidden = true;
      row(PART[data.due.part] || 'Due now', data.due.now + ' plus sales tax', true);
      show(el.refund);
      show(el.pay, 'Pay ' + data.due.now + ' plus tax');
    } else if (data.left === '$0.00') {
      show(el.note, 'This order is paid. Thank you.');
      forget(data.number);
    } else {
      show(el.note, data.paid && data.fulfill === 'install' ? 'Nothing is due right now. The rest is due when it\'s installed.' : 'Nothing is due right now. We will email you when it is.');
    }
    if (data.fulfill === 'ship' && !data.paid && !data.checking) show(el.change);
  }

  function load() {
    clear();
    show(el.note, 'Loading your order\u2026');
    ask({ action: 'pay_info', token: token }).then(function (res) {
      if (res.data) order(res.data);
      else trouble(res.status === 404 ? UNKNOWN_LINK : NO_ANSWER, load);
    });
  }

  function pay() {
    var label = el.pay.textContent;
    el.pay.disabled = true;
    el.pay.textContent = 'Opening the payment page\u2026';
    el.note.hidden = true;
    function back(text) {
      el.pay.disabled = false;
      el.pay.textContent = label;
      if (text) show(el.note, text);
    }
    ask({ action: 'pay', token: token }).then(function (res) {
      if (res.data && typeof res.data.pay === 'string') {
        location.assign(res.data.pay);
        setTimeout(function () { back(); }, 8000);
      } else if (res.data) {
        load();
      } else {
        back(res.error || 'The payment page did not open. Try again in a minute.');
      }
    });
  }

  /* ---------- coming back from Stripe ---------- */

  function thanks(data) {
    clear();
    el.title.textContent = 'Paid. Thank you.';
    if (data.test) show(el.test);
    if (data.number) row('Order', 'L-' + data.number);
    row('Amount', data.amount);
    row('Sales tax', data.tax);
    row('Total paid', data.total, true);
    show(el.note, data.part === 'deposit' ? 'We will set up the install with you. The rest is due when it\'s installed.'
      : data.fulfill === 'ship' ? 'We check your design before we cut. If something looks off, we contact you first. Then we cut it, prepare it and ship it with application steps.'
        : 'Nothing else is due. We will be in touch about your lettering.');
    forget(data.number);
  }

  function check(tries) {
    if (tries === 1) {
      clear();
      el.title.textContent = 'Checking your payment\u2026';
      el.note.hidden = true;
    }
    ask({ action: 'paid', session: session }).then(function (res) {
      var data = res.data;
      if (data && data.paid) return thanks(data);
      if (res.status === 404) return trouble('We could not find that payment.', function () { check(1); });
      if (!(data && data.checking) && tries < TRIES) return setTimeout(function () { check(tries + 1); }, WAIT_MS);
      if (data) {
        clear();
        el.title.textContent = 'Your lettering order';
        show(el.note, STILL_CHECKING);
      } else {
        trouble('We could not check your payment right now. You don\'t need to pay again.', function () { check(1); });
      }
    });
  }

  el.pay.addEventListener('click', pay);
  window.addEventListener('pageshow', function (e) { if (e.persisted && token) load(); });
  window.addEventListener('hashchange', function () { location.reload(); });
  if (session) check(1);
  else if (token) load();
  else trouble(UNKNOWN_LINK, function () { location.reload(); });
})();

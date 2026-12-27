/* ============================================================
   lettering-orders.js: "Jobs and vinyl", the shop owner's page (lettering-orders.html).

   Only a signed-in account whose app_metadata role is "owner" sees it; the database and the two functions hold the same
   rule. Jobs and vinyl are read from the database with the owner's own sign-in. Everything that touches Trello or sends
   an email goes through the lettering-order function, and a cut file comes from lettering-file, so the page holds no key
   of either.
   ============================================================ */
(function () {
  'use strict';

  var KINDS = { roll: 'Roll added', order: 'Order', cancel: 'Order cancelled', other: 'Used on another job', measured: 'Measured' };
  var ENTERED = ['roll', 'other', 'measured'];   // the kinds of change the owner types in
  var CHANGES_SHOWN = 20;
  var ORDERS_READ = 300;
  var PAYMENTS_READ = 1000;
  var CHECKED_ON_REFRESH = 20;
  var UNFINISHED_AFTER_MS = 2 * 60 * 1000;

  var el = {};
  var owner = false;
  var loading = null;         // the read under way
  var lastRead = 0;
  var board = { ok: false, error: '' };
  var colorNames = null;      // { film: [color names] }, from the function
  var orders = [], colors = [], changes = [];
  var notes = {};             // what went wrong for one order: { text, again }
  var openGroups = {};
  var payments = null;        // payments by order id, or null when the database keeps none
  var halfDownOver = 0;       // from the function: installed jobs over this many dollars can pay half down
  var drafts = {};            // what is typed for one order's money
  var opened = {};            // orders whose payment was opened in Stripe
  var askedOnOpen = false;    // whether this opening of the page has had its question to Stripe

  function make(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]);
    return parent;
  }
  function button(label, cls, run) {
    var b = make('button', 'mp-btn mp-btn--sm ' + (cls || 'mp-btn--outline'), label);
    b.type = 'button';
    b.addEventListener('click', function () { run(b); });
    return b;
  }
  function link(label, href, cls) {
    var a = make('a', cls || 'mp-inline-link', label);
    a.href = href;
    return a;
  }
  function sb() { return typeof _sb !== 'undefined' && _sb ? _sb : null; }
  function when(iso, withYear) {
    var options = { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
    if (withYear) options.year = 'numeric';
    return new Date(iso).toLocaleString('en-US', options);
  }
  function feet(n) { return String(Math.round(Number(n) * 10) / 10); }

  /* ---------- talking to the functions and the database ---------- */
  // The function's own words when it refuses, a plain sentence when it cannot be reached.
  function failure(error) {
    var context = error && error.context;
    var fallback = 'it did not answer. Check the connection';
    if (!context || typeof context.json !== 'function') return Promise.resolve(new Error(fallback));
    return context.json().then(function (body) { return new Error(body && body.error ? body.error : fallback); },
      function () { return new Error(fallback); });
  }
  function invoke(name, body) {
    return sb().functions.invoke(name, { body: body }).then(function (res) {
      if (!res.error) return res.data;
      return failure(res.error).then(function (e) { throw e; });
    });
  }
  function orderAction(body) { return invoke('lettering-order', body); }
  function checked(res) {
    if (res.error) throw new Error(res.error.message);
    return res.data || [];
  }
  function readTables() {
    var client = sb();
    return Promise.all([
      client.from('lettering_orders').select('*').order('created_at', { ascending: false }).limit(ORDERS_READ),
      client.from('lettering_colors').select('film,color,roll_width,feet_left,reorder_point').order('color'),
      client.from('lettering_stock_changes').select('*').order('id', { ascending: false }).limit(CHANGES_SHOWN),
      client.from('lettering_payments').select('id,order_id,part,how,mode,amount,shipping,tax,total,state,refunded,problem,payment_intent,paid_at')
        .order('created_at', { ascending: false }).limit(PAYMENTS_READ)
    ]).then(function (all) {
      orders = checked(all[0]);
      colors = checked(all[1]);
      changes = checked(all[2]);
      // the codes for a table that is not there
      if (all[3].error && /42P01|PGRST205/.test(all[3].error.code || '')) { payments = null; return; }
      var list = checked(all[3]);
      payments = {};
      for (var i = list.length - 1; i >= 0; i--) (payments[list[i].order_id] = payments[list[i].order_id] || []).push(list[i]);
    }).then(readEntered);
  }

  // Reads the board first, which brings the orders up to date with it, then the tables.
  function load() {
    if (!owner) return Promise.resolve();
    if (loading) return loading;
    el.status.textContent = 'Reading the board\u2026';
    loading = orderAction({ action: 'sync' }).then(function (data) {
      board = data.board || { ok: false, error: 'The board could not be read.' };
      colorNames = data.colors || null;
      halfDownOver = data.half_down_over || 0;
    }, function (e) {
      board = { ok: false, error: 'The board could not be read: ' + e.message + '.' };
    }).then(readTables).then(function () {
      lastRead = Date.now();
      showTrouble(board.ok ? '' : board.error);
      render();
      el.status.textContent = 'Read ' + when(new Date().toISOString()) + '.';
      askOnOpen();
    }).catch(function (e) {
      showTrouble('The page could not be read: ' + e.message + '.');
      el.status.textContent = '';
    }).then(function () { loading = null; });
    return loading;
  }

  // Adds every order with a card payment that stands or needs a look, the newest first, up to CHECKED_ON_REFRESH.
  function cardOrders(ids) {
    orders.forEach(function (o) {
      var card = paymentsOf(o).some(function (p) { return p.how === 'stripe' && (stands(p) || p.state === 'check'); });
      if (card && ids.length < CHECKED_ON_REFRESH && ids.indexOf(o.id) < 0) ids.push(o.id);
    });
    return ids;
  }

  // Has each order's payments read from Stripe again. An answer is null where none came.
  function askStripe(ids) {
    return Promise.all(ids.map(function (id) { return orderAction({ action: 'check', order: id }).catch(function () { return null; }); }));
  }

  // Has Stripe asked about the payments that may have been refunded there, then reads the page. All: every order with a
  // card payment that stands; otherwise those whose payment was opened from here.
  function refresh(all) {
    if (!owner) return Promise.resolve();
    var ids = Object.keys(opened);
    if (all) cardOrders(ids);
    if (!ids.length) return load();
    el.status.textContent = 'Reading the board\u2026';
    return askStripe(ids).then(function () { return loading || null; }).then(load);
  }

  // Once for each opening, after the page is drawn: asks Stripe what Refresh asks, then reads the tables and draws what
  // differs. It shows nothing when no answer comes.
  function askOnOpen() {
    if (askedOnOpen) return;
    askedOnOpen = true;
    var ids = cardOrders([]);
    if (ids.length) askStripe(ids).then(function (answers) { if (answers.some(Boolean)) return readQuietly(); });
  }

  function readQuietly() {
    if (loading) return loading.then(readQuietly);
    if (!owner) return null;
    var was = drawn();
    loading = readTables().then(function () {
      // an action under way reads and draws when it ends
      if (owner && !el.lists.querySelector('[aria-busy=true]')) drawChanges(was);
    }, function () {}).then(function () { loading = null; });
    return loading;
  }

  function showTrouble(text) {
    el.trouble.hidden = !text;
    el.troubleText.textContent = text;
  }

  /* ---------- money ---------- */
  var PARTS = { full: 'All of it', deposit: 'Half down', balance: 'The rest', other: 'A part' };
  var HOWS = { stripe: 'by card', cash: 'in cash', check: 'by check', zelle: 'by Zelle', venmo: 'by Venmo', cashapp: 'by Cash App', paypal: 'by PayPal', other: 'another way' };
  var SEND_AS = { deposit: 'half', full: 'all', balance: 'rest' };

  function usd(cents) { return '$' + (Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function paymentsOf(order) { return (payments && payments[order.id]) || []; }
  function stands(p) { return p.state === 'paid' || p.state === 'part refunded'; }
  function unpaid(order) { return !!order.waiting && !order.cancelled_at; }
  // The payment's page in Stripe's dashboard, for a live payment by card.
  function dashboard(p) {
    return p.how === 'stripe' && p.mode === 'live' && p.payment_intent ? 'https://dashboard.stripe.com/payments/' + encodeURIComponent(p.payment_intent) : '';
  }
  function paymentLink(order, p) {
    var a = link('Open payment', dashboard(p));
    a.target = '_blank';
    a.rel = 'noopener';
    // coming back reads this order's payments from Stripe again
    a.addEventListener('click', function () { opened[order.id] = true; });
    return a;
  }

  // What of the customer's money is still held, by card and by other ways, and the card payments to open for it.
  function held(order) {
    var out = { card: 0, other: 0, open: [] };
    paymentsOf(order).forEach(function (p) {
      if (!stands(p) && p.state !== 'check') return;
      var left = Number(p.total) - Number(p.refunded);
      if (p.how !== 'stripe') { out.other += left; return; }
      out.card += left;
      if (left > 0 && dashboard(p)) out.open.push(p);
    });
    return out;
  }
  function noRefund(order) {
    var h = held(order), out = [];
    if (h.card > 0) out.push('This does not refund the ' + usd(h.card) + '. Refund it in Stripe.');
    if (h.other > 0) out.push('This does not refund the ' + usd(h.other) + ' paid another way. Give that back yourself.');
    return out.join(' ');
  }
  function refundLinks(order) { return held(order).open.map(function (p) { return paymentLink(order, p); }); }

  // What the order's own total says, when it is one exact price: the price and the shipping, in cents.
  function exactPrice(order) {
    if (order.price_cents !== null) return [order.price_cents, order.ship_cents || 0];
    var found = /^\$([\d,]+(?:\.\d\d)?) before tax$/.exec((order.totals && order.totals.total) || '');
    if (!found) return null;
    var all = Math.round(Number(found[1].replace(/,/g, '')) * 100);
    var ship = order.fulfill === 'ship' ? Math.round(Number(order.totals.shipping || 0) * 100) : 0;
    return [all - ship, ship];
  }

  // What has been typed for an order stays through a new read of the page.
  function draft(order) {
    if (!drafts[order.id]) drafts[order.id] = {};
    return drafts[order.id];
  }
  function dollarField(order, key, label, value, least, most) {
    var wrap = make('label', 'est-label lo-field');
    var box = make('input', 'est-input');
    box.type = 'number';
    box.inputMode = 'decimal';
    box.step = '0.01';
    box.min = least;
    box.max = most;
    box.required = true;
    box.name = key;
    box.value = draft(order)[key] !== undefined ? draft(order)[key] : value;
    box.addEventListener('input', function () { draft(order)[key] = box.value; });
    add(wrap, make('span', '', label), box);
    return { wrap: wrap, box: box };
  }
  function submitButton(label, name) {
    var b = make('button', 'mp-btn mp-btn--sm mp-btn--outline', label);
    b.type = 'submit';
    b.setAttribute('data-act', name);
    return b;
  }

  function paidItem(order, p) {
    var item = make('li', 'lo-line lo-small');
    var words = [(PARTS[p.part] || p.part) + ' ' + (HOWS[p.how] || p.how) + ': amount ' + usd(p.amount)];
    if (Number(p.shipping)) words.push('shipping ' + usd(p.shipping));
    if (Number(p.tax)) words.push('tax ' + usd(p.tax));
    words.push('total ' + usd(p.total));
    add(item, make('span', '', words.join(', ') + '. ' + when(p.paid_at) + '.'),
      p.mode === 'test' ? make('span', 'lo-flag lo-flag--off', 'TEST PAYMENT') : null,
      Number(p.refunded) > 0 ? make('span', 'lo-flag lo-flag--off', 'Refunded ' + usd(p.refunded)) : null,
      dashboard(p) ? paymentLink(order, p) : null);
    return item;
  }

  function moneyBlock(order) {
    // a database without the payment columns and table shows no money
    if (!payments || order.price_cents === undefined) return null;
    var priced = order.price_cents !== null;
    var price = priced ? Number(order.price_cents) : 0, shipped = order.fulfill === 'ship', shipping = priced ? Number(order.ship_cents || 0) : 0;
    var rows = paymentsOf(order).filter(function (p) { return stands(p) || p.state === 'refunded' || p.state === 'check'; });
    var paid = rows.filter(stands).reduce(function (sum, p) { return sum + Number(p.amount) + Number(p.shipping); }, 0);
    var left = price + shipping - paid;
    var box = make('div', 'lo-money');
    add(box, make('h5', 'lo-money-title', 'Money'), make('p', 'lo-line', priced
      ? 'Price before tax: ' + usd(price) + (shipped ? '. Shipping and handling: ' + usd(shipping) : '')
      : 'No final price yet.'));
    if (rows.length) {
      var list = make('ul', 'lo-paid');
      rows.forEach(function (p) { list.appendChild(paidItem(order, p)); });
      box.appendChild(list);
    }
    if (order.cancelled_at) {
      var warning = noRefund(order);
      if (warning) box.appendChild(add.apply(null, [make('div', 'lo-problem'), make('span', '', warning)].concat(refundLinks(order))));
      return box;
    }
    if (priced) box.appendChild(make('p', 'lo-line lo-left', left > 0 ? 'Left: ' + usd(left) + ' before tax' : 'Paid in full.'));
    if (priced && left <= 0) return box;

    var exact = exactPrice(order);
    var priceForm = make('form', 'lo-price');
    var priceField = dollarField(order, 'price', 'Final price before tax', exact ? exact[0] / 100 : '', '0.01', '100000');
    var shipField = shipped ? dollarField(order, 'shipping', 'Shipping and handling', exact ? exact[1] / 100 : '', '0', '1000') : null;
    var save = submitButton('Save price', 'price');
    add(priceForm, priceField.wrap, shipField && shipField.wrap, save);

    // The price and shipping as typed, in cents, or null.
    function typed() {
      if (!priceField.box.value || !priceField.box.validity.valid) return null;
      if (shipField && (!shipField.box.value || !shipField.box.validity.valid)) return null;
      return [Math.round(Number(priceField.box.value) * 100), shipField ? Math.round(Number(shipField.box.value) * 100) : 0];
    }
    // Saves what is typed when it is not what the order holds, then goes on.
    function withPrice(next) {
      var t = typed();
      if (!t) return Promise.reject(new Error('Type the price in dollars and cents'));
      if (t[0] === order.price_cents && t[1] === Number(order.ship_cents || 0)) return next();
      return orderAction({ action: 'price', order: order.id, price: t[0] / 100, shipping: t[1] / 100 }).then(function (res) {
        if (res && res.error) return res;
        delete draft(order).price;
        delete draft(order).shipping;
        return next();
      });
    }
    priceForm.addEventListener('submit', function (e) {
      e.preventDefault();
      act(order, save, function () { return withPrice(function () { return Promise.resolve({ ok: true }); }); });
    });
    box.appendChild(priceForm);

    var links = make('div', 'lo-actions lo-links');
    function send(control, part, amount) {
      ask('Send ' + String(order.name).trim().split(/\s+/)[0] + ' a payment link for ' + usd(amount) + ' plus tax?', 'It goes by email to ' + order.email + '.', 'Send', function () {
        act(order, control, function () { return withPrice(function () { return orderAction({ action: 'link', order: order.id, part: part }); }); });
      });
    }
    function offers() {
      links.textContent = '';
      if (rows.some(function (p) { return p.state === 'check'; })) {
        links.appendChild(make('p', 'lo-line lo-small', 'A payment needs a look before another link goes out.'));
        return;
      }
      var t = typed();
      if (!t) {
        links.appendChild(make('p', 'lo-line lo-small', 'Type the final price to send a payment link.'));
        return;
      }
      var all = t[0] + t[1];
      if (all <= paid) return;
      var half = order.fulfill === 'install' && !paid && halfDownOver > 0 && all > halfDownOver * 100;
      var choices = half ? [['half', 'Half down: ', Math.ceil(all / 2)], ['all', 'All of it: ', all]] : [[paid ? 'rest' : 'all', 'Send payment link: ', all - paid]];
      // the link that was sent stands while its part is unpaid and the price is as saved
      var sent = order.linked_at && order.due_part && !(order.due_part === 'deposit' && paid) && all === price + shipping ? SEND_AS[order.due_part] : null;
      if (sent === 'all' && paid) sent = 'rest';
      if (sent) links.appendChild(make('p', 'lo-line lo-small lo-sent', 'Link sent, ' + when(order.linked_at)));
      if (half) links.appendChild(make('p', 'lo-line lo-small', 'Send payment link:'));
      choices.forEach(function (c) {
        var b = button(sent === c[0] ? 'Send again' : c[1] + usd(c[2]), sent === c[0] ? '' : 'mp-btn--primary', function (control) { send(control, c[0], c[2]); });
        b.setAttribute('data-act', 'link-' + c[0]);
        links.appendChild(b);
      });
    }
    priceField.box.addEventListener('input', offers);
    if (shipField) shipField.box.addEventListener('input', offers);
    offers();
    box.appendChild(links);

    var other = make('details', 'lo-record');
    other.open = !!draft(order).record;
    other.addEventListener('toggle', function () { draft(order).record = other.open; });
    var amountField = dollarField(order, 'amount', 'Amount, before tax', priced ? left / 100 : '', '0.01', '100000');
    var howLabel = make('label', 'est-label lo-field');
    var how = make('select', 'est-input');
    Object.keys(HOWS).filter(function (key) { return key !== 'stripe'; }).forEach(function (key) {
      var option = make('option', '', { cash: 'Cash', check: 'Check', zelle: 'Zelle', venmo: 'Venmo', cashapp: 'Cash App', paypal: 'PayPal', other: 'Another way' }[key]);
      option.value = key;
      how.appendChild(option);
    });
    how.value = draft(order).how || 'cash';
    how.addEventListener('change', function () { draft(order).how = how.value; });
    add(howLabel, make('span', '', 'How'), how);
    var record = submitButton('Record payment', 'record');
    var recordForm = make('form', 'lo-price');
    add(recordForm, amountField.wrap, howLabel, record);
    recordForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var value = Number(amountField.box.value), way = how.value;
      ask('Record ' + usd(Math.round(value * 100)) + ' paid ' + HOWS[way] + '?', 'For order L-' + order.number + '. It counts as paid from now on.', 'Record', function () {
        act(order, record, function () {
          return withPrice(function () {
            return orderAction({ action: 'record', order: order.id, amount: value, how: way }).then(function (res) {
              delete drafts[order.id];
              return res;
            });
          });
        }, true);
      });
    });
    add(other, make('summary', '', 'Paid another way'), make('p', 'lo-line lo-small', 'Include the sales tax you collected in your own records.'), recordForm);
    box.appendChild(other);
    return box;
  }

  /* ---------- one order ---------- */
  function designLink(design) {
    var bytes = new TextEncoder().encode(JSON.stringify(design)), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return location.origin + '/lettering.html#d=' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // Runs one action on an order, keeps what went wrong beside it with a button that runs it again, and reads anew.
  // Once: an action that must not run twice by itself gets no such button.
  function act(order, control, work, once) {
    control.disabled = true;
    control.setAttribute('aria-busy', 'true');
    delete notes[order.id];
    var again = once ? null : function (b) { act(order, b, work); };
    return work().then(function (result) {
      if (result && result.error) notes[order.id] = { text: result.error, again: again };
    }, function (e) {
      notes[order.id] = { text: e.message.replace(/\.$/, '') + '.', again: again };
    }).then(function () {
      control.disabled = false;
      control.removeAttribute('aria-busy');
      // a read already under way may have started before the change
      return (loading || Promise.resolve()).then(load);
    });
  }

  function fetchFile(piece, name) {
    return invoke('lettering-file', { design: piece.design }).then(function (blob) {
      if (!(blob instanceof Blob) || !blob.size) throw new Error('No file came back');
      var url = URL.createObjectURL(blob);
      var a = make('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
    });
  }

  function pieceItem(order, piece, i) {
    var words = piece.words || {}, d = piece.design || {};
    var item = make('li', 'lo-piece');
    var kind = /print\.pdf$/.test(words.file || '') ? 'Print file' : 'Cut file';
    var sets = Number(d.q) || 1;
    add(item,
      add(make('p', 'lo-line'), make('strong', '', (words.type || 'Piece') + ': '), make('span', 'lo-text', words.text || d.x || '')),
      make('p', 'lo-line lo-small', piece.size + ', capitals ' + piece.capitals + ', ' + sets + (sets > 1 ? ' sets' : ' set') + ', ' + piece.price),
      words.material ? make('p', 'lo-line lo-small', words.material) : null,
      words.colors ? make('p', 'lo-line lo-small', 'Colors: ' + words.colors + '. Font: ' + words.font + (words.note ? '. ' + words.note.charAt(0).toUpperCase() + words.note.slice(1) : '')) : null);
    var open = link('Open design', designLink(d), 'mp-btn mp-btn--sm mp-btn--outline');
    open.target = '_blank';
    open.rel = 'noopener';
    open.setAttribute('aria-label', 'Open design, order L-' + order.number + ' piece ' + (i + 1));
    var file = button(kind, '', function (b) {
      act(order, b, function () { return fetchFile(piece, 'L-' + order.number + ' ' + (i + 1) + ' ' + (words.file || 'piece.pdf')); });
    });
    file.setAttribute('aria-label', kind + ', order L-' + order.number + ' piece ' + (i + 1));
    file.setAttribute('data-act', 'file');
    add(item, add(make('div', 'lo-actions'), open, file));
    return item;
  }

  // What did not happen for an order, each with its button.
  function problems(order) {
    var out = [];
    function problem(text, label, body, name) {
      var row = make('div', 'lo-problem');
      var b = button(label, '', function (control) { act(order, control, function () { return orderAction(body); }); });
      b.setAttribute('data-act', name);
      add(row, make('span', '', text), b);
      out.push(row);
    }
    paymentsOf(order).forEach(function (p) {
      if (p.state !== 'check') return;
      var row = make('div', 'lo-problem');
      var again = button('Check again', '', function (control) { act(order, control, function () { return orderAction({ action: 'check', order: order.id }); }); });
      again.setAttribute('data-act', 'check');
      add(row, make('span', '', (p.mode === 'test' ? 'TEST PAYMENT: ' : '') + usd(p.total) + ' arrived and needs a look: ' + (p.problem || 'it does not fit the order') + '.'),
        dashboard(p) ? paymentLink(order, p) : null, again);
      out.push(row);
    });
    // nothing else happens to an order until it is paid
    if (unpaid(order)) return out;
    var done = !!order.done_at;
    if (order.thanks && order.thanks.state !== 'sent') problem('Email not sent: the thank-you to the customer.', 'Send again', { action: 'resend', order: order.id, what: 'thanks' }, 'thanks');
    if (order.shop && order.shop.state !== 'sent') problem('Email not sent: the order email to you.', 'Send again', { action: 'resend', order: order.id, what: 'shop' }, 'shop');
    (order.files || []).forEach(function (f) {
      if (f.error) problem('Piece ' + f.piece + ' file not made: ' + f.error + '.', 'Try again', { action: 'retry', order: order.id }, 'files');
    });
    if (order.card_state === 'missing' || order.card_state === 'closed') {
      problem('The card was ' + (order.card_state === 'missing' ? 'deleted' : 'closed') + ' in Trello.', 'Make the card again', { action: 'remake', order: order.id }, 'remake');
    } else if (!order.card_id || (order.card_error && !order.card_done)) {
      problem('Not on the board yet' + (order.card_error ? ': ' + order.card_error : '') + '.', 'Try again', { action: 'retry', order: order.id }, 'retry');
    } else if (!done && Date.now() - Date.parse(order.created_at) > UNFINISHED_AFTER_MS) {
      problem('Not finished yet.', 'Try again', { action: 'retry', order: order.id }, 'retry');
    }
    return out;
  }

  function vinylText(order) {
    var lines = order.vinyl || [];
    if (!lines.length) return '';
    var state = order.vinyl_returned_at ? 'put back' : order.vinyl_taken_at ? 'taken off' : 'needed, nothing taken off yet';
    return 'Vinyl ' + state + ': ' + lines.map(function (v) { return v.color + ' (' + v.film + ') ' + feet(v.feet) + ' ft'; }).join(', ') + '.';
  }

  function moveControl(order) {
    if (!board.ok || !order.card_id || order.card_state === 'missing' || order.card_state === 'closed') return null;
    var box = make('div', 'lo-move');
    var id = 'loMove' + order.number;
    var label = make('label', 'est-label', 'Move to');
    label.htmlFor = id;
    var select = make('select', 'est-input');
    select.id = id;
    board.lists.forEach(function (l) {
      var option = make('option', '', l.name);
      option.value = l.id;
      option.selected = l.id === order.card_list;
      select.appendChild(option);
    });
    var go = button('Move', '', function (b) {
      var list = select.value;
      if (list === order.card_list) return;
      act(order, b, function () { return orderAction({ action: 'move', order: order.id, list: list }); });
    });
    go.setAttribute('data-act', 'move');
    go.setAttribute('aria-label', 'Move order L-' + order.number);
    return add(box, label, select, go);
  }

  function jobCard(order) {
    var card = make('article', 'mp-card mp-card--compact lo-job');
    card.id = 'loJob' + order.number;
    var title = make('h4', 'lo-job-title', 'L-' + order.number + ', ' + order.name);
    var flags = make('p', 'lo-flags');
    add(flags, make('span', 'lo-flag', order.kind === 'request' ? 'Price request' : 'Order'),
      order.accepted_at ? make('span', 'lo-flag', 'Accepted') : null,
      unpaid(order) ? make('span', 'lo-flag lo-flag--off', 'Not paid') : null,
      order.origin === 'https://testing.chemcalc.co' ? make('span', 'lo-flag lo-flag--off', 'Test order') : null,
      order.cancelled_at ? make('span', 'lo-flag lo-flag--off', 'Cancelled') : null);
    var meta = [when(order.created_at, true), order.fulfill === 'install' ? 'We install it' : 'Ship it to me'];
    if (order.zip) meta.push('ZIP ' + order.zip);
    if (order.skip_measure) meta.push('Measuring skipped');
    var contact = add(make('p', 'lo-line lo-contact'), link(order.email, 'mailto:' + order.email));
    if (order.phone) add(contact, link(order.phone, 'tel:' + order.phone.replace(/[^0-9+]/g, '')));
    var pieces = make('ol', 'lo-pieces');
    (order.pieces || []).forEach(function (p, i) { pieces.appendChild(pieceItem(order, p, i)); });
    var total = order.totals && order.totals.total;
    var vinyl = vinylText(order);
    add(card, add(make('div', 'lo-job-head'), title, flags), make('p', 'lo-line lo-small', meta.join(', ')), contact, pieces,
      total ? make('p', 'lo-line', 'Total: ' + total) : null,
      vinyl ? make('p', 'lo-line lo-small', vinyl) : null,
      order.message ? make('p', 'lo-line lo-message', 'Message: ' + order.message) : null,
      moneyBlock(order));
    problems(order).forEach(function (row) { card.appendChild(row); });
    var note = notes[order.id];
    if (note) {
      var row = make('div', 'lo-problem');
      row.setAttribute('role', 'alert');
      add(row, make('span', '', note.text), note.again ? button('Try again', '', note.again) : null);
      card.appendChild(row);
    }
    var actions = make('div', 'lo-actions');
    if (order.card_url) {
      var open = link('Open card', order.card_url, 'mp-btn mp-btn--sm mp-btn--outline');
      open.target = '_blank';
      open.rel = 'noopener';
      actions.appendChild(open);
    }
    if (order.kind === 'request' && !order.accepted_at && !order.cancelled_at && !unpaid(order)) {
      var accept = button('Accept order', 'mp-btn--primary', function (b) {
        act(order, b, function () { return orderAction({ action: 'accept', order: order.id }); });
      });
      accept.setAttribute('data-act', 'accept');
      actions.appendChild(accept);
    }
    if (!order.cancelled_at && !unpaid(order)) {
      var cancel = button('Cancel order', '', function (b) {
        var warning = noRefund(order);
        ask('Cancel order L-' + order.number + '?', 'Vinyl taken off for it is put back, and its card moves to the list for cancelled orders.' + (warning ? ' ' + warning : ''), 'Cancel order', function () {
          act(order, b, function () { return orderAction({ action: 'cancel', order: order.id }); });
        }, warning ? refundLinks(order) : []);
      });
      cancel.setAttribute('data-act', 'cancel');
      actions.appendChild(cancel);
    }
    function deleteRow() {
      return sb().from('lettering_orders').delete().eq('id', order.id).select('id').then(function (res) {
        if (!checked(res).length) throw new Error('It was not deleted');
      });
    }
    var remove = button('Delete', '', function (b) {
      var warning = noRefund(order);
      var text = unpaid(order) ? 'It was not paid. Its payment page is closed and it is removed for good.'
        : 'It is removed from this page and the database for good. The card and the vinyl stay as they are.';
      ask('Delete order L-' + order.number + '?', text + (warning ? ' ' + warning : ''), 'Delete', function () {
        act(order, b, function () {
          if (!unpaid(order)) return deleteRow();
          // cancelling first closes a payment page that is open
          return orderAction({ action: 'cancel', order: order.id }).then(function (res) { return res && res.error ? res : deleteRow(); });
        });
      }, warning ? refundLinks(order) : []);
    });
    remove.setAttribute('data-act', 'delete');
    actions.appendChild(remove);
    add(card, moveControl(order), actions);
    return card;
  }

  /* ---------- the jobs, in the board's lists ---------- */
  function groups() {
    var waiting = orders.filter(unpaid), rest = orders.filter(function (o) { return !unpaid(o); });
    var last = waiting.length ? [{ key: 'unpaid', title: 'Not paid yet', folded: true, jobs: waiting }] : [];
    if (!board.ok) return (rest.length ? [{ key: 'all', title: 'All jobs', jobs: rest }] : []).concat(last);
    var out = [{ key: 'none', title: 'Not on the board', jobs: [] }].concat(board.lists.map(function (l) {
      return { key: l.id, title: l.name, folded: l.name === 'Archived', jobs: [] };
    }), [{ key: 'gone', title: 'Card deleted or closed', jobs: [] }, { key: 'other', title: 'Other lists', jobs: [] }]);
    var byKey = {};
    out.forEach(function (g) { byKey[g.key] = g; });
    rest.forEach(function (o) {
      var key = !o.card_id ? 'none' : o.card_state === 'missing' || o.card_state === 'closed' ? 'gone' : o.card_list;
      (byKey[key] || byKey.other).jobs.push(o);
    });
    return out.filter(function (g) { return g.jobs.length; }).concat(last);
  }

  function renderJobs() {
    el.lists.textContent = '';
    if (!orders.length) {
      el.lists.appendChild(make('p', 'lo-line', 'No orders yet.'));
      return;
    }
    groups().forEach(function (g) {
      var body = make('div', 'lo-group-jobs');
      g.jobs.forEach(function (o) { body.appendChild(jobCard(o)); });
      var title = g.title + ' (' + g.jobs.length + ')';
      if (g.folded) {
        var details = make('details', 'lo-group');
        details.open = !!openGroups[g.key];
        details.addEventListener('toggle', function () { openGroups[g.key] = details.open; });
        add(details, add(make('summary', 'lo-group-title'), make('h3', '', title)), body);
        el.lists.appendChild(details);
      } else {
        el.lists.appendChild(add(make('div', 'lo-group'), make('h3', 'lo-group-title', title), body));
      }
    });
  }

  /* ---------- vinyl ---------- */
  function colorKey(film, color) { return film + '|' + color; }

  // Marks each color with no feet left as entered by the owner at some time, or not. None is marked when a read fails.
  function readEntered() {
    var empty = colors.filter(function (c) { return Number(c.feet_left) === 0; });
    return Promise.all(empty.map(function (c) {
      return sb().from('lettering_stock_changes').select('id').eq('film', c.film).eq('color', c.color).in('kind', ENTERED).limit(1).then(checked);
    })).then(function (found) {
      empty.forEach(function (c, i) { c.entered = found[i].length > 0; });
    }, function () {});
  }

  function renderColors() {
    el.colors.textContent = '';
    // a color with no feet left is listed only when the owner has entered something for it, or that is not known
    var shown = colors.filter(function (c) { return Number(c.feet_left) !== 0 || c.entered !== false; });
    if (!shown.length) el.colors.appendChild(make('li', 'lo-line', 'No colors listed yet. Add a roll to list one.'));
    shown.forEach(function (c) {
      var left = Number(c.feet_left), low = left < Number(c.reorder_point);
      var item = make('li', 'lo-color');
      add(item, make('span', 'lo-color-name', c.color + ' (' + c.film + ')'),
        make('strong', '', left < 0 ? feet(-left) + ' ft short' : feet(left) + ' ft left'),
        left >= 0 && low ? make('span', 'lo-flag lo-flag--off', 'Order more') : null);
      el.colors.appendChild(item);
    });
    el.changes.textContent = '';
    if (!changes.length) el.changes.appendChild(make('li', 'lo-line lo-small', 'No changes yet.'));
    changes.forEach(function (c) {
      var what = (KINDS[c.kind] || c.kind) + (c.order_number ? ' L-' + c.order_number : '');
      el.changes.appendChild(make('li', 'lo-line lo-small', when(c.created_at) + ': ' + c.color + ' (' + c.film + '), ' + what + ', '
        + (Number(c.feet) >= 0 ? '+' : '') + feet(c.feet) + ' ft, ' + feet(c.left_after) + ' ft left'));
    });
  }

  // Every film and color a roll can be, and those already listed.
  function choices() {
    var seen = {}, out = [];
    function put(film, color) {
      var key = colorKey(film, color);
      if (seen[key]) return;
      seen[key] = true;
      out.push({ key: key, label: color + ' (' + film + ')' });
    }
    Object.keys(colorNames || {}).forEach(function (film) { colorNames[film].forEach(function (name) { put(film, name); }); });
    colors.forEach(function (c) { put(c.film, c.color); });
    return out.sort(function (a, b) { return a.label.localeCompare(b.label); });
  }

  function renderChoices() {
    var list = choices(), listed = {};
    colors.forEach(function (c) { listed[colorKey(c.film, c.color)] = true; });
    [el.rollColor, el.otherColor, el.setColor].forEach(function (select) {
      var was = select.value;
      select.textContent = '';
      var first = make('option', '', 'Pick a film and color');
      first.value = '';
      select.appendChild(first);
      // feet are only used or measured on a color the table of colors holds
      list.filter(function (c) { return select === el.rollColor || listed[c.key]; }).forEach(function (c) {
        var option = make('option', '', c.label);
        option.value = c.key;
        select.appendChild(option);
      });
      select.value = was;
      if (select.selectedIndex < 0) select.value = '';
    });
  }

  function onStock(form, kind) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, pick = f.namedItem('color').value.split('|');
      var say = form.querySelector('.lo-said'), send = form.querySelector('button[type="submit"]');
      var args = { p_film: Number(pick[0]), p_color: pick[1], p_kind: kind, p_feet: Number(f.namedItem('feet').value) };
      if (f.namedItem('width')) {
        args.p_roll_width = f.namedItem('width').value === '' ? null : Number(f.namedItem('width').value);
        args.p_reorder_point = f.namedItem('reorder').value === '' ? null : Number(f.namedItem('reorder').value);
      }
      send.disabled = true;
      say.textContent = 'Saving\u2026';
      sb().rpc('lettering_stock', args).then(function (res) {
        if (res.error) throw new Error(res.error.message);
        say.textContent = 'Saved: ' + args.p_color + ' (' + args.p_film + ') has ' + feet(res.data.left) + ' ft.';
        form.reset();
        return (loading || Promise.resolve()).then(load);
      }).catch(function (error) {
        say.textContent = 'Not saved: ' + error.message + '. Press the button to try again.';
      }).then(function () { send.disabled = false; });
    });
  }

  function render() {
    renderJobs();
    renderColors();
    renderChoices();
  }

  // What the page is drawn from: each job card, which jobs stand in which group, and the vinyl.
  function drawn() {
    var cards = {};
    orders.forEach(function (o) { cards[o.id] = JSON.stringify([o, paymentsOf(o)]); });
    return { cards: cards, vinyl: JSON.stringify([colors, changes]),
      groups: JSON.stringify(groups().map(function (g) { return [g.key, g.jobs.map(function (o) { return o.id; })]; })) };
  }

  // Draws what differs. A job card that shows the same is not touched, with what is typed or picked in it.
  function drawChanges(was) {
    var now = drawn();
    if (now.vinyl !== was.vinyl) {
      renderColors();
      renderChoices();
    }
    if (now.groups !== was.groups) {
      renderJobs();
      return;
    }
    orders.forEach(function (o) {
      var old = now.cards[o.id] !== was.cards[o.id] && document.getElementById('loJob' + o.number);
      if (!old) return;
      var card = jobCard(o), pick = old.querySelector('.lo-move select'), next = card.querySelector('.lo-move select');
      // a list picked under Move to, not yet moved to
      if (pick && next && pick.value !== JSON.parse(was.cards[o.id])[0].card_list) next.value = pick.value;
      old.replaceWith(card);
    });
  }

  /* ---------- the question before cancelling or deleting ---------- */
  var asked = null;
  function ask(title, text, yes, run, links) {
    asked = { run: run, from: document.activeElement };
    el.askTitle.textContent = title;
    el.askText.textContent = text;
    (links || []).forEach(function (a) { add(el.askText, document.createTextNode(' '), a); });
    el.askYes.textContent = yes;
    el.ask.style.display = 'flex';
    el.askNo.focus();
  }
  function answer(yes) {
    if (!asked) return;
    var was = asked;
    asked = null;
    el.ask.style.display = 'none';
    if (was.from && was.from.focus) was.from.focus();
    if (yes) was.run();
  }

  /* ---------- who sees it ---------- */
  function decide(session) {
    var user = session && session.user;
    var is = !!(user && user.app_metadata && user.app_metadata.role === 'owner');
    el.gate.hidden = is;
    el.page.hidden = !is;
    if (!is) {
      // only the owner's page holds anything of the shop's
      el.gate.textContent = 'This page is for the shop owner.';
      orders = [];
      colors = [];
      changes = [];
      notes = {};
      payments = null;
      drafts = {};
      opened = {};
      answer(false);
      el.lists.textContent = '';
      el.colors.textContent = '';
      el.changes.textContent = '';
      showTrouble('');
    }
    var became = is && !owner;
    owner = is;
    if (became) load();
  }

  function init() {
    ['gate', 'page', 'refresh', 'status', 'trouble', 'troubleText', 'troubleAgain', 'lists', 'colors', 'changes',
      'rollForm', 'otherForm', 'setForm', 'rollColor', 'otherColor', 'setColor', 'ask', 'askTitle', 'askText', 'askYes', 'askNo'].forEach(function (name) {
      el[name] = document.getElementById('lo' + name.charAt(0).toUpperCase() + name.slice(1));
    });
    el.refresh.addEventListener('click', function () { refresh(true); });
    el.troubleAgain.addEventListener('click', function () { load(); });
    onStock(el.rollForm, 'roll');
    onStock(el.otherForm, 'other');
    onStock(el.setForm, 'measured');
    el.askYes.addEventListener('click', function () { answer(true); });
    el.askNo.addEventListener('click', function () { answer(false); });
    el.ask.addEventListener('click', function (e) { if (e.target === el.ask) answer(false); });
    document.addEventListener('keydown', function (e) {
      if (!asked) return;
      if (e.key === 'Escape') { e.preventDefault(); answer(false); }
      // the focus stays in the question
      else if (e.key === 'Tab') {
        e.preventDefault();
        var ring = [el.askNo, el.askYes].concat(Array.prototype.slice.call(el.askText.querySelectorAll('a')));
        var at = ring.indexOf(document.activeElement);
        ring[(at + (e.shiftKey ? ring.length - 1 : 1)) % ring.length].focus();
      }
    });
    // the board is read again when the owner comes back to the page
    function back() { if (owner && !document.hidden && Date.now() - lastRead > 3000) { lastRead = Date.now(); refresh(false); } }
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);

    var client = sb();
    if (!client) {
      el.gate.textContent = 'This page could not load. Reload to try again.';
      return;
    }
    client.auth.getSession().then(function (res) { decide(res && res.data && res.data.session); }, function () { decide(null); });
    client.auth.onAuthStateChange(function (event, session) {
      // outside the sign-in library's own callback, where its calls would wait on each other
      setTimeout(function () { decide(session); }, 0);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

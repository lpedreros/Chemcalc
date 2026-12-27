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
  var CHANGES_SHOWN = 20;
  var ORDERS_READ = 300;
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
      client.from('lettering_stock_changes').select('*').order('id', { ascending: false }).limit(CHANGES_SHOWN)
    ]).then(function (all) {
      orders = checked(all[0]);
      colors = checked(all[1]);
      changes = checked(all[2]);
    });
  }

  // Reads the board first, which brings the orders up to date with it, then the tables.
  function load() {
    if (!owner) return Promise.resolve();
    if (loading) return loading;
    el.status.textContent = 'Reading the board\u2026';
    loading = orderAction({ action: 'sync' }).then(function (data) {
      board = data.board || { ok: false, error: 'The board could not be read.' };
      colorNames = data.colors || null;
    }, function (e) {
      board = { ok: false, error: 'The board could not be read: ' + e.message + '.' };
    }).then(readTables).then(function () {
      lastRead = Date.now();
      showTrouble(board.ok ? '' : board.error);
      render();
      el.status.textContent = 'Read ' + when(new Date().toISOString()) + '.';
    }).catch(function (e) {
      showTrouble('The page could not be read: ' + e.message + '.');
      el.status.textContent = '';
    }).then(function () { loading = null; });
    return loading;
  }

  function showTrouble(text) {
    el.trouble.hidden = !text;
    el.troubleText.textContent = text;
  }

  /* ---------- one order ---------- */
  function designLink(design) {
    var bytes = new TextEncoder().encode(JSON.stringify(design)), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return location.origin + '/lettering.html#d=' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // Runs one action on an order, keeps what went wrong beside it with a button that runs it again, and reads anew.
  function act(order, control, work) {
    control.disabled = true;
    control.setAttribute('aria-busy', 'true');
    delete notes[order.id];
    function again(b) { act(order, b, work); }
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
      order.message ? make('p', 'lo-line lo-message', 'Message: ' + order.message) : null);
    problems(order).forEach(function (row) { card.appendChild(row); });
    var note = notes[order.id];
    if (note) {
      var row = make('div', 'lo-problem');
      row.setAttribute('role', 'alert');
      add(row, make('span', '', note.text), button('Try again', '', note.again));
      card.appendChild(row);
    }
    var actions = make('div', 'lo-actions');
    if (order.card_url) {
      var open = link('Open card', order.card_url, 'mp-btn mp-btn--sm mp-btn--outline');
      open.target = '_blank';
      open.rel = 'noopener';
      actions.appendChild(open);
    }
    if (order.kind === 'request' && !order.accepted_at && !order.cancelled_at) {
      var accept = button('Accept order', 'mp-btn--primary', function (b) {
        act(order, b, function () { return orderAction({ action: 'accept', order: order.id }); });
      });
      accept.setAttribute('data-act', 'accept');
      actions.appendChild(accept);
    }
    if (!order.cancelled_at) {
      var cancel = button('Cancel order', '', function (b) {
        ask('Cancel order L-' + order.number + '?', 'Vinyl taken off for it is put back, and its card moves to the list for cancelled orders.', 'Cancel order', function () {
          act(order, b, function () { return orderAction({ action: 'cancel', order: order.id }); });
        });
      });
      cancel.setAttribute('data-act', 'cancel');
      actions.appendChild(cancel);
    }
    var remove = button('Delete', '', function (b) {
      ask('Delete order L-' + order.number + '?', 'It is removed from this page and the database for good. The card and the vinyl stay as they are.', 'Delete', function () {
        act(order, b, function () {
          return sb().from('lettering_orders').delete().eq('id', order.id).select('id').then(function (res) {
            if (!checked(res).length) throw new Error('It was not deleted');
          });
        });
      });
    });
    remove.setAttribute('data-act', 'delete');
    actions.appendChild(remove);
    add(card, moveControl(order), actions);
    return card;
  }

  /* ---------- the jobs, in the board's lists ---------- */
  function groups() {
    if (!board.ok) return [{ key: 'all', title: 'All jobs', jobs: orders }];
    var out = [{ key: 'none', title: 'Not on the board', jobs: [] }].concat(board.lists.map(function (l) {
      return { key: l.id, title: l.name, folded: l.name === 'Archived', jobs: [] };
    }), [{ key: 'gone', title: 'Card deleted or closed', jobs: [] }, { key: 'other', title: 'Other lists', jobs: [] }]);
    var byKey = {};
    out.forEach(function (g) { byKey[g.key] = g; });
    orders.forEach(function (o) {
      var key = !o.card_id ? 'none' : o.card_state === 'missing' || o.card_state === 'closed' ? 'gone' : o.card_list;
      (byKey[key] || byKey.other).jobs.push(o);
    });
    return out.filter(function (g) { return g.jobs.length; });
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

  function renderColors() {
    el.colors.textContent = '';
    if (!colors.length) el.colors.appendChild(make('li', 'lo-line', 'No colors listed yet. Add a roll to list one.'));
    colors.forEach(function (c) {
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
      // feet are only used or measured on a color that has been listed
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

  /* ---------- the question before cancelling or deleting ---------- */
  var asked = null;
  function ask(title, text, yes, run) {
    asked = { run: run, from: document.activeElement };
    el.askTitle.textContent = title;
    el.askText.textContent = text;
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
    el.refresh.addEventListener('click', function () { load(); });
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
      // the focus stays on the question's two buttons
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === el.askNo ? el.askYes : el.askNo).focus(); }
    });
    // the board is read again when the owner comes back to the page
    function back() { if (owner && !document.hidden && Date.now() - lastRead > 3000) load(); }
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

/* ============================================================
   trello.js — ChemCalc Estimator Trello Integration
   Handles: OAuth token flow, board/list picker (all Trello calls go through the `trello` Edge Function),
            Trello card creation (with a link back to the saved estimate),
            and the client-ready estimate PDF that addToTrello() attaches to the new card (the page's own print layout,
            drawn with html2canvas and cut into Letter pages with jsPDF)
   ============================================================ */

/* -- State --------------------------------------------------- */
var _trelloConnected = false; // the browser never holds the Trello key or token, only whether a connection exists
var _trelloKey   = '';        // only while connecting: the key typed into the box, until the token comes back (then cleared)
var _trelloBoardId   = '';
var _trelloBoardName = '';
var _trelloListId    = '';
var _trelloListName  = '';

var _trelloAuthWindow = null;
var _trelloAuthTimer = null;  // the interval that waits for the Trello popup

/* -- Initialise from saved profile --------------------------
   Called by populateBizInfoModal() in estimate.js with the profile from getProfile().
   ----------------------------------------------------------- */
function trelloInit(profile) {
  if (!profile) return;
  _trelloConnected = profile.trello_connected === true; // computed by the database; the key and token are not readable here
  _trelloKey       = '';
  _trelloBoardId   = profile.trello_board_id   || '';
  _trelloBoardName = profile.trello_board_name || '';
  _trelloListId    = profile.trello_list_id    || '';
  _trelloListName  = profile.trello_list_name  || '';
  _trelloRestoreUI();
}

/* -- Restore UI state when modal opens ------------------------
   Connected shows a plain "Trello is connected" line with a Disconnect button and the board/list picker; the key and
   token are never in the page. Not connected shows the key box (left as typed). */
function _trelloRestoreUI() {
  var connected = _trelloConnected;
  var keyEl = document.getElementById('trelloApiKey');
  if (keyEl && connected) keyEl.value = '';
  _trelloShowConnectedUI(connected);

  if (connected && _trelloBoardId) {
    // Restore saved board/list selection
    _trelloSetBoardOption(_trelloBoardId, _trelloBoardName);
    if (_trelloListId) {
      _trelloSetListOption(_trelloListId, _trelloListName);
    }
  }
}

function _trelloShowConnectedUI(connected) {
  var show = function (id, on) { var el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
  show('trelloConnectRow', !connected);
  show('trelloConnectedRow', connected);
  show('trelloBoardRow', connected);
}

function _trelloSetStatus(msg, isError) {
  var el = document.getElementById('trelloStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = 'trello-status' + (isError ? ' trello-error' : ' trello-ok');
}

/* -- Step 1: Open Trello authorization popup --------------- */
function trelloAuthorize() {
  var keyEl = document.getElementById('trelloApiKey');
  var key = keyEl ? keyEl.value.trim() : '';
  if (!key) {
    _trelloSetStatus('Please enter your Trello API key first.', true);
    return;
  }
  _trelloKey = key;

  var returnUrl = encodeURIComponent(window.location.origin + window.location.pathname);
  var authUrl = 'https://trello.com/1/authorize' +
    '?expiration=never' +
    '&scope=read,write' +
    '&response_type=token' +
    '&key=' + encodeURIComponent(key) +
    '&name=' + encodeURIComponent('ChemCalc Estimator') +
    '&callback_method=fragment' +
    '&return_url=' + returnUrl;

  // Open popup — token will arrive via URL hash on the return page
  var w = 600, h = 700;
  var left = Math.round((screen.width  - w) / 2);
  var top  = Math.round((screen.height - h) / 2);
  if (_trelloAuthTimer) { clearInterval(_trelloAuthTimer); _trelloAuthTimer = null; } // pressing Authorize again starts clean
  _trelloAuthWindow = window.open(
    authUrl,
    'TrelloAuth',
    'width=' + w + ',height=' + h + ',left=' + left + ',top=' + top
  );

  // A blocked popup: nothing to wait for, so no timer and no "Waiting" message
  if (!_trelloAuthWindow || _trelloAuthWindow.closed) {
    _trelloAuthWindow = null;
    _trelloKey = '';
    _trelloSetStatus('Your browser blocked the Trello window. Allow pop-ups for this site, then press Authorize again.', true);
    return;
  }

  // The wait ends on a token, a closed popup, or after 5 minutes
  function stopWaiting(failureMessage) {
    clearInterval(_trelloAuthTimer);
    _trelloAuthTimer = null;
    _trelloAuthWindow = null;
    if (failureMessage) _trelloSetStatus(failureMessage, true);
  }
  var startedAt = Date.now();

  // Poll until the popup navigates back to our domain with #token=...
  _trelloAuthTimer = setInterval(function () {
    var popup = _trelloAuthWindow;
    if (!popup) { stopWaiting(); return; }
    try {
      var hash = popup.location.hash;
      if (hash && hash.indexOf('token=') !== -1) {
        var token = hash.replace('#token=', '').split('&')[0];
        popup.close();
        stopWaiting();
        _trelloOnTokenReceived(token);
        return;
      }
    } catch (e) {
      // Cross-origin — popup is still on trello.com, keep polling
    }
    if (popup.closed) {
      stopWaiting('The Trello window closed before authorization finished. Press Authorize to try again.');
    } else if (Date.now() - startedAt > 5 * 60 * 1000) {
      try { popup.close(); } catch (e) { /* already gone */ }
      stopWaiting('Trello authorization timed out. Press Authorize to try again.');
    }
  }, 500);

  _trelloSetStatus('Waiting for Trello authorization\u2026', false);
}

/* -- Step 2: Token received -------------------------------- */
async function _trelloOnTokenReceived(token) {
  // Hand the key and the new token to the server in one call. It checks them with Trello and stores them for this user;
  // from then on the browser holds neither (they are dropped below).
  _trelloSetStatus('Connecting Trello...', false);
  try {
    await _trelloCall({ action: 'connect', apiKey: _trelloKey, token: token });
  } catch (e) {
    _trelloSetStatus('Could not connect Trello: ' + e.message, true);
    return;
  }
  token = '';
  _trelloKey = '';
  _trelloConnected = true;
  var live = (typeof getProfile === 'function') ? getProfile() : null;
  if (live) live.trello_connected = true; // so reopening the modal still shows it connected
  var keyEl = document.getElementById('trelloApiKey');
  if (keyEl) keyEl.value = '';
  _trelloShowConnectedUI(true);
  _trelloSetStatus('Trello connected! Now select your board and list below.', false);
  trelloLoadBoards();
}

/* -- Server calls -----------------------------------------------
   Every Trello request goes through the `trello` Edge Function (supabase/functions/trello), which looks up the signed-in
   user's own credentials itself. Resolves with the parsed answer; rejects with an Error whose message is safe to show. */
async function _trelloCall(body) {
  if (typeof _sb === 'undefined' || !_sb) throw new Error('not signed in');
  var res = await _sb.functions.invoke('trello', { body: body });
  if (res.error) {
    var detail = null;
    try { detail = await res.error.context.json(); } catch (e) { /* no JSON body: a network or gateway failure */ }
    var err = new Error((detail && detail.error) || res.error.message || 'request failed');
    err.code = detail && detail.code;
    if (err.code === 'not_connected') { // the server says there is no connection (e.g. disconnected in another tab)
      _trelloConnected = false;
      _trelloShowConnectedUI(false);
    }
    throw err;
  }
  return res.data || {};
}

/* -- Step 3: Load boards ----------------------------------- */
function trelloLoadBoards() {
  if (!_trelloConnected) {
    _trelloSetStatus('Authorize Trello first.', true);
    return;
  }
  _trelloSetStatus('Loading your boards\u2026', false);
  _trelloCall({ action: 'boards' })
    .then(function (res) {
      var boards = res.boards || [];
      var sel = document.getElementById('trelloBoardSelect');
      if (!sel) return;
      sel.innerHTML = '<option value="">- Select a board -</option>';
      boards.forEach(function (b) {
        var opt = document.createElement('option');
        opt.value = b.id;
        opt.textContent = b.name;
        if (b.id === _trelloBoardId) opt.selected = true;
        sel.appendChild(opt);
      });
      _trelloSetStatus('Boards loaded. Select a board.', false);
      if (_trelloBoardId) trelloLoadLists();
    })
    .catch(function (err) {
      _trelloSetStatus('Could not load boards: ' + err.message, true);
    });
}

/* -- Step 4: Load lists for selected board ----------------- */
function trelloLoadLists() {
  var sel = document.getElementById('trelloBoardSelect');
  if (!sel || !sel.value) return;
  _trelloBoardId   = sel.value;
  _trelloBoardName = sel.options[sel.selectedIndex].text;

  _trelloCall({ action: 'lists', boardId: _trelloBoardId })
    .then(function (res) {
      var lists = res.lists || [];
      var listSel = document.getElementById('trelloListSelect');
      if (!listSel) return;
      listSel.innerHTML = '<option value="">- Select a list -</option>';
      lists.forEach(function (l) {
        var opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = l.name;
        if (l.id === _trelloListId) opt.selected = true;
        listSel.appendChild(opt);
      });
      _trelloSetStatus('Lists loaded. Select a list.', false);
    })
    .catch(function (err) {
      _trelloSetStatus('Could not load lists: ' + err.message, true);
    });
}

/* -- Helper: set a single board option (restore from profile) */
function _trelloSetBoardOption(id, name) {
  var sel = document.getElementById('trelloBoardSelect');
  if (!sel) return;
  // Check if option already exists (from trelloLoadBoards)
  for (var i = 0; i < sel.options.length; i++) {
    if (sel.options[i].value === id) { sel.selectedIndex = i; return; }
  }
  // Otherwise add a placeholder option
  var opt = document.createElement('option');
  opt.value = id; opt.textContent = name; opt.selected = true;
  sel.appendChild(opt);
}

function _trelloSetListOption(id, name) {
  var sel = document.getElementById('trelloListSelect');
  if (!sel) return;
  for (var i = 0; i < sel.options.length; i++) {
    if (sel.options[i].value === id) { sel.selectedIndex = i; return; }
  }
  var opt = document.createElement('option');
  opt.value = id; opt.textContent = name; opt.selected = true;
  sel.appendChild(opt);
}

/* -- Collect Trello settings from modal (called by saveBusinessInfo) */
function trelloCollectSettings() {
  // Only the board/list choice. The key and token are written by the server when Trello is connected; the database does not
  // let the browser read or write them, so they are never part of a profile save.
  var boardSel = document.getElementById('trelloBoardSelect');
  var listSel  = document.getElementById('trelloListSelect');

  _trelloBoardId   = boardSel ? boardSel.value                              : _trelloBoardId;
  _trelloBoardName = boardSel ? ((boardSel.value && boardSel.options[boardSel.selectedIndex]) ? boardSel.options[boardSel.selectedIndex].text : '') : _trelloBoardName;
  _trelloListId    = listSel  ? listSel.value                               : _trelloListId;
  _trelloListName  = listSel  ? ((listSel.value && listSel.options[listSel.selectedIndex])  ? listSel.options[listSel.selectedIndex].text  : '') : _trelloListName;

  return {
    trello_board_id:  _trelloBoardId,
    trello_board_name: _trelloBoardName,
    trello_list_id:   _trelloListId,
    trello_list_name: _trelloListName
  };
}

/* -- Disconnect Trello ----------------------------------------
   The server clears the six Trello columns on the user's own profile row (the browser may no longer write the key and token)
   and revokes the token at Trello. Only when that succeeds is the page state cleared and the "not connected" look shown.
   A failure leaves everything as it was and says so. */
async function trelloDisconnect() {
  if (!confirm('Disconnect Trello? Your Trello key and token will be removed from your account. You can connect again at any time.')) return;
  var btn = document.getElementById('trelloDisconnectBtn');
  var cleared = { trello_connected: false, trello_board_id: null, trello_board_name: null, trello_list_id: null, trello_list_name: null };
  var revoked = null;
  var user = (typeof getUser === 'function') ? getUser() : null;

  if (user && typeof _sb !== 'undefined' && _sb) {
    _trelloSetStatus('Disconnecting\u2026', false);
    if (btn) btn.disabled = true;
    var failure = '';
    try {
      var res = await _trelloCall({ action: 'disconnect' });
      revoked = res.revoked;
    } catch (e) {
      failure = (e && e.message) || 'network error';
    }
    if (btn) btn.disabled = false;
    if (failure) {
      console.warn('Trello disconnect error:', failure);
      _trelloSetStatus('Couldn\u2019t disconnect Trello (' + failure + '). Please try again.', true);
      return;
    }
    var live = (typeof getProfile === 'function') ? getProfile() : null;
    if (live) Object.assign(live, cleared); // so reopening the modal shows the disconnected state
  }

  _trelloConnected = false;
  _trelloKey = _trelloBoardId = _trelloBoardName = _trelloListId = _trelloListName = '';
  var keyEl = document.getElementById('trelloApiKey');
  if (keyEl) keyEl.value = '';
  var boardSel = document.getElementById('trelloBoardSelect');
  if (boardSel) boardSel.innerHTML = '<option value="">- Select a board -</option>';
  var listSel = document.getElementById('trelloListSelect');
  if (listSel) listSel.innerHTML = '<option value="">- Select a list -</option>';
  _trelloShowConnectedUI(false);
  _trelloSetStatus('Trello disconnected.' + (revoked === false ? ' Trello could not be told to revoke the old access, so you may also remove "ChemCalc Estimator" in your Trello account settings.' : ''), false);
}

/* -- Auto-save the board/list choice ---------------------------
   Fires from the list picker's onchange, once a board AND a list are both chosen, and writes the four board/list columns
   straight to the user's own profile row (the browser may still write these; the key and token are server-only). Changing
   only the board does not save: the old list belongs to the old board, so saving would store a mismatched pair. The board
   change just loads that board's lists ("Select a list."), and the pair is saved when a list is picked. Business > Save
   Business Info still merges trelloCollectSettings() and does the same write, so the two never disagree. */
async function trelloSaveBoardList() {
  var boardSel = document.getElementById('trelloBoardSelect');
  var listSel  = document.getElementById('trelloListSelect');
  var settings = trelloCollectSettings();
  if (!settings.trello_board_id || !settings.trello_list_id) return; // wait for both
  var user = (typeof getUser === 'function') ? getUser() : null;
  if (!(user && typeof _sb !== 'undefined' && _sb)) {
    _trelloSetStatus('Sign in to save your board and list.', true);
    return;
  }

  _trelloSetStatus('Saving board and list\u2026', false);
  if (boardSel) boardSel.disabled = true;
  if (listSel)  listSel.disabled  = true;
  var failure = '';
  try {
    var res = await _sb.from('profiles').update(settings).eq('id', user.id);
    if (res && res.error) failure = res.error.message || 'save failed';
  } catch (e) {
    failure = (e && e.message) || 'network error';
  }
  if (boardSel) boardSel.disabled = false;
  if (listSel)  listSel.disabled  = false;
  var live = (typeof getProfile === 'function') ? getProfile() : null;
  if (failure) {
    console.warn('Trello board/list save error:', failure);
    // Nothing was saved, so fall back to what is saved: Add to Trello reads these four values, and it must not use a choice that
    // never reached the account. The list picker goes back to its placeholder because choosing the same list again fires no
    // change event, so "try again" would otherwise do nothing; picking the list again saves it.
    _trelloBoardId   = (live && live.trello_board_id)   || '';
    _trelloBoardName = (live && live.trello_board_name) || '';
    _trelloListId    = (live && live.trello_list_id)    || '';
    _trelloListName  = (live && live.trello_list_name)  || '';
    if (listSel) listSel.value = '';
    _trelloSetStatus('Couldn\u2019t save board and list (' + failure + '). Choose the list again to retry.', true);
    return;
  }
  if (live) Object.assign(live, settings); // so reopening the modal still shows the saved choice
  _trelloSetStatus('Board and list saved.', false);
}

/* -- Main: Add to Trello ----------------------------------- */
async function addToTrello() {
  if (!_trelloConnected) {
    alert('Please set up your Trello connection in My Business Info first.');
    return;
  }
  if (!_trelloListId) {
    alert('Please select a Trello board and list in My Business Info first.');
    return;
  }

  var statusEl = document.getElementById('trelloSendStatus');
  function setStatus(msg) { if (statusEl) statusEl.textContent = msg; }

  setStatus('Saving estimate\u2026');

  // 0. Auto-save estimate to Supabase to get a shareable UUID
  var estimateUUID = null;
  try {
    if (typeof window.saveCurrentEstimate === 'function' || typeof saveEstimateToSupabase === 'function') {
      // saveCurrentEstimate updates the saved estimate on screen (no duplicate row); the old call is only a fallback
      var saveResult = (typeof window.saveCurrentEstimate === 'function')
        ? await window.saveCurrentEstimate()
        : await saveEstimateToSupabase((typeof collectEstimateData === 'function') ? collectEstimateData() : {});
      if (saveResult && saveResult.data && saveResult.data.id) {
        estimateUUID = saveResult.data.id;
      }
    }
  } catch (e) {
    console.warn('Auto-save for Trello link failed:', e);
  }

  // 2. Build card content
  var data = (typeof collectEstimateData === 'function') ? collectEstimateData() : {};
  var clientName = estimateClientName(data.clientCompany, data.clientFirst, data.clientLast);
  var contactName = [data.clientFirst, data.clientLast].map(function (v) { return String(v || '').trim(); }).filter(Boolean).join(' ');
  var vessel = [data.boatYear, data.boatMake, data.boatModel].filter(Boolean).join(' ');
  var cardName = estimateTitle(data);

  var descLines = [
    '**Estimate:** ' + (data.estimateNumber || ''),
    '**Date:** ' + (data.estimateDate || ''),
    '**Valid Until:** ' + (data.estimateValidUntil || ''),
    '',
    '**Client:** ' + clientName
  ].concat(
    (String(data.clientCompany || '').trim() && contactName) ? ['**Contact:** ' + contactName] : []
  ).concat([
    '**Phone:** ' + (data.clientPhone || ''),
    '**Email:** ' + (data.clientEmail || ''),
    '',
    '**Vessel:** ' + vessel
  ]).concat(
    String(data.boatName || '').trim() ? ['**Boat Name:** ' + String(data.boatName).trim()] : []
  ).concat(
    String(data.boatNumber || '').trim() ? ['**Boat #:** ' + String(data.boatNumber).trim()] : []
  ).concat([
    '**HIN:** ' + (data.boatHIN || ''),
    '',
    '**Total:** ' + (typeof fmtCurrency === 'function' ? fmtCurrency(data.grandTotal) : '$' + (data.grandTotal || 0)),
    '',
    '**Scope of Work:**',
    data.scopeNotes || ''
  ]);

  // Add task summaries
  if (data.tasks && data.tasks.length) {
    data.tasks.forEach(function (t) {
      if (t.name) {
        var hrs = (t.rows || []).reduce(function (s, r) { return s + (r.hours || 0); }, 0);
        descLines.push('- ' + t.name + ' (' + hrs.toFixed(1) + ' hrs)');
      }
    });
  }

  // Add ChemCalc estimate link (with UUID if available)
  var estimateLink = estimateUUID
    ? 'https://chemcalc.co/estimate.html?draft=' + estimateUUID
    : 'https://chemcalc.co/estimate.html';
  descLines.push('');
  descLines.push('[View Estimate on ChemCalc](' + estimateLink + ')');

  var desc = descLines.join('\n');

  // 3. Create Trello card
  setStatus('Creating Trello card\u2026');
  try {
    var cardRes = await _trelloCall({ action: 'card', idList: _trelloListId, name: cardName, desc: desc });
    var card = cardRes.card;

    // Save the new card's id back onto the estimate row, so history.html can show its "in Trello" badge.
    // The card already exists at this point, so a failed write here only logs a warning and never
    // changes the alert below. (Supabase returns errors instead of throwing, hence the .error check.)
    if (estimateUUID && card && card.id) {
      try {
        var linkResult = await _sb.from('estimates').update({
          trello_card_id: card.id,
          trello_synced_at: new Date().toISOString()
        }).eq('id', estimateUUID);
        if (linkResult && linkResult.error) console.warn('Failed to save Trello card id back to estimate:', linkResult.error);
      } catch (e) {
        console.warn('Failed to save Trello card id back to estimate:', e);
      }
    }

    // Attach the client-ready PDF (Summary, or Itemized when that is selected; never the Internal Copy).
    // The card already exists, so a failure here is reported and never creates another card.
    var attachError = '';
    setStatus('Attaching estimate PDF\u2026');
    try {
      if (!card || !card.id) throw new Error('Trello did not return the new card');
      var pdfStyle = (window.currentPrintStyle === 'itemized') ? 'itemized' : 'summary';
      var pdfBlob = await _capturePrintPDF(pdfStyle);
      if (!pdfBlob) throw new Error('the PDF tool did not load');
      var pdfBase64 = await _blobToBase64(pdfBlob);
      if (pdfBase64.length > 2000000) throw new Error('the PDF is too large');
      await _trelloCall({
        action: 'attach',
        idCard: card.id,
        filename: estimateFileName(data, pdfStyle === 'itemized' ? 'Itemized' : ''),
        pdfBase64: pdfBase64
      });
    } catch (e) {
      attachError = (e && e.message) || 'unknown error';
    }

    setStatus('');
    var cardWhere = 'Card added to Trello: "' + _trelloListName + '" on "' + _trelloBoardName + '"';
    if (attachError) {
      alert(cardWhere + ', but the estimate PDF could not be attached (' + attachError + '). Print the estimate to PDF and attach it on the card by hand.');
    } else {
      alert(cardWhere + ', with the estimate PDF attached.');
    }
  } catch (e) {
    setStatus('');
    alert('Failed to create Trello card: ' + e.message);
  }
}

/* -- Blob to base64, in chunks so a large PDF cannot overflow the call stack -- */
async function _blobToBase64(blob) {
  var bytes = new Uint8Array(await blob.arrayBuffer());
  var parts = [];
  for (var i = 0; i < bytes.length; i += 0x8000) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
  }
  return btoa(parts.join(''));
}

/* -- Estimate PDF built from the page's own print layout ----------------------------------------------------------
   _capturePrintPDF draws a copy of the estimate page with the stylesheet's print rules switched on (the live page is
   never touched), cuts the picture into US Letter pages at safe places, and returns the PDF as a Blob. The pure helpers
   below it (_printCssAsScreen, _forbiddenWords, _chooseSafeBreaks, _printSizePlan, _printPdfTitle) hold the decisions
   and are tested in node; the page work is in _capturePrintPDF. */

var _PRINT_PX_W = 720;              // 7.5in, the Letter width less the 0.5in side margins, in CSS px
var _PRINT_PAGE_PX_H = 969.6;       // 10.1in, the Letter height less the 0.45in top and bottom margins, in CSS px
var _PRINT_TARGET_BYTES = 1200000;  // the capture tries to stay at or under this many bytes
var _PRINT_FORBIDDEN_RE = /\b(cost|markup|profit|margin|wholesale|internal)\b/gi;

/* Stylesheet text in which the print rules apply on screen: "@media print" becomes "@media all" and "@media screen" can
   never match, so the cascade is the one the browser uses when printing. */
function _printCssAsScreen(css) {
  return String(css).replace(/@media\s+([^{};*]*)\{/gi, function (all, query) {
    var queries = query.split(',').map(function (q) {
      var t = q.trim();
      if (/^(only\s+)?print\b/i.test(t)) return t.replace(/^(only\s+)?print\b/i, 'all');
      if (/^(only\s+)?screen\b/i.test(t)) return 'not all';
      return t;
    });
    return '@media ' + queries.join(', ') + ' {';
  });
}

/* The whole words that must never appear on a customer PDF, each once, with a little of the text around it. */
function _forbiddenWords(text) {
  var seen = {}, found = [], m;
  _PRINT_FORBIDDEN_RE.lastIndex = 0;
  while ((m = _PRINT_FORBIDDEN_RE.exec(String(text))) !== null) {
    var word = m[1].toLowerCase();
    if (seen[word]) continue;
    seen[word] = true;
    found.push({ word: word, context: String(text).slice(Math.max(0, m.index - 20), m.index + m[0].length + 20).replace(/\s+/g, ' ').trim() });
  }
  return found;
}

/* Where each page starts and ends, in CSS px from the top of the page picture. avoid is a list of [top, bottom] spans that
   must not be cut through (table rows, lines of text, blocks that print keeps together). A cut that would land inside a span
   moves up to the top of that span. A span that starts on or before the top of the page cannot be avoided and is ignored. */
function _chooseSafeBreaks(avoid, totalHeight, pageHeight) {
  var pages = [], start = 0, eps = 0.5;
  while (totalHeight - start > pageHeight + eps) {
    var cut = start + pageHeight, moved = true;
    while (moved) {
      moved = false;
      for (var i = 0; i < avoid.length; i++) {
        var top = avoid[i][0], bottom = avoid[i][1];
        if (top > start + eps && top + eps < cut && cut < bottom - eps) { cut = top; moved = true; }
      }
    }
    pages.push([start, cut]);
    start = cut;
  }
  pages.push([start, totalHeight]);
  return pages;
}

/* Picture scale and JPEG quality to try, best first: quality steps down at each scale, then the scale steps down. */
function _printSizePlan() {
  var plan = [];
  [2, 1.5, 1].forEach(function (scale) {
    [0.85, 0.75, 0.65].forEach(function (quality) { plan.push({ scale: scale, quality: quality }); });
  });
  return plan;
}

/* The PDF's title: the same text the print uses as its file name, with " (Itemized)" for the Itemized layout. */
function _printPdfTitle(data, printStyle) {
  return estimateTitle(data) + (printStyle === 'itemized' ? ' (Itemized)' : '');
}

function _imageAsDataUrl(url) {
  return fetch(url, { mode: 'cors' }).then(function (res) {
    if (!res.ok) throw new Error('the logo could not be loaded');
    return res.blob();
  }).then(function (blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('the logo could not be read')); };
      fr.readAsDataURL(blob);
    });
  });
}

function _waitForImages(doc) {
  var waits = Array.prototype.map.call(doc.images, function (img) {
    if (img.complete || !img.getAttribute('src')) return null;
    return new Promise(function (resolve) {
      img.addEventListener('load', resolve);
      img.addEventListener('error', resolve);
      setTimeout(resolve, 8000);
    });
  }).filter(Boolean);
  return Promise.all(waits);
}

/* html2canvas builds ::before and ::after content from the live page's screen styles. The copy gets its own: the ones
   html2canvas added are removed, and each pseudo-element that the copy's print styles give content becomes a real element. */
function _materializePseudoElements(doc) {
  var view = doc.defaultView, made = [];
  Array.prototype.forEach.call(doc.querySelectorAll('html2canvaspseudoelement'), function (el) { el.parentNode.removeChild(el); });
  Array.prototype.forEach.call(doc.querySelectorAll('.___html2canvas___pseudoelement_before, .___html2canvas___pseudoelement_after'), function (el) {
    el.classList.remove('___html2canvas___pseudoelement_before', '___html2canvas___pseudoelement_after');
  });
  Array.prototype.forEach.call(doc.body.querySelectorAll('*'), function (el) {
    ['before', 'after'].forEach(function (where) {
      var cs = view.getComputedStyle(el, '::' + where), content = cs.content;
      if (!content || content === 'none' || content === 'normal' || content.charAt(0) !== '"' || cs.display === 'none') return;
      made.push({ el: el, where: where, content: content.slice(1, -1).replace(/\\(["\\])/g, '$1'), cs: cs });
    });
  });
  made.forEach(function (m) {
    var span = doc.createElement('span');
    for (var i = 0; i < m.cs.length; i++) span.style.setProperty(m.cs[i], m.cs.getPropertyValue(m.cs[i]), m.cs.getPropertyPriority(m.cs[i]));
    span.textContent = m.content;
    m.el.setAttribute('data-pseudo-' + m.where, '');
    if (m.where === 'before') m.el.insertBefore(span, m.el.firstChild); else m.el.appendChild(span);
  });
  var hide = doc.createElement('style');
  hide.textContent = '[data-pseudo-before]::before, [data-pseudo-after]::after { content: none !important; }';
  doc.head.appendChild(hide);
}

/* Each visible input, select and textarea in the copy becomes a div with the same box, font and text, so the picture
   shows the whole value however the browser would have clipped the control. */
function _flattenFormControls(doc) {
  var view = doc.defaultView;
  var copied = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'textTransform', 'textAlign', 'color', 'backgroundColor',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderRadius',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
    'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor'];
  var jobs = [];
  Array.prototype.forEach.call(doc.querySelectorAll('input, textarea, select'), function (el) {
    var type = (el.type || '').toLowerCase();
    if (/^(hidden|checkbox|radio|button|submit|file|range|color)$/.test(type) || !el.getClientRects().length) return;
    var text = el.value;
    if (el.tagName === 'SELECT') text = el.selectedOptions[0] ? el.selectedOptions[0].text : '';
    var day = type === 'date' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) : null;
    if (day) text = day[2] + '/' + day[3] + '/' + day[1];
    jobs.push({ el: el, rect: el.getBoundingClientRect(), cs: view.getComputedStyle(el), text: text, multiline: el.tagName === 'TEXTAREA' });
  });
  jobs.forEach(function (job) {
    var box = doc.createElement('div'), st = box.style, cs = job.cs;
    copied.forEach(function (prop) { st[prop] = cs[prop]; });
    st.boxSizing = 'border-box';
    st.width = job.rect.width + 'px';
    st.height = job.rect.height + 'px';
    st.flex = 'none';
    st.overflow = 'hidden';
    st.display = 'flex';
    st.alignItems = job.multiline ? 'flex-start' : 'center';
    st.justifyContent = cs.textAlign === 'right' || cs.textAlign === 'end' ? 'flex-end' : (cs.textAlign === 'center' ? 'center' : 'flex-start');
    st.whiteSpace = job.multiline ? 'pre-wrap' : 'nowrap';
    box.textContent = job.text;
    job.el.parentNode.replaceChild(box, job.el);
  });
}

/* Every span of the copy's height that a page cut must not pass through. */
function _collectAvoidSpans(doc, pageHeight) {
  var body = doc.body, view = doc.defaultView, base = body.getBoundingClientRect().top, spans = [];
  function add(top, bottom) { if (bottom - top > 0.5) spans.push([top - base, bottom - base]); }
  // An element that must stay with what follows it is kept with the bottom of the first line of the next element
  function firstLineBottom(box) {
    var walker = doc.createTreeWalker(box, 4 /* NodeFilter.SHOW_TEXT */, null), text;
    while ((text = walker.nextNode())) {
      if (!/\S/.test(text.nodeValue)) continue;
      var line = doc.createRange();
      line.selectNodeContents(text);
      var rects = line.getClientRects();
      if (rects.length) return rects[0].bottom;
    }
    return box.getBoundingClientRect().top + 1;
  }
  Array.prototype.forEach.call(body.querySelectorAll('*'), function (el) {
    var cs = view.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    var r = el.getBoundingClientRect();
    var keepTogether = cs.breakInside === 'avoid' || cs.pageBreakInside === 'avoid';
    if ((keepTogether || el.tagName === 'TR' || el.tagName === 'IMG') && r.height <= pageHeight) add(r.top, r.bottom);
    if (cs.breakAfter === 'avoid' || cs.pageBreakAfter === 'avoid') {
      var next = el.nextElementSibling;
      while (next && !next.getClientRects().length) next = next.nextElementSibling;
      if (next) add(r.top, Math.max(firstLineBottom(next), next.getBoundingClientRect().top + 1));
    }
  });
  var walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */, null);
  var range = doc.createRange(), node;
  while ((node = walker.nextNode())) {
    if (!/\S/.test(node.nodeValue)) continue;
    var parentStyle = view.getComputedStyle(node.parentNode);
    if (parentStyle.display === 'none' || parentStyle.visibility === 'hidden') continue;
    range.selectNodeContents(node);
    Array.prototype.forEach.call(range.getClientRects(), function (r) { add(r.top, r.bottom); });
  }
  return spans;
}

async function _capturePrintPDF(printStyle) {
  if (typeof window.html2canvas === 'undefined' || (typeof window.jspdf === 'undefined' && typeof window.jsPDF === 'undefined')) {
    return null;
  }
  var jsPDF = window.jspdf ? window.jspdf.jsPDF : window.jsPDF;
  var style = (printStyle === 'itemized') ? 'itemized' : 'summary';
  var pro = (typeof window.isPro === 'function') ? window.isPro() : false;

  // The print header and the scope text are filled in the page itself; the copy takes them from there
  if (typeof populatePrintHeader === 'function') populatePrintHeader();
  if (typeof syncAllPrintMirrors === 'function') syncAllPrintMirrors();
  var title = _printPdfTitle(collectEstimateData(), style);

  // The stylesheets, with their print rules switched on. A sheet that cannot be fetched fails the capture.
  var sheetCss = [];
  var sheets = Array.prototype.filter.call(document.querySelectorAll('link[rel~="stylesheet"], style'), function (el) { return el.tagName === 'STYLE' || el.href; });
  for (var i = 0; i < sheets.length; i++) {
    var el = sheets[i], css;
    if (el.tagName === 'STYLE') {
      css = el.textContent;
    } else {
      var res = await fetch(el.href, { mode: 'cors' });
      if (!res.ok) throw new Error('the page styles could not be loaded');
      css = await res.text();
    }
    sheetCss.push({ el: el, css: /@media\s+(only\s+)?(print|screen)\b/i.test(css) ? _printCssAsScreen(css) : null });
  }

  // The Pro logo as a data URL, so it can be drawn without a cross-origin image
  var logoSrc = '';
  var liveLogo = pro ? document.getElementById('printLogoImg') : null;
  if (liveLogo && liveLogo.getAttribute('src')) {
    try { logoSrc = /^data:/i.test(liveLogo.src) ? liveLogo.src : await _imageAsDataUrl(liveLogo.src); } catch (e) { logoSrc = ''; }
  }

  var layout = { width: _PRINT_PX_W, totalHeight: 0, avoid: [] };
  function renderPage(scale) {
    return window.html2canvas(document.body, {
      scale: scale, backgroundColor: '#ffffff', useCORS: true, logging: false,
      windowWidth: _PRINT_PX_W, windowHeight: Math.round(_PRINT_PAGE_PX_H), scrollX: 0, scrollY: 0, x: 0, y: 0,
      ignoreElements: function (el) { return el.tagName === 'SCRIPT' || el.tagName === 'IFRAME'; },
      onclone: async function (doc) {
        // Same stylesheets, print rules on
        var cloneSheets = Array.prototype.filter.call(doc.querySelectorAll('link[rel~="stylesheet"], style'), function (el) { return el.tagName === 'STYLE' || el.href; });
        cloneSheets.forEach(function (el, n) {
          var entry = sheetCss[n];
          if (!entry || !entry.css) { if (el.tagName === 'LINK') el.removeAttribute('media'); return; }
          var st = doc.createElement('style');
          st.textContent = entry.css;
          el.parentNode.replaceChild(st, el);
        });
        // The chosen layout: Summary or Itemized, never the Internal Copy
        var cls = doc.body.classList;
        ['print-summary', 'print-itemized', 'print-internal', 'fmt-summary', 'fmt-itemized', 'fmt-internal', 'pro-user', 'free-user'].forEach(function (c) { cls.remove(c); });
        cls.add('print-' + style, 'fmt-' + style, 'customer-view', pro ? 'pro-user' : 'free-user');
        var internal = doc.getElementById('internalSummary');
        if (internal) internal.classList.add('d-none');
        var logo = doc.getElementById('printLogoImg');
        if (logo) { if (logoSrc) logo.setAttribute('src', logoSrc); else logo.removeAttribute('src'); }
        _materializePseudoElements(doc);
        await _waitForImages(doc);
        if (doc.fonts && doc.fonts.ready) await doc.fonts.ready;

        // Nothing about cost, markup or profit may be on the page that is about to be drawn
        var shown = function (el) { return el.getClientRects().length > 0; };
        var leaks = Array.prototype.filter.call(doc.querySelectorAll('.col-cost, .col-markup, #internalSummary, .internal-summary, .markup-control'), shown);
        if (leaks.length) throw new Error('the cost columns would be on the PDF');
        var values = Array.prototype.filter.call(doc.querySelectorAll('input, textarea, select'), function (el) {
          return shown(el) && !/^(hidden|checkbox|radio|button|submit)$/i.test(el.type || '');
        }).map(function (el) { return el.tagName === 'SELECT' ? (el.selectedOptions[0] ? el.selectedOptions[0].text : '') : el.value; });
        // The standard Terms paragraph says "billed at cost", so it is left out of the text check. A business's own terms are checked.
        var terms = doc.getElementById('legalText');
        var standardTerms = terms && !terms.classList.contains('legal-text--custom') ? terms : null;
        var termsDisplay = standardTerms ? standardTerms.style.display : '';
        if (standardTerms) standardTerms.style.display = 'none';
        var pageText = doc.body.innerText;
        if (standardTerms) standardTerms.style.display = termsDisplay;
        var bad = _forbiddenWords(pageText + '\n' + values.join('\n'));
        if (bad.length) throw new Error('the word "' + bad[0].word + '" is on the page ("' + bad[0].context + '")');

        // Form controls become plain text boxes of the same size, so the picture shows every value whole
        _flattenFormControls(doc);

        layout.width = Math.max(_PRINT_PX_W, Math.ceil(Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth)));
        layout.totalHeight = doc.body.getBoundingClientRect().height;
        layout.avoid = _collectAvoidSpans(doc, _PRINT_PAGE_PX_H * layout.width / _PRINT_PX_W);
      }
    });
  }

  var canvas;
  try {
    canvas = await renderPage(2);
    // A tall estimate can exceed what a browser canvas holds; draw it again smaller
    var fit = Math.min(2, Math.sqrt(16000000 / (layout.width * layout.totalHeight)), 16000 / layout.totalHeight);
    if (fit < 1.99) canvas = await renderPage(fit);
  } finally {
    // html2canvas leaves its hidden copy of the page behind when a capture fails
    Array.prototype.forEach.call(document.querySelectorAll('.html2canvas-container'), function (el) { el.remove(); });
  }
  if (!canvas || !canvas.width || !canvas.height) throw new Error('the page could not be drawn');
  // Content wider than the page is shrunk to the page width, as the browser does when printing
  var shrink = _PRINT_PX_W / layout.width;
  var drawn = canvas.width / layout.width;
  var pages = _chooseSafeBreaks(layout.avoid, layout.totalHeight, _PRINT_PAGE_PX_H / shrink);

  // Smaller pictures until the PDF fits
  var plan = _printSizePlan();
  for (var p = 0; p < plan.length; p++) {
    var factor = Math.min(plan[p].scale * shrink, drawn);   // picture px per page px
    var pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter', compress: true });
    pdf.setProperties({ title: title });
    pages.forEach(function (pg, n) {
      var piece = document.createElement('canvas');
      piece.width = Math.round(layout.width * factor);
      piece.height = Math.max(1, Math.round((pg[1] - pg[0]) * factor));
      var ctx = piece.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, piece.width, piece.height);
      var srcTop = Math.round(pg[0] * drawn);
      ctx.drawImage(canvas, 0, srcTop, canvas.width, Math.max(1, Math.round(pg[1] * drawn) - srcTop), 0, 0, piece.width, piece.height);
      if (n > 0) pdf.addPage('letter', 'portrait');
      pdf.addImage(piece.toDataURL('image/jpeg', plan[p].quality), 'JPEG', 36, 32.4, 540, (pg[1] - pg[0]) * shrink * 0.75);
    });
    var blob = pdf.output('blob');
    if (blob.size <= _PRINT_TARGET_BYTES) return blob;
  }
  throw new Error('the PDF is too large');
}

/* -- Generate formatted PDF blob using jsPDF --------------- */
async function _generateEstimatePDF(printStyle) {
  if (typeof window.jspdf === 'undefined' && typeof window.jsPDF === 'undefined') {
    return null;
  }

  var jsPDF = window.jspdf ? window.jspdf.jsPDF : window.jsPDF;
  var d = (typeof collectEstimateData === 'function') ? collectEstimateData() : {};
  var biz = (typeof loadBusinessInfo === 'function') ? loadBusinessInfo() : null;
  var isPro = (typeof window.isPro === 'function') ? window.isPro() : false;
  var isItemized = isPro && (printStyle === 'itemized');

  var pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  var PW = pdf.internal.pageSize.getWidth();   // 612
  var PH = pdf.internal.pageSize.getHeight();  // 792
  var ML = 36, MR = 36, MT = 36;               // margins
  var CW = PW - ML - MR;                       // content width = 540
  var y = MT;

  // -- Helpers -----------------------------------------------
  function fmt(v) {
    var n = parseFloat(v) || 0;
    return '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function checkPage(needed) {
    if (y + needed > PH - 36) { pdf.addPage(); y = MT; }
  }
  // One line at a time, with a page check before each: a single pdf.text(lines) call cannot break across
  // pages, so any block taller than the space left drew its tail off the bottom edge and lost it.
  function drawParagraph(lines, lineHeight) {
    lines.forEach(function (line) {
      checkPage(lineHeight);
      pdf.text(line, ML, y);
      y += lineHeight;
    });
  }
  function hline(lw, color) {
    pdf.setLineWidth(lw || 0.5);
    pdf.setDrawColor(color || '#cccccc');
    pdf.line(ML, y, ML + CW, y);
  }
  function sectionTitle(title) {
    checkPage(18);
    pdf.setFontSize(7); pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(85, 85, 85);
    pdf.text(title.toUpperCase(), ML, y);
    y += 2;
    hline(0.5, '#dddddd');
    y += 5;
    pdf.setTextColor(17, 17, 17);
  }

  // -- HEADER ------------------------------------------------
  // Left: company name (pro) or ChemCalc brand (free)
  var headerY = y;
  if (isPro && biz && biz.name) {
    pdf.setFontSize(13); pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(17, 17, 17);
    pdf.text(biz.name, ML, headerY + 12);
    var infoY = headerY + 24;
    pdf.setFontSize(8); pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(68, 68, 68);
    if (biz.tagline)  { pdf.text(biz.tagline,  ML, infoY); infoY += 10; }
    if (biz.phone)    { pdf.text(biz.phone,    ML, infoY); infoY += 10; }
    if (biz.email)    { pdf.text(biz.email,    ML, infoY); infoY += 10; }
    if (biz.website)  { pdf.text(biz.website,  ML, infoY); infoY += 10; }
    if (biz.address)  { pdf.text(biz.address,  ML, infoY); infoY += 10; }
  } else {
    pdf.setFontSize(18); pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(17, 17, 17);
    pdf.text('ChemCalc', ML, headerY + 14);
    pdf.setFontSize(8); pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(85, 85, 85);
    pdf.text('MARINE REPAIR ESTIMATOR', ML, headerY + 26);
  }

  // Center: REPAIR ESTIMATE title
  pdf.setFontSize(20); pdf.setFont('helvetica', 'bold');
  pdf.setTextColor(17, 17, 17);
  var titleText = 'REPAIR ESTIMATE';
  var titleW = pdf.getTextWidth(titleText);
  pdf.text(titleText, ML + CW / 2 - titleW / 2, headerY + 14);
  pdf.setFontSize(8); pdf.setFont('helvetica', 'normal');
  pdf.setTextColor(68, 68, 68);
  var metaX = ML + CW / 2;
  var metaY = headerY + 26;
  if (d.estimateNumber) {
    var mw = pdf.getTextWidth('Est #: ' + d.estimateNumber);
    pdf.text('Est #: ' + d.estimateNumber, metaX - mw / 2, metaY); metaY += 10;
  }
  if (d.estimateDate) {
    var mw2 = pdf.getTextWidth('Date: ' + d.estimateDate);
    pdf.text('Date: ' + d.estimateDate, metaX - mw2 / 2, metaY); metaY += 10;
  }
  if (d.estimateValidUntil) {
    var mw3 = pdf.getTextWidth('Valid Until: ' + d.estimateValidUntil);
    pdf.text('Valid Until: ' + d.estimateValidUntil, metaX - mw3 / 2, metaY);
  }

  // Right: chemcalc.co (free) — pro side already done on left
  if (!isPro || !biz || !biz.name) {
    pdf.setFontSize(9); pdf.setFont('helvetica', 'italic');
    pdf.setTextColor(85, 85, 85);
    var urlW = pdf.getTextWidth('chemcalc.co');
    pdf.text('chemcalc.co', ML + CW - urlW, headerY + 14);
  }

  y = Math.max(infoY || (headerY + 50), metaY + 10, headerY + 54);
  pdf.setLineWidth(2); pdf.setDrawColor('#111111');
  pdf.line(ML, y, ML + CW, y);
  y += 10;
  pdf.setTextColor(17, 17, 17);

  // -- ESTIMATE INFO -----------------------------------------
  sectionTitle('Estimate Information');
  var cols4 = CW / 4;
  pdf.setFontSize(7); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(136, 136, 136);
  pdf.text('Estimate #',  ML,              y);
  pdf.text('Date',        ML + cols4,      y);
  pdf.text('Valid Until', ML + cols4 * 2,  y);
  pdf.text('Hourly Rate', ML + cols4 * 3,  y);
  y += 9;
  pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(17, 17, 17);
  pdf.text(d.estimateNumber   || '-', ML,             y);
  pdf.text(d.estimateDate     || '-', ML + cols4,     y);
  pdf.text(d.estimateValidUntil || '-', ML + cols4*2, y);
  pdf.text('$' + (d.hourlyRate || '0') + '/hr', ML + cols4*3, y);
  y += 12;

  // -- CLIENT INFO -------------------------------------------
  sectionTitle('Client Information');
  var clientName = ((d.clientFirst || '') + ' ' + (d.clientLast || '')).trim() || '-';
  var cols2 = CW / 2;
  // Company Name first, as on the page (optional: no company, no line). Wrapped, so a long name stays inside the margins.
  if ((d.clientCompany || '').trim()) {
    pdf.setFontSize(7); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(136, 136, 136);
    pdf.text('Company Name', ML, y);
    y += 9;
    pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(17, 17, 17);
    drawParagraph(pdf.splitTextToSize(d.clientCompany.trim(), CW), 9);
  }
  pdf.setFontSize(7); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(136, 136, 136);
  pdf.text('Name',  ML,         y);
  pdf.text('Phone', ML + cols2, y);
  y += 9;
  pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(17, 17, 17);
  pdf.text(clientName,         ML,         y);
  pdf.text(d.clientPhone || '-', ML + cols2, y);
  y += 9;
  pdf.setFontSize(7); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(136, 136, 136);
  pdf.text('Email', ML, y);
  y += 9;
  pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(17, 17, 17);
  drawParagraph(pdf.splitTextToSize(d.clientEmail || '-', CW), 9);
  y += 3;

  // -- VESSEL INFO -------------------------------------------
  sectionTitle('Vessel Information');
  var vessel = [d.boatYear, d.boatMake, d.boatModel].filter(Boolean).join(' ') || '-';
  var cols3 = CW / 3;
  pdf.setFontSize(7); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(136, 136, 136);
  pdf.text('Vessel',     ML,          y);
  pdf.text('Boat Name',  ML + cols3,  y);
  pdf.text('HIN',        ML + cols3*2, y);
  y += 9;
  pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(17, 17, 17);
  pdf.text(vessel,              ML,           y);
  pdf.text(d.boatName  || '-',  ML + cols3,   y);
  pdf.text(d.boatHIN   || '-',  ML + cols3*2, y);
  y += 14;
  // Boat # (optional: none entered, no lines). Wrapped, so a long value stays inside the margins.
  var boatNumber = String(d.boatNumber || '').trim();
  if (boatNumber) {
    pdf.setFontSize(7); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(136, 136, 136);
    pdf.text('Boat #', ML, y);
    y += 9;
    pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(17, 17, 17);
    drawParagraph(pdf.splitTextToSize(boatNumber, CW), 9);
    y += 5;
  }

  // -- TABLE HELPER ------------------------------------------
  function drawTable(headers, colWidths, rows, subtotalLabel, subtotalVal) {
    checkPage(30);
    // Header row
    var rowH = 14;
    pdf.setFillColor(244, 244, 244);
    pdf.rect(ML, y, CW, rowH, 'F');
    pdf.setFontSize(7); pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(51, 51, 51);
    var cx = ML + 4;
    headers.forEach(function (h, i) {
      pdf.text(h.toUpperCase(), cx, y + 9);
      cx += colWidths[i];
    });
    pdf.setLineWidth(0.5); pdf.setDrawColor('#cccccc');
    pdf.line(ML, y + rowH, ML + CW, y + rowH);
    y += rowH;

    // Data rows
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5);
    pdf.setTextColor(17, 17, 17);
    rows.forEach(function (row) {
      checkPage(14);
      cx = ML + 4;
      row.forEach(function (cell, i) {
        var txt = String(cell || '');
        // Truncate if too wide
        var maxW = colWidths[i] - 6;
        while (pdf.getTextWidth(txt) > maxW && txt.length > 1) txt = txt.slice(0, -1);
        pdf.text(txt, cx, y + 9);
        cx += colWidths[i];
      });
      pdf.setLineWidth(0.3); pdf.setDrawColor('#eeeeee');
      pdf.line(ML, y + 13, ML + CW, y + 13);
      y += 13;
    });

    // Subtotal row
    if (subtotalLabel) {
      checkPage(16);
      pdf.setLineWidth(0.8); pdf.setDrawColor('#cccccc');
      pdf.line(ML, y + 2, ML + CW, y + 2);
      y += 6;
      pdf.setFontSize(8); pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(51, 51, 51);
      pdf.text(subtotalLabel, ML + 4, y + 8);
      pdf.setTextColor(17, 17, 17);
      var svW = pdf.getTextWidth(subtotalVal);
      pdf.text(subtotalVal, ML + CW - svW - 4, y + 8);
      y += 16;
    }
  }

  // -- MATERIALS TABLE ---------------------------------------
  if (isItemized && d.materials && d.materials.some(function(r){ return r.name; })) {
    sectionTitle('Hard Materials & Chemicals');
    var matRows = d.materials
      .filter(function(r){ return r.name; })
      .map(function(r){
        var retail = r.cost * (1 + (r.markup || 0) / 100);
        var total  = retail * (r.qty || 1);
        return [r.name, fmt(retail), String(r.qty || 1), fmt(total)];
      });
    var matSubtotal = d.materials.reduce(function(s, r){
      return s + (r.cost * (1 + (r.markup||0)/100) * (r.qty||1));
    }, 0);
    drawTable(
      ['Item', 'Retail', 'Qty', 'Total'],
      [270, 90, 60, 120],
      matRows,
      'Materials Subtotal', fmt(matSubtotal)
    );
  }

  // -- REPAIR TASKS ------------------------------------------
  if (d.tasks && d.tasks.length) {
    d.tasks.forEach(function (task) {
      if (!task.name && (!task.rows || !task.rows.some(function(r){ return r.name; }))) return;
      checkPage(30);
      // Task name as mini-header
      pdf.setFontSize(10); pdf.setFont('helvetica', 'bold');
      pdf.setTextColor(17, 17, 17);
      pdf.text(task.name || 'Repair Task', ML, y);
      y += 4;
      hline(0.5, '#dddddd');
      y += 5;

      if (isItemized && task.rows && task.rows.some(function(r){ return r.name; })) {
        var rate = hourlyRateOrDefault(d.hourlyRate);
        var taskRows = task.rows
          .filter(function(r){ return r.name; })
          .map(function(r){
            return [r.name, r.hours.toFixed(1) + ' hrs', fmt(r.hours * rate)];
          });
        var taskTotal = task.rows.reduce(function(s, r){ return s + (r.hours * rate); }, 0);
        drawTable(
          ['Task', 'Hours', 'Total'],
          [340, 90, 110],
          taskRows,
          'Labor Subtotal', fmt(taskTotal)
        );
      } else {
        // Summary: just show total hours and cost
        var rate2 = hourlyRateOrDefault(d.hourlyRate);
        var totalHrs = (task.rows || []).reduce(function(s, r){ return s + (r.hours || 0); }, 0);
        pdf.setFontSize(9); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(68, 68, 68);
        pdf.text(totalHrs.toFixed(1) + ' hrs  x  $' + rate2 + '/hr  =  ' + fmt(totalHrs * rate2), ML, y);
        y += 14;
      }

      // Per-task scope note
      if (task.scope) {
        checkPage(16);
        pdf.setFontSize(8); pdf.setFont('helvetica', 'italic'); pdf.setTextColor(85, 85, 85);
        var scopeLines = pdf.splitTextToSize(task.scope, CW);
        drawParagraph(scopeLines, 10);
        y += 4;
      }
      y += 4;
    });
  }

  // -- SCOPE OF WORK -----------------------------------------
  if (isPro && d.scopeNotes) { // scope always shown for pro regardless of print style
    checkPage(51); // the title and at least three lines stay together
    sectionTitle('Scope of Work / Notes');
    pdf.setFontSize(8.5); pdf.setFont('helvetica', 'italic'); pdf.setTextColor(51, 51, 51);
    var scopeLines2 = pdf.splitTextToSize(d.scopeNotes, CW);
    drawParagraph(scopeLines2, 11);
    y += 8;
  }

  // -- SUMMARY -----------------------------------------------
  checkPage(80);
  pdf.setLineWidth(1.5); pdf.setDrawColor('#111111');
  pdf.line(ML, y, ML + CW, y);
  y += 8;
  pdf.setFontSize(8.5); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(17, 17, 17);

  function summaryRow(label, val) {
    checkPage(14);
    pdf.text(label, ML, y);
    var vw = pdf.getTextWidth(val);
    pdf.setFont('helvetica', 'bold');
    pdf.text(val, ML + CW - vw, y);
    pdf.setFont('helvetica', 'normal');
    y += 12;
  }

  if (isItemized) {
    var matTotal  = (d.materials || []).reduce(function(s,r){ return s + r.cost*(1+(r.markup||0)/100)*(r.qty||1); }, 0);
    var laborTotal = (d.tasks || []).reduce(function(s, task){
      var rate = hourlyRateOrDefault(d.hourlyRate);
      return s + (task.rows || []).reduce(function(ts, r){ return ts + (r.hours || 0) * rate; }, 0);
    }, 0);
    if (matTotal  > 0) summaryRow('Materials',      fmt(matTotal));
    if (laborTotal > 0) summaryRow('Labor',           fmt(laborTotal));
    pdf.setLineWidth(0.5); pdf.setDrawColor('#bbbbbb');
    pdf.line(ML, y, ML + CW, y); y += 6;
  } else {
    // Customer summary: per-task lines
    (d.tasks || []).forEach(function(task){
      if (!task.name) return;
      var rate = hourlyRateOrDefault(d.hourlyRate);
      var total = (task.rows || []).reduce(function(s,r){ return s + (r.hours||0)*rate; }, 0);
      summaryRow(task.name, fmt(total));
    });
    pdf.setLineWidth(0.5); pdf.setDrawColor('#bbbbbb');
    pdf.line(ML, y, ML + CW, y); y += 6;
  }

  // Grand total
  pdf.setFontSize(13); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(17, 17, 17);
  pdf.text('ESTIMATE TOTAL', ML, y + 10);
  var gtW = pdf.getTextWidth(fmt(d.grandTotal));
  pdf.setFontSize(14);
  pdf.text(fmt(d.grandTotal), ML + CW - gtW, y + 10);
  y += 22;

  // -- LEGAL -------------------------------------------------
  checkPage(80);
  y += 6;
  pdf.setLineWidth(0.5); pdf.setDrawColor('#dddddd');
  pdf.line(ML, y, ML + CW, y); y += 6;
  pdf.setFontSize(6.5); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(102, 102, 102);
  var legalText = (isPro && biz && biz.customTerms) ? biz.customTerms : 'THIS PROPOSAL INCLUDES THE CONDITIONS NOTED BELOW. Perfect color match is not guaranteed on repairs. This estimate is valid for 10 days from the date of issue. Actual costs may vary based on conditions discovered during the repair process. Any changes to the scope of work require written approval before proceeding. Client is responsible for material costs, which may be billed separately and upfront. A signed estimate constitutes authorization to proceed with the described work. The contractor is not liable for pre-existing damage, hidden defects, or conditions not visible at the time of estimate. For contracts exceeding $1,000, a 50% deposit is required prior to commencement of work (material costs are separate and billed at cost). The remaining balance is due upon completion of work.';
  var legalLines = pdf.splitTextToSize(legalText, CW);
  // Short terms stay on one page with the signature lines; long ones (a business's own text) flow, drawParagraph pages them
  checkPage((legalLines.length <= 12 ? legalLines.length : 4) * 8 + 50);
  drawParagraph(legalLines, 8);
  y += 10;

  // -- SIGNATURE LINES ---------------------------------------
  checkPage(40);
  var sigW = (CW - 40) / 3;
  var sigLabels = ['Client Signature', 'Date', (isPro && biz && biz.name) ? ('Authorized Representative, ' + biz.name) : 'Authorized Representative'];
  var sigX = ML;
  pdf.setLineWidth(0.8); pdf.setDrawColor('#333333');
  sigLabels.forEach(function (lbl, i) {
    var sw = i === 1 ? sigW * 0.6 : sigW;
    pdf.line(sigX, y + 18, sigX + sw - 10, y + 18);
    pdf.setFontSize(6.5); pdf.setFont('helvetica', 'normal'); pdf.setTextColor(102, 102, 102);
    pdf.text(lbl, sigX, y + 26);
    sigX += sw + (i === 1 ? sigW * 0.4 + 10 : 20);
  });
  y += 36;

  // -- FOOTER ------------------------------------------------
  pdf.setFontSize(7); pdf.setFont('helvetica', 'italic'); pdf.setTextColor(170, 170, 170);
  pdf.text('Generated by ChemCalc Marine Repair Estimator  |  chemcalc.co', ML + CW / 2 - 90, PH - 18);

  return pdf.output('blob');
}

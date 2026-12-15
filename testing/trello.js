/* ============================================================
   trello.js — ChemCalc Estimator Trello Integration
   Handles: OAuth token flow, board/list picker (all Trello calls go through the `trello` Edge Function),
            Trello card creation (with a link back to the saved estimate), updating the card an estimate is already on,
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
    err.status = res.error.context && res.error.context.status;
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

/* -- Main: Add to Trello -----------------------------------
   Order (Stage 3): guard on, the choice popup (Itemized and Internal only), save the estimate, collect the data, make the PDF
   on the server, THEN create the card, THEN attach. The PDF is made before the card exists, so a failed render never leaves a
   card behind without the user's say. A second card is never created: if the PDF cannot be made the user is asked, and if the
   attach fails after the card exists the user is told and nothing is retried.
   An estimate that is already on a card asks first: update that card (see _trelloUpdateCard), create a new one, or cancel. */
var _trelloAddBusy = false;   // the in-flight guard: set at the first press, cleared in a finally on every way out
var _trelloAddBtnText = null;

function _trelloAddBusyUI(on) {
  var btn = document.getElementById('addToTrelloBtn');
  if (!btn) return;
  if (on) {
    _trelloAddBtnText = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Adding to Trello…';
  } else {
    btn.disabled = false;
    if (_trelloAddBtnText !== null) btn.innerHTML = _trelloAddBtnText;
    _trelloAddBtnText = null;
  }
}

async function addToTrello() {
  if (_trelloAddBusy) return;   // a second press while one is running does nothing
  _trelloAddBusy = true;
  _trelloAddBusyUI(true);
  try {
    await _addToTrelloRun();
  } catch (e) {
    var st = document.getElementById('trelloSendStatus');
    if (st) st.textContent = '';
    alert('Failed to create Trello card: ' + ((e && e.message) || 'unknown error'));
  } finally {
    _trelloAddBusy = false;
    _trelloAddBusyUI(false);
  }
}

var _logoCatchUpTried = {};   // addresses already tried on this page load (memory only, no browser storage)

/* The amounts on screen, read the way updateSummary() reads them: each repair's Labor Subtotal and data-task-id (in the order
   of data.tasks), the Materials subtotal with markup, and the hourly rate those prices were worked out with. */
function _cardMoney() {
  var cards = document.querySelectorAll('.repair-card');
  return {
    taskIds: Array.prototype.map.call(cards, function (card) { return card.getAttribute('data-task-id'); }),
    taskPrices: Array.prototype.map.call(cards, function (card) {
      var subtotal = document.getElementById('taskSubtotal' + card.getAttribute('data-task-id'));
      return subtotal ? parseCurrency(subtotal.textContent) : 0;
    }),
    materials: parseCurrency(document.getElementById('materialsSubtotal').textContent),
    rate: hourlyRateOrDefault(document.getElementById('hourlyRate').value)
  };
}

async function _addToTrelloRun() {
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

  // 0. The amounts must add up before anything is asked, saved or sent
  var firstData = (typeof collectEstimateData === 'function') ? collectEstimateData() : {};
  var firstProblem = _cardSumProblem(firstData, _cardMoney());
  if (firstProblem) { alert(firstProblem); return; }

  // 1. Which version goes on the card: the view the user is on; Itemized and Internal ask first, Summary does not
  var current = _snapView(window.currentPrintStyle);
  var view = await _pdfAskView(current);
  if (!view) return;   // Cancel: nothing is saved, rendered or created

  setStatus('Saving estimate…');

  // 2. Auto-save estimate to Supabase to get a shareable UUID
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

  // 3. Build card content
  var data = (typeof collectEstimateData === 'function') ? collectEstimateData() : {};
  var cardName = estimateTitle(data);
  var money = _cardMoney();

  // Add ChemCalc estimate link (with UUID if available)
  var estimateLink = estimateUUID
    ? 'https://chemcalc.co/estimate.html?draft=' + estimateUUID
    : 'https://chemcalc.co/estimate.html';

  var desc = _cardDescription(data, money, estimateLink);

  // 3a. Is this estimate already on a card? The user decides what happens before anything is rendered.
  var existing = null, mergedDesc = '', cardNotice = '';
  var linkedId = await _trelloLinkedCard(estimateUUID);
  if (linkedId === null && !confirm('Could not check whether this estimate is already on a Trello card. Create a new card?')) { setStatus(''); return; }
  if (linkedId) {
    setStatus('Checking the Trello card…');
    var state = null;
    try {
      state = await _trelloCall({ action: 'cardState', idCard: linkedId });
    } catch (e) {
      if (!_trelloUpdatesOff(e)) {
        setStatus('');
        alert('Could not check the Trello card this estimate is on (' + e.message + '). Nothing was changed on Trello. The estimate is saved.');
        return;
      }
      console.warn('Trello card updates are not switched on yet:', e.message);
      cardNotice = ' Card updates are not switched on yet; a new card was created.';
    }
    if (state && state.found === false) cardNotice = ' The earlier card was not found on Trello, so this is a new card.';
    if (state && state.found) {
      var choice = await _trelloAskUpdate(state.card);
      if (!choice) { setStatus(''); return; }   // Cancel: the estimate stays saved, Trello is untouched
      if (choice === 'update') {
        existing = state;
        mergedDesc = _cardMerge(state.card.desc, desc);
        if (mergedDesc.length > _CARD_DESC_MAX) {
          setStatus('');
          alert('The Trello card was not changed: its description would be ' + mergedDesc.length + ' characters, and Trello allows ' + _CARD_DESC_MAX +
            '. Nothing was uploaded. The estimate is saved. Shorten the notes on the card, then press Add to Trello again.');
          return;
        }
      }
    }
  }

  // 3b. A logo saved before the copy existed is copied now, once per address per page load (kept in memory only: a failure is not retried
  //     until the page is reloaded). The answer is ignored: a failure changes nothing, the logo-omitted sentence still applies.
  //     logoImportCopy redraws the page header, so the live #printLogoImg holds the copy's address before the snapshot clones the page.
  if (typeof logoCopyNeeded === 'function' && typeof logoImportCopy === 'function') {
    try {
      var logoProfile = (typeof getProfile === 'function') ? getProfile() : null;
      var logoNeed = logoCopyNeeded(logoProfile, Date.now());
      var logoKey = String((logoProfile && logoProfile.biz_logo_url) || '');
      if ((logoNeed === 'make' || logoNeed === 'clear') && !_logoCatchUpTried[logoKey]) {
        _logoCatchUpTried[logoKey] = true;   // marked BEFORE the call
        setStatus('Preparing your logo…');
        await logoImportCopy(15000);
      }
    } catch (e) {
      console.warn('Logo copy before the PDF failed:', e);
    }
  }

  // 4. The PDF, made on the server from a clean copy of the page. Whatever goes wrong, the user decides about the card.
  var pdfBase64 = '', logoNote = '', pdfFailure = '';
  setStatus('Making the PDF… this can take up to a minute');
  try {
    var snap = await _snapBuild(view, data);
    logoNote = snap.logoNote;
    var made = await _pdfRequest(view, snap.html);
    pdfBase64 = made.pdfBase64;
    if (pdfBase64.length > 2000000) throw Object.assign(new Error('the PDF is too large'), { reason: 'the PDF is too large for Trello here' });
  } catch (e) {
    pdfBase64 = '';
    pdfFailure = (e && e.reason) || (e && e.snapshotTooLarge ? 'the estimate page is too large to send' : 'the page could not be prepared');
  }
  if (pdfFailure) {
    setStatus('');
    if (existing) {   // without a new PDF the earlier one stays the current one: change nothing
      alert('The PDF could not be made (' + pdfFailure + '), so the Trello card was not changed. The estimate is saved.');
      return;
    }
    if (!confirm('The PDF could not be made (' + pdfFailure + '). Create the Trello card without it?')) return;   // No: nothing is created, the estimate stays saved
  }

  if (existing) {
    await _trelloUpdateCard(existing, { data: data, view: view, desc: desc, mergedDesc: mergedDesc, pdfBase64: pdfBase64, logoNote: logoNote, estimateId: estimateUUID, setStatus: setStatus });
    return;
  }

  // 5. Create Trello card
  setStatus('Creating Trello card…');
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

    // Attach the PDF made above. The card already exists, so a failure here is reported and never creates another card.
    var attachError = '';
    if (pdfBase64) {
      setStatus('Attaching estimate PDF…');
      try {
        if (!card || !card.id) throw new Error('Trello did not return the new card');
        await _trelloCall({
          action: 'attach',
          idCard: card.id,
          filename: _cardPdfName(estimateFileName(data, _pdfFileLabel(view)), 1),
          pdfBase64: pdfBase64
        });
      } catch (e) {
        attachError = (e && e.message) || 'unknown error';
      }
    }

    setStatus('');
    var cardWhere = 'Card added to Trello: "' + _trelloListName + '" on "' + _trelloBoardName + '"';
    var logoSentence = (pdfBase64 && logoNote) ? ' Your logo could not be included in the PDF (' + logoNote + ').' : '';
    if (!pdfBase64) {
      alert(cardWhere + ', without a PDF.' + cardNotice);
    } else if (attachError) {
      alert(cardWhere + ', but the estimate PDF could not be attached (' + attachError + '). Print the estimate to PDF and attach it on the card by hand.' + logoSentence + cardNotice);
    } else {
      alert(cardWhere + ', with the estimate PDF attached.' + logoSentence + cardNotice);
    }
  } catch (e) {
    setStatus('');
    alert('Failed to create Trello card: ' + e.message);
  }
}

/* -- Updating the card an estimate is already on: pure helpers -----------------------------------------------------
   The card's description and whether its amounts add up; where ChemCalc's own lines sit in a description and how a new block
   replaces them; which PDFs on the card are earlier copies of this estimate and what they are named; what changed since the
   card was last written (read from its description); and the note left on the card.
   Tested in node: tools/verify/trello_card_update.test.mjs. */

var _CARD_DESC_MAX = 16384;   // the longest description the trello function accepts

/* Hours on a task line: two decimals, or one when the second decimal is 0 (8.75, 9.0, 1.3). */
function _cardHours(hours) {
  var text = (Number(hours) || 0).toFixed(2);
  return text.charAt(text.length - 1) === '0' ? text.slice(0, -1) : text;
}

/* The card's description, for a new card and for an update. The DMG Clock app builds bills from this text: keep each
   task's price, the rate and the materials total on their own lines. money: _cardMoney(). A task with no name is listed under
   the name the estimate shows for it, "Repair Task <its id>". */
function _cardDescription(data, money, estimateLink) {
  var contactName = [data.clientFirst, data.clientLast].map(function (v) { return String(v || '').trim(); }).filter(Boolean).join(' ');
  var lines = [
    '**Estimate:** ' + (data.estimateNumber || ''),
    '**Date:** ' + (data.estimateDate || ''),
    '**Valid Until:** ' + (data.estimateValidUntil || ''),
    '',
    '**Client:** ' + estimateClientName(data.clientCompany, data.clientFirst, data.clientLast)
  ].concat(
    (String(data.clientCompany || '').trim() && contactName) ? ['**Contact:** ' + contactName] : []
  ).concat([
    '**Phone:** ' + (data.clientPhone || ''),
    '**Email:** ' + (data.clientEmail || ''),
    '',
    '**Vessel:** ' + [data.boatYear, data.boatMake, data.boatModel].filter(Boolean).join(' ')
  ]).concat(
    String(data.boatName || '').trim() ? ['**Boat Name:** ' + String(data.boatName).trim()] : []
  ).concat(
    String(data.boatNumber || '').trim() ? ['**Boat #:** ' + String(data.boatNumber).trim()] : []
  ).concat([
    '**HIN:** ' + (data.boatHIN || ''),
    '',
    '**Total:** ' + fmtCurrency(data.grandTotal),
    '**Rate:** ' + fmtCurrency(money.rate) + '/hr',
    '**Materials:** ' + fmtCurrency(money.materials),
    '',
    '**Scope of Work:**',
    data.scopeNotes || ''
  ]);
  (data.tasks || []).forEach(function (t, i) {
    var hrs = (t.rows || []).reduce(function (s, r) { return s + (r.hours || 0); }, 0);
    var name = t.name || 'Repair Task ' + (money.taskIds ? money.taskIds[i] : i + 1);
    lines.push('- ' + name + ' (' + _cardHours(hrs) + ' hrs): ' + fmtCurrency(money.taskPrices[i]));
  });
  lines.push('');
  lines.push('[View Estimate on ChemCalc](' + estimateLink + ')');
  return lines.join('\n');
}

/* '' when the task prices plus the materials total equal the estimate total to the cent; otherwise the message. */
function _cardSumProblem(data, money) {
  function cents(v) { return Math.round((v || 0) * 100); }
  var listed = 0;
  (data.tasks || []).forEach(function (t, i) { listed += cents(money.taskPrices[i]); });
  var difference = cents(data.grandTotal) - listed - cents(money.materials);
  if (difference === 0) return '';
  return 'Nothing was saved or sent to Trello: the amounts on the card would not add up.\n' +
    '\nTask prices: ' + fmtCurrency(listed / 100) +
    '\nMaterials: ' + fmtCurrency(money.materials) +
    '\nEstimate total: ' + fmtCurrency(data.grandTotal) +
    '\nDifference: ' + fmtCurrency(Math.abs(difference) / 100) +
    '\n\nFix the estimate, then press Add to Trello again.';
}

/* Who the update comment names: the name the page greets the user with, else the business name, else nobody. */
function _cardWho(profile) {
  var first = String((profile && profile.full_name) || '').trim().split(/\s+/)[0];
  return first || String((profile && profile.biz_name) || '').trim();
}

/* ChemCalc's own lines in a card description: from the first line that starts "**Estimate:** " through the first line after it
   that starts "[View Estimate on ChemCalc](". {start, end} (end is before that line's line break), or null. */
function _cardSpan(desc) {
  var text = String(desc == null ? '' : desc);
  var from = /(^|\n)\*\*Estimate:\*\* /.exec(text);
  if (!from) return null;
  var start = from.index + from[1].length;
  var last = /\n\[View Estimate on ChemCalc\]\([^\n]*/.exec(text.slice(start));
  if (!last) return null;
  var end = start + last.index + last[0].length;
  if (text.charAt(end - 1) === '\r') end--;
  return { start: start, end: end };
}

/* The description to write on an existing card: the new block in place of ChemCalc's own lines, everything above and below
   untouched; with no such lines, the new block first, a blank line, then the whole old description. */
function _cardMerge(oldDesc, block) {
  var old = String(oldDesc == null ? '' : oldDesc), span = _cardSpan(old);
  if (span) return old.slice(0, span.start) + block + old.slice(span.end);
  return old === '' ? block : block + '\n\n' + old;
}

/* A PDF name with its version: "Ada - EST-1.pdf" -> "Ada - EST-1 V2.pdf". */
function _cardPdfName(fileName, version) {
  return String(fileName).replace(/\.pdf$/i, ' V' + version + '.pdf');
}

/* "2:41 PM" in the user's own time zone, with plain spaces so it stays readable when copied. */
function _cardTime(date) {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/[\u00a0\u202f]/g, ' ');
}

/* attachments: [{id, name, date}] from cardState. ownNames: the file names this estimate would be sent under (plain, Itemized,
   Internal). A PDF is this estimate's when its name, without a " V<n>", is one of those, or ends with the estimate number
   (alone, or followed by " (Itemized)" or " (Internal)"). Returns the plain-named ones with the names they are renamed to (oldest
   gets the lowest number, after the highest version already there), the number of the copy about to be uploaded, and the names
   of this estimate's earlier PDFs by version. */
function _cardVersionPlan(attachments, estimateNumber, ownNames) {
  var number = String(estimateNumber || '').trim();
  var numberRe = number ? new RegExp('(^|[^A-Za-z0-9])' + number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?: \\((?:Itemized|Internal)\\))?\\.pdf$') : null;
  var versionRe = / V(\d+)\.pdf$/i, highest = 0, plain = [], earlier = [];
  (attachments || []).forEach(function (a) {
    var name = String((a && a.name) || '');
    if (!/\.pdf$/i.test(name)) return;
    var v = versionRe.exec(name);
    var unversioned = v ? name.replace(versionRe, '.pdf') : name;
    if (!((numberRe && numberRe.test(unversioned)) || (ownNames || []).indexOf(unversioned) !== -1)) return;
    if (v) { highest = Math.max(highest, parseInt(v[1], 10)); earlier.push({ name: name, version: parseInt(v[1], 10) }); }
    else plain.push(a);
  });
  plain.sort(function (x, y) { return String(x.date || '').localeCompare(String(y.date || '')); });
  var renames = plain.map(function (a, i) {
    return { id: a.id, from: a.name, to: _cardPdfName(a.name, highest + 1 + i) };
  });
  renames.forEach(function (r, i) { earlier.push({ name: r.to, version: highest + 1 + i }); });
  earlier.sort(function (x, y) { return x.version - y.version; });
  return { renames: renames, version: highest + renames.length + 1, previous: earlier.map(function (e) { return e.name; }) };
}

function _cardDescParse(desc) {
  var lines = String(desc || '').replace(/\r/g, '').split('\n').map(function (l) { return l.replace(/\s+$/, ''); });
  var fields = {}, start = -1;
  for (var i = 0; i < lines.length; i++) {
    if (lines[i] === '**Scope of Work:**') { start = i + 1; break; }
    var f = /^\*\*([^*]+):\*\*(.*)$/.exec(lines[i]);
    if (f) fields[f[1]] = f[2].trim();
  }
  var body = start === -1 ? [] : lines.slice(start), tasks = [], m;
  while (body.length && (body[body.length - 1] === '' || /^\[View Estimate on ChemCalc\]/.test(body[body.length - 1]))) body.pop();
  // task lines: "- Name (x hrs): $price"; cards written before the price was added have no ": $price"
  while (body.length && (m = /^- (.*) \((-?\d+(?:\.\d+)?) hrs\)(?:: (\$-?[\d,]+\.\d\d))?$/.exec(body[body.length - 1]))) { tasks.unshift({ name: m[1], hours: m[2], price: m[3] || '' }); body.pop(); }
  return { known: start !== -1 && Object.prototype.hasOwnProperty.call(fields, 'Total'), fields: fields, scope: body.join('\n').trim(), tasks: tasks };
}

/* Hours as written on a card: equal, or the same to the one decimal that earlier cards were written with. */
function _cardSameHours(was, now) {
  var decimals = (String(was).split('.')[1] || '').length;
  return Number(was) === Number(now) || (decimals <= 1 && Math.abs(Number(was) - Number(now)) <= 0.05 + 1e-9);
}

/* One line per difference between ChemCalc's lines on the card as they were and as they are about to be. */
function _cardChanges(oldDesc, newDesc) {
  var a = _cardDescParse(oldDesc), b = _cardDescParse(newDesc), out = [];
  if (!a.known) return ['The card’s earlier description could not be read, so the changes are not listed.'];
  function field(key, label) {
    var x = a.fields[key] || '', y = b.fields[key] || '';
    if (x !== y) out.push(label + ': ' + (x || '(blank)') + ' → ' + (y || '(blank)'));
  }
  field('Total', 'Total');
  // a card written before these lines existed has no old rate or materials figure to compare
  ['Rate', 'Materials'].forEach(function (key) { if (Object.prototype.hasOwnProperty.call(a.fields, key)) field(key, key); });
  // tasks are matched by name; two with the same name are matched in the order listed
  var before = a.tasks.slice();
  b.tasks.forEach(function (t) {
    for (var i = 0; i < before.length; i++) {
      if (before[i].name === t.name) {
        if (!_cardSameHours(before[i].hours, t.hours)) out.push('Task hours: ' + t.name + ' ' + before[i].hours + ' → ' + t.hours);
        if (before[i].price && t.price && before[i].price !== t.price) out.push('Task price: ' + t.name + ' ' + before[i].price + ' → ' + t.price);
        before.splice(i, 1);
        return;
      }
    }
    out.push('Task added: ' + t.name + ' (' + t.hours + ' hrs)');
  });
  before.forEach(function (t) { out.push('Task removed: ' + t.name + ' (' + t.hours + ' hrs)'); });
  if (a.scope !== b.scope) out.push('Scope of work changed');
  [['Estimate', 'Estimate number'], ['Client', 'Client'], ['Contact', 'Contact'], ['Phone', 'Phone'], ['Email', 'Email'], ['Vessel', 'Vessel'],
    ['Boat Name', 'Boat name'], ['Boat #', 'Boat #'], ['HIN', 'HIN'], ['Date', 'Estimate date'], ['Valid Until', 'Valid until']]
    .forEach(function (p) { field(p[0], p[1]); });
  return out;
}

function _cardComment(dateText, timeText, who, version, fileName, previousNames, changes) {
  var head = 'Estimate updated ' + dateText + ' at ' + timeText + (who ? ' by ' + who : '') + ' (version ' + version + ').\nUse for final billing: ' + fileName +
    '. Previous version(s): ' + (previousNames.length ? previousNames.join('; ') : 'none') + '. Changes since the last version:';
  var lines = changes.length ? changes.map(function (c) { return '- ' + c; }) : ['No changes found in the totals, tasks or details; the PDF was resent.'];
  return [head].concat(lines).join('\n').slice(0, 16384);
}

/* The Edge Function that is deployed does not know the card actions yet (it answers 400 "Unknown action."). */
function _trelloUpdatesOff(err) {
  return !!err && err.status === 400 && /unknown action|cardState|versionAttachment|updateCard|\bcomment action/i.test(String(err.message || ''));
}

/* -- Updating the card: the calls ---------------------------------- */

/* The id of the card this saved estimate is on: '' when it is on none, null when that could not be read. */
async function _trelloLinkedCard(estimateId) {
  if (!estimateId || typeof _sb === 'undefined' || !_sb) return '';
  try {
    var res = await _sb.from('estimates').select('trello_card_id').eq('id', estimateId);
    if (res && res.error) { console.warn('Could not read the Trello card id:', res.error); return null; }
    var row = res && res.data && (Array.isArray(res.data) ? res.data[0] : res.data);
    return (row && row.trello_card_id) || '';
  } catch (e) {
    console.warn('Could not read the Trello card id:', e);
    return null;
  }
}

/* The same popup as the version question. Resolves 'update', 'new' or null (Cancel). */
function _trelloAskUpdate(card) {
  return _trelloAsk({
    title: 'This estimate is already on Trello',
    sub: 'This estimate is already on Trello: ' + card.name,
    choices: [
      { value: 'update', label: card.closed ? 'Update the archived card (it stays archived)' : 'Update that card with a new version' },
      { value: 'new', label: 'Create a new card' }
    ]
  });
}

/* Upload the new PDF, rename the earlier plain-named ones, rewrite ChemCalc's lines on the card, leave a note. It never creates a
   card and never renames it. A failure before the upload leaves the card as it was; after the upload, each failure is only reported. */
async function _trelloUpdateCard(state, o) {
  var card = state.card, plainName = estimateFileName(o.data, _pdfFileLabel(o.view));
  var own = ['', 'Itemized', 'Internal'].map(function (s) { return estimateFileName(o.data, s); });
  var plan = _cardVersionPlan(state.attachments, o.data.estimateNumber, own);
  var fileName = _cardPdfName(plainName, plan.version);
  var renamed = [], previous = plan.previous.slice(), extra = [];
  var renamedSentence = function () { return renamed.length ? ' The earlier PDF is now named ' + renamed.join('; ') + '.' : ''; };

  o.setStatus('Attaching estimate PDF…');
  try {
    await _trelloCall({ action: 'attach', idCard: card.id, filename: fileName, pdfBase64: o.pdfBase64 });
  } catch (e) {
    o.setStatus('');
    alert('The new estimate PDF could not be attached to "' + card.name + '" (' + e.message + '). Nothing on the card was changed. Print the estimate to PDF and attach it on the card by hand.');
    return;
  }

  for (var i = 0; i < plan.renames.length; i++) {
    var r = plan.renames[i];
    o.setStatus('Renaming the earlier PDF…');
    try {
      var out = await _trelloCall({ action: 'versionAttachment', idCard: card.id, idAttachment: r.id, newName: r.to });
      renamed.push(r.to);
      if (out.originalRemoved === false) extra.push('A copy is named ' + r.to + ', but the original "' + r.from + '" could not be removed.');
    } catch (e) {
      previous[previous.indexOf(r.to)] = r.from;
      extra.push('The earlier PDF "' + r.from + '" could not be renamed (' + e.message + '); rename it to "' + r.to + '" by hand.');
    }
  }

  o.setStatus('Updating the Trello card…');
  try {
    await _trelloCall({ action: 'updateCard', idCard: card.id, name: card.name, desc: o.mergedDesc });
  } catch (e) {
    extra.push('The card’s description could not be updated (' + e.message + ').');
  }
  try {
    var now = new Date();
    var today = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    var who = _cardWho((typeof getProfile === 'function') ? getProfile() : null);
    var span = _cardSpan(card.desc), oldBlock = span ? String(card.desc).slice(span.start, span.end) : '';
    await _trelloCall({ action: 'comment', idCard: card.id, text: _cardComment(today, _cardTime(now), who, plan.version, fileName, previous, _cardChanges(oldBlock, o.desc)) });
  } catch (e) {
    extra.push('The note listing the changes could not be added (' + e.message + ').');
  }
  try {
    var synced = await _sb.from('estimates').update({ trello_synced_at: new Date().toISOString() }).eq('id', o.estimateId);
    if (synced && synced.error) console.warn('Failed to save the Trello sync time:', synced.error);
  } catch (e) {
    console.warn('Failed to save the Trello sync time:', e);
  }

  o.setStatus('');
  alert('Trello card updated: "' + card.name + '", with the new estimate PDF attached as ' + fileName + '.' + renamedSentence() +
    (extra.length ? ' ' + extra.join(' ') : ' A comment on the card lists the changes.') +
    (card.closed ? ' The card is still archived.' : '') +
    (o.logoNote ? ' Your logo could not be included in the PDF (' + o.logoNote + ').' : ''));
}

/* ============================================================================================================================
   SERVER-MADE PDF (Stage 3): a clean copy of the estimate page (the SNAPSHOT) goes to the `estimate-pdf` Edge Function, which
   has Cloudflare print it with the real print layout and sends the PDF back. The function REFUSES, and never repairs, a page
   that breaks its rules (supabase/functions/estimate-pdf/handler.ts, SNAPSHOT_CONTRACT.md), so everything below makes the page
   clean BEFORE it is sent. Pure helpers (_snapRewriteCss, _snapMediaQuery, _snapLogoKind, _pdfReasonText, _pdfChoices ...) are
   tested in node (tools/verify/estimate_snapshot_client.test.mjs); the DOM work is tested in a real browser
   (tools/verify/estimate_snapshot_browser_check.py).
   ============================================================================================================================ */

var _PDF_FUNCTION = 'estimate-pdf';
var _PDF_ABORT_MS = 130000;            // the function can legitimately take about 116 s; Supabase cuts at 150 s
var _SNAP_MAX_BYTES = 2500000;         // the server's cap on the whole request body, in UTF-8 bytes
var _SNAP_MAX_DATA_URI = 400000;       // the server's cap on one embedded image (characters of the data URI)
var _SNAP_PAGE_W = 720;                // 7.5in, the printable width of a Letter page with 0.5in margins, in CSS px

/* ---- the server's allowlists, kept in ONE place here and checked against handler.ts by the node test ---- */
var _SNAP_TAGS = ['html', 'head', 'meta', 'title', 'style', 'body', 'div', 'span', 'p', 'label', 'strong', 'b', 'em', 'i', 'u', 'small', 'sub', 'sup',
  'br', 'hr', 'a', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col', 'caption',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'header', 'footer', 'main', 'aside', 'img', 'input', 'select', 'option', 'textarea',
  'svg', 'g', 'path', 'line', 'circle', 'rect', 'polyline', 'polygon', 'symbol', 'use'];
var _SNAP_SVG_TAGS = ['svg', 'g', 'path', 'line', 'circle', 'rect', 'polyline', 'polygon', 'symbol', 'use'];
var _SNAP_SVG_ATTRS = ['viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'transform'];
// 'hidden' is the one global attribute of the server that is NOT sent: a node that carries it is deleted, and the server refuses it
var _SNAP_GLOBAL_ATTRS = ['class', 'id', 'style', 'lang', 'dir', 'role', 'title', 'aria-hidden', 'aria-label'];
var _SNAP_TAG_ATTRS = {
  meta: ['charset'], a: ['href'], img: ['src', 'alt', 'width', 'height'],
  input: ['type', 'value', 'placeholder', 'checked', 'disabled', 'readonly', 'size'],
  td: ['colspan', 'rowspan', 'scope'], th: ['colspan', 'rowspan', 'scope'], col: ['span'], colgroup: ['span'],
  textarea: ['rows', 'cols', 'placeholder', 'readonly', 'disabled'], option: ['value', 'selected'],
  svg: _SNAP_SVG_ATTRS.concat(['xmlns']), g: _SNAP_SVG_ATTRS, path: _SNAP_SVG_ATTRS, line: _SNAP_SVG_ATTRS, circle: _SNAP_SVG_ATTRS, rect: _SNAP_SVG_ATTRS,
  polyline: _SNAP_SVG_ATTRS, polygon: _SNAP_SVG_ATTRS, symbol: _SNAP_SVG_ATTRS, use: _SNAP_SVG_ATTRS.concat(['href'])
};
var _SNAP_INPUT_TYPES = ['text', 'number', 'date', 'email', 'tel', 'checkbox'];
var _SNAP_AT_RULES = ['media', 'page', 'keyframes', 'supports'];
// elements that go with their whole subtree; any other tag the server does not know is unwrapped (its children stay), a custom element (hyphen) goes
var _SNAP_DELETE_TAGS = ['script', 'noscript', 'link', 'base', 'template', 'iframe', 'object', 'embed', 'form', 'button', 'canvas', 'style', 'video', 'audio',
  'source', 'track', 'picture', 'map', 'area', 'dialog', 'frame', 'frameset', 'applet', 'foreignobject', 'head'];
// what a customer view must not carry (the server's LEAK_* lists); the cost columns are emptied, not deleted (see _snapEmptyCostCell)
var _SNAP_LEAK_CLASSES = ['col-cost', 'col-markup', 'col-retail', 'markup-control', 'markup-input', 'cost-input', 'markup-row-input', 'internal-summary', 'internal-label'];
var _SNAP_LEAK_IDS = ['internalsummary', 'sumcostmaterials', 'grossprofit', 'marginpct', 'materialsmarkup'];
var _SNAP_COST_COLUMNS = ['col-cost', 'col-markup', 'col-retail'];
// the exact inline box of an emptied cost cell (SNAPSHOT_CONTRACT.md): the print CSS keeps those columns in the grid at zero width
var _SNAP_ZERO_BOX = 'display:table-cell !important; width:0 !important; min-width:0 !important; max-width:0 !important; padding:0 !important; border:0 !important; font-size:0 !important; line-height:0 !important; overflow:hidden !important';

function _snapHas(list, v) { return list.indexOf(v) !== -1; }

/* ---------------------------------------------------------------------------------------------------------------------
   CSS: the text of the page's stylesheets, rewritten so that the server accepts it and Cloudflare (which evaluates width
   media queries at about 816 px, while the PDF page is 720 px wide) lays the page out as the real print does.
   --------------------------------------------------------------------------------------------------------------------- */

/* Truth of one width condition at 720 px: true, false, or null when it is not a width condition this code understands. */
function _snapWidthTruth(inner) {
  var W = _SNAP_PAGE_W;
  function len(v) {
    var m = /^\s*(-?\d*\.?\d+)\s*(px|em|rem)?\s*$/i.exec(v);
    if (!m) return null;
    var n = parseFloat(m[1]), u = (m[2] || '').toLowerCase();
    if (u === 'px') return n;
    if (u === 'em' || u === 'rem') return n * 16;   // in a media query an em is the browser's initial font size
    return n === 0 ? 0 : null;
  }
  function cmp(a, op, b) { return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : a === b; }
  var s = String(inner).trim(), m = /^(min-width|max-width|width)\s*:\s*(.+)$/i.exec(s);
  if (m) {
    var v = len(m[2]);
    if (v === null) return null;
    var name = m[1].toLowerCase();
    return name === 'min-width' ? W >= v : name === 'max-width' ? W <= v : W === v;
  }
  var parts = s.split(/\s*(<=|>=|<|>|=)\s*/);   // [a, op, b] or [a, op, b, op, c]
  if (parts.length === 3 && /^width$/i.test(parts[0])) { var b1 = len(parts[2]); return b1 === null ? null : cmp(W, parts[1], b1); }
  if (parts.length === 3 && /^width$/i.test(parts[2])) { var a1 = len(parts[0]); return a1 === null ? null : cmp(a1, parts[1], W); }
  if (parts.length === 5 && /^width$/i.test(parts[2])) {
    var lo = len(parts[0]), hi = len(parts[4]);
    return (lo === null || hi === null) ? null : (cmp(lo, parts[1], W) && cmp(W, parts[3], hi));
  }
  return null;
}

/* The top-level pieces of a media condition: [{word:'and'|'or'|null, text}] split at and / or outside parentheses. */
function _snapSplitCond(str) {
  var out = [], depth = 0, cur = '', word = null, i = 0, s = String(str);
  while (i < s.length) {
    var ch = s.charAt(i);
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (depth === 0 && /\s/.test(ch)) {
      var m = /^\s+(and|or)\s+/i.exec(s.slice(i));
      if (m && cur.trim()) { out.push({ word: word, text: cur.trim() }); word = m[1].toLowerCase(); cur = ''; i += m[0].length; continue; }
    }
    cur += ch;
    i++;
  }
  if (cur.trim()) out.push({ word: word, text: cur.trim() });
  return out;
}

/* One term of a media condition: "(feature)", "((nested))", "not (term)". Returns { c: true|false|null, s: text }. */
function _snapEvalTerm(t) {
  t = String(t).trim();
  var neg = /^not\s+/i.exec(t);
  if (neg) {
    var r0 = _snapEvalTerm(t.slice(neg[0].length));
    return r0.c === null ? { c: null, s: 'not ' + r0.s } : { c: !r0.c, s: '' };
  }
  if (t.charAt(0) === '(' && t.charAt(t.length - 1) === ')') {
    var inner = t.slice(1, -1).trim(), w = _snapWidthTruth(inner);
    if (w !== null) return { c: w, s: '' };
    if (inner.charAt(0) === '(' || /^not\s/i.test(inner)) {
      var r = _snapEvalCond(inner);
      return r.c === null ? { c: null, s: '(' + r.s + ')' } : r;
    }
    return { c: null, s: '(' + inner + ')' };
  }
  return { c: null, s: t };
}

/* A media condition (terms joined by and, or by or): width conditions become constants and are simplified away. */
function _snapEvalCond(str) {
  var parts = _snapSplitCond(str);
  if (!parts.length) return { c: null, s: '' };
  var isOr = parts.length > 1 && parts[1].word === 'or';
  var kept = [], i;
  for (i = 0; i < parts.length; i++) {
    var r = _snapEvalTerm(parts[i].text);
    if (r.c === null) { kept.push(r.s); continue; }
    if (isOr) { if (r.c) return { c: true, s: '' }; } else if (!r.c) return { c: false, s: '' };
  }
  if (!kept.length) return { c: !isOr, s: '' };
  return { c: null, s: kept.join(isOr ? ' or ' : ' and ') };
}

/* One media query of a list ("screen and (min-width: 768px)") with its width conditions decided for a 720 px page. The media
   TYPE (print, screen, all) and every other feature stay as they are: Chromium decides those. */
function _snapMediaQuery(q) {
  q = String(q).trim();
  if (!q) return q;
  var typed = /^(not\s+|only\s+)?([a-z][a-z-]*)(?:\s+and\s+([\s\S]+))?$/i.exec(q);
  if (!typed || /^not\s*\(/i.test(q) || /^(and|or|not|only)$/i.test(typed[2])) {
    var pure = _snapEvalCond(q);
    return pure.c === true ? 'all' : pure.c === false ? 'not all' : pure.s;
  }
  var negated = /^not/i.test(typed[1] || ''), type = typed[2].toLowerCase();
  if (!typed[3]) return negated ? 'not ' + type : type;
  var r = _snapEvalCond(typed[3]);
  if (r.c === false) return negated ? 'all' : 'not all';
  if (r.c === true) return negated ? 'not ' + type : type;
  return (negated ? 'not ' : '') + type + ' and ' + r.s;
}

function _snapMediaQueryList(list) {
  var out = [], depth = 0, cur = '', s = String(list);
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(_snapMediaQuery).join(', ');
}

/* Comments out, the way a browser reads CSS: a slash-star inside a quoted string or inside an unquoted url( ... ) is not a comment. */
function _snapStripCssComments(css) {
  var s = String(css), n = s.length, out = '', i = 0, run = 0;
  while (i < n) {
    var c = s.charAt(i);
    if (c === '"' || c === "'") {
      var j = i + 1;
      while (j < n && s.charAt(j) !== c && s.charAt(j) !== '\n' && s.charAt(j) !== '\r' && s.charAt(j) !== '\f') {
        if (s.charAt(j) === '\\') j++;   // an escaped quote does not end the string
        j++;
      }
      if (j >= n || s.charAt(j) !== c) throw new Error('a stylesheet has a string that does not close');
      i = j + 1;
      continue;
    }
    if (c === '/' && s.charAt(i + 1) === '*') {
      var e = s.indexOf('*/', i + 2);
      if (e === -1) throw new Error('a stylesheet has a comment that does not close');
      out += s.slice(run, i) + ' ';
      i = e + 2;
      run = i;
      continue;
    }
    if ((c === 'u' || c === 'U') && s.substr(i, 4).toLowerCase() === 'url(') {
      var q = s.charAt(i + 4);
      if (q !== '"' && q !== "'") {   // an unquoted url token runs to its ")" and holds no comments
        var close = s.indexOf(')', i + 4);
        i = close === -1 ? n : close;
        continue;
      }
    }
    i++;
  }
  return out + s.slice(run);
}

/* CSS backslash escapes decoded to their character. In a string the character is kept when it is safe to write back; an escape that
   would produce a quote, a backslash or a line break, or any escape outside a string (in a selector or a name), cannot be decoded
   without changing what the rule means, so the whole declaration or rule is reported as unusable (ok:false) and left out. */
function _snapDecodeCssEscapes(text) {
  var s = String(text), out = '', i = 0, quote = '', n = s.length;
  if (s.indexOf('\\') === -1) return { ok: true, text: s, decoded: 0 };
  var decoded = 0;
  while (i < n) {
    var c = s.charAt(i);
    if (c === '\\') {
      var m = /^\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?/.exec(s.slice(i, i + 9));
      var ch, used;
      if (m) {
        var cp = parseInt(m[1], 16);
        if (cp === 0 || (cp >= 0xD800 && cp <= 0xDFFF) || cp > 0x10FFFF) return { ok: false, text: '', decoded: decoded };
        ch = String.fromCodePoint(cp);
        used = m[0].length;
      } else if (i + 1 < n && !/[\n\r\f]/.test(s.charAt(i + 1))) {
        ch = s.charAt(i + 1);
        used = 2;
      } else {
        return { ok: false, text: '', decoded: decoded };
      }
      if (!quote) return { ok: false, text: '', decoded: decoded };   // an escape in a name or selector
      if (ch === '"' || ch === "'" || ch === '\\' || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(ch)) return { ok: false, text: '', decoded: decoded };
      out += ch;
      decoded++;
      i += used;
      continue;
    }
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    out += c;
    i++;
  }
  return { ok: true, text: out, decoded: decoded };
}

/* The server's declaration checks, run on the text of one declaration or selector (comments and backslashes already handled). */
var _SNAP_BAD_FUNCTION_RE = /(?<![A-Za-z0-9_])(?:-(?:webkit|moz|o|ms)-)?(?:image-set|src|cross-fade|element|paint|image|expression)\s*\(/i;
function _snapCssTextOk(t) {
  if (t.indexOf('\\') !== -1) return false;
  for (var at = t.indexOf('@'); at !== -1; at = t.indexOf('@', at + 1)) {
    var k = at + 1;
    while (k < t.length && /[A-Za-z0-9_-]/.test(t.charAt(k))) k++;
    if (!_snapHas(_SNAP_AT_RULES, t.slice(at + 1, k).toLowerCase())) return false;
  }
  if (_SNAP_BAD_FUNCTION_RE.test(t)) return false;
  var low = t.toLowerCase();
  if (low.indexOf('javascript:') !== -1 || low.indexOf('vbscript:') !== -1) return false;
  for (var u = low.indexOf('url('); u !== -1; u = low.indexOf('url(', u + 1)) {
    var p = u + 4;
    while (p < t.length && /\s/.test(t.charAt(p))) p++;
    var q = '';
    if (t.charAt(p) === '"' || t.charAt(p) === "'") { q = t.charAt(p); p++; }
    if (t.charAt(p) === '#') {
      p++;
      var s0 = p;
      while (p < t.length && /[A-Za-z0-9_-]/.test(t.charAt(p))) p++;
      if (p === s0) return false;
    } else if (low.indexOf('data:image/', p) === p) {
      var m = /^data:image\/(png|jpeg|gif|webp);base64,/.exec(low.slice(p, p + 40));
      if (!m) return false;
      var ds = p;
      p += m[0].length;
      var b0 = p;
      while (p < t.length && /[A-Za-z0-9+\/]/.test(t.charAt(p))) p++;
      while (p < t.length && t.charAt(p) === '=' && p - b0 < 400000) p++;
      if (p === b0 || p - ds > _SNAP_MAX_DATA_URI) return false;
    } else return false;
    if (q) { if (t.charAt(p) !== q) return false; p++; }
    while (p < t.length && /\s/.test(t.charAt(p))) p++;
    if (t.charAt(p) !== ')') return false;
  }
  return true;
}

/* Index of the first of the stop characters outside strings and parentheses, or -1. */
function _snapCssScan(s, from, stops) {
  var depth = 0, quote = '';
  for (var i = from; i < s.length; i++) {
    var c = s.charAt(i);
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') { depth++; continue; }
    if (c === ')') { if (depth > 0) depth--; continue; }
    if (depth === 0 && stops.indexOf(c) !== -1) return i;
  }
  return -1;
}

/* Index of the "}" that closes the block whose "{" is at `open`. */
function _snapCssBlockEnd(s, open) {
  var depth = 0, quote = '', paren = 0;
  for (var i = open; i < s.length; i++) {
    var c = s.charAt(i);
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') { paren++; continue; }
    if (c === ')') { if (paren > 0) paren--; continue; }
    if (paren > 0) continue;
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/* The list of rules and declarations between two braces (or the whole sheet), rewritten. */
function _snapCssList(s, st) {
  var out = '', i = 0, n = s.length;
  while (i < n) {
    while (i < n && /\s/.test(s.charAt(i))) i++;
    if (i >= n) break;
    var stop = _snapCssScan(s, i, ';{}');
    if (stop === -1) { out += _snapCssDecl(s.slice(i), st); break; }   // the last declaration of a body has no ";"
    var c = s.charAt(stop);
    if (c === '}') { var frag = s.slice(i, stop); if (frag.trim()) { var dd = _snapCssDecl(frag, st); out += dd; } i = stop + 1; continue; }
    if (c === ';') { out += _snapCssDecl(s.slice(i, stop), st); i = stop + 1; continue; }
    // a block: prelude { body }
    var end = _snapCssBlockEnd(s, stop);
    if (end === -1) { st.dropped++; break; }
    var prelude = s.slice(i, stop).trim(), body = s.slice(stop + 1, end);
    i = end + 1;
    if (prelude.charAt(0) === '@') {
      var nm = /^@([A-Za-z0-9_-]+)/.exec(prelude), name = nm ? nm[1].toLowerCase() : '';
      if (!_snapHas(_SNAP_AT_RULES, name)) { st.droppedAtRules++; continue; }
      var dec = _snapDecodeCssEscapes(prelude);
      if (!dec.ok || !_snapCssTextOk(dec.text)) { st.dropped++; continue; }
      var head = dec.text;
      if (name === 'media') {
        var q = head.slice(6).trim();
        var evaluated = _snapMediaQueryList(q);
        if (evaluated !== q) st.mediaEvaluated++;
        head = '@media ' + evaluated;
      }
      var inner = _snapCssList(body, st);
      if (inner.trim()) out += head + '{' + inner + '}';
      continue;
    }
    var dsel = _snapDecodeCssEscapes(prelude);
    if (!dsel.ok || !_snapCssTextOk(dsel.text)) { st.dropped++; continue; }
    var innerBody = _snapCssList(body, st);
    if (innerBody.trim()) out += dsel.text + '{' + innerBody + '}';
  }
  return out;
}

function _snapCssDecl(raw, st) {
  var t = raw.trim();
  if (!t) return '';
  if (t.charAt(0) === '@') { st.droppedAtRules++; return ''; }   // @import, @charset, @namespace ...
  var dec = _snapDecodeCssEscapes(t);
  if (!dec.ok || !_snapCssTextOk(dec.text)) { st.dropped++; return ''; }
  st.decoded += dec.decoded;
  return dec.text + ';';
}

/* The whole rewrite: { css, stats }. Throws only when the text is not readable CSS at all (an unclosed string or comment). */
function _snapRewriteCss(css) {
  var st = { dropped: 0, droppedAtRules: 0, mediaEvaluated: 0, decoded: 0 };
  var plain = _snapStripCssComments(css);
  return { css: _snapCssList(plain, st), stats: st };
}

/* An inline style attribute: the same declaration checks; an empty result means "remove the attribute". */
function _snapCleanInlineStyle(value) {
  var st = { dropped: 0, droppedAtRules: 0, mediaEvaluated: 0, decoded: 0 };
  var plain = _snapStripCssComments(value);
  var out = '', pieces = [], from = 0;
  for (;;) {
    var semi = _snapCssScan(plain, from, ';');
    if (semi === -1) { pieces.push(plain.slice(from)); break; }
    pieces.push(plain.slice(from, semi));
    from = semi + 1;
  }
  pieces.forEach(function (p) { var d = _snapCssDecl(p, st); if (d) out += (out ? ' ' : '') + d; });
  return out;
}

/* ---------------------------------------------------------------------------------------------------------------------
   Logo (Leo's decision 12): only PNG, JPEG, GIF and WebP go in; the type comes from the first bytes, not from a header.
   --------------------------------------------------------------------------------------------------------------------- */
function _snapLogoKind(bytes) {
  var b = bytes;
  if (!b || b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}

function _snapBytesToBase64(bytes) {
  var parts = [];
  for (var i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}

/* A logo whose data address is over the server's cap (_SNAP_MAX_DATA_URI) is drawn smaller: longest side 900, then 600, then 400 pixels (never enlarged).
   PNG stays PNG (keeps transparency); GIF, JPEG and WebP become JPEG at quality 0.85 on a WHITE background. The bytes are already in hand,
   so the canvas is never tainted. Resolves { src } or { omit }. Never rejects. The server still re-checks every embedded image. */
var _SNAP_SHRINK_SIDES = [900, 600, 400];
var _SNAP_SHRINK_JPEG_QUALITY = 0.85;
async function _snapShrink(bytes, kind) {
  var bmp = null;
  try {
    bmp = await createImageBitmap(new Blob([bytes], { type: 'image/' + kind }));
    var keepPng = kind === 'png';
    for (var i = 0; i < _SNAP_SHRINK_SIDES.length; i++) {
      var scale = Math.min(1, _SNAP_SHRINK_SIDES[i] / Math.max(bmp.width, bmp.height));
      var w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var cx = canvas.getContext('2d');
      if (!keepPng) { cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h); }   // transparent areas must not turn black in a JPEG
      cx.drawImage(bmp, 0, 0, w, h);
      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, keepPng ? 'image/png' : 'image/jpeg', _SNAP_SHRINK_JPEG_QUALITY); });
      if (!blob) continue;
      var out = new Uint8Array(await blob.arrayBuffer());
      var outKind = _snapLogoKind(out);
      if (!outKind) continue;
      var uri = 'data:image/' + outKind + ';base64,' + _snapBytesToBase64(out);
      if (uri.length <= _SNAP_MAX_DATA_URI) return { src: uri };
    }
  } catch (e) {
    /* falls through to the existing sentence */
  } finally {
    if (bmp && typeof bmp.close === 'function') { try { bmp.close(); } catch (e2) { /* ignored */ } }
  }
  return { omit: 'the image is too large' };
}

/* The logo as an embedded image: resolves { src } or { omit: '<short reason>' }. Never rejects. */
async function _snapLogo(src) {
  src = String(src || '').trim();
  if (!src) return { none: true };
  var bytes;
  try {
    if (/^data:/i.test(src)) {
      var m = /^data:[^,;]*(;base64)?,([\s\S]*)$/i.exec(src);
      if (!m || !m[1]) return { omit: 'the image is not a PNG, JPEG, GIF or WebP' };
      var bin = atob(m[2].slice(0, 64).replace(/[^A-Za-z0-9+\/]/g, '').slice(0, 64 - (64 % 4)));
      var head = new Uint8Array(bin.length);
      for (var k = 0; k < bin.length; k++) head[k] = bin.charCodeAt(k);
      var kind0 = _snapLogoKind(head);
      if (!kind0) return { omit: 'the image is not a PNG, JPEG, GIF or WebP' };
      var uri = 'data:image/' + kind0 + ';base64,' + m[2].replace(/\s+/g, '');
      if (uri.length > _SNAP_MAX_DATA_URI) {   // too long for the server: decode the whole payload and draw it smaller
        var whole = atob(m[2].replace(/\s+/g, ''));
        var wholeBytes = new Uint8Array(whole.length);
        for (var q = 0; q < whole.length; q++) wholeBytes[q] = whole.charCodeAt(q);
        return await _snapShrink(wholeBytes, kind0);
      }
      return { src: uri };
    }
    var res = await fetch(src, { mode: 'cors' });
    if (!res.ok) return { omit: 'the image could not be loaded' };
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    return { omit: 'the image could not be loaded' };
  }
  var kind = _snapLogoKind(bytes);
  if (!kind) return { omit: 'the image is not a PNG, JPEG, GIF or WebP' };
  var data = 'data:image/' + kind + ';base64,' + _snapBytesToBase64(bytes);
  if (data.length > _SNAP_MAX_DATA_URI) return await _snapShrink(bytes, kind);
  return { src: data };
}

/* ---------------------------------------------------------------------------------------------------------------------
   The live page to a clone (synchronous, in the view being attached), then the clone to a clean page.
   --------------------------------------------------------------------------------------------------------------------- */

function _snapView(v) { return v === 'itemized' || v === 'internal' ? v : 'summary'; }

/* A copy of the real page showing view T. The page is switched to T, copied, and switched back in one synchronous block, so
   the browser never paints the other view. The form values are written into the copy (cloneNode does not copy them). */
function _snapCloneLive(T) {
  var F = _snapView(typeof window.currentFormat === 'string' ? window.currentFormat : window.currentPrintStyle);
  if (typeof populatePrintHeader === 'function') populatePrintHeader();
  if (typeof syncAllPrintMirrors === 'function') syncAllPrintMirrors();
  var clone = null;
  try {
    if (T !== F && typeof setFormat === 'function') setFormat(T);
    clone = document.documentElement.cloneNode(true);
    var live = document.querySelectorAll('input, textarea, select');
    var copy = clone.querySelectorAll('input, textarea, select');
    for (var i = 0; i < live.length && i < copy.length; i++) {
      var a = live[i], b = copy[i], tag = a.tagName;
      if (tag === 'INPUT') {
        var type = (a.type || '').toLowerCase();
        if (type === 'checkbox' || type === 'radio') { if (a.checked) b.setAttribute('checked', ''); else b.removeAttribute('checked'); }
        else b.setAttribute('value', a.value);
      } else if (tag === 'TEXTAREA') {
        b.textContent = a.value;
      } else {
        var opts = b.querySelectorAll('option');
        for (var o = 0; o < opts.length; o++) { if (o === a.selectedIndex) opts[o].setAttribute('selected', ''); else opts[o].removeAttribute('selected'); }
      }
    }
  } finally {
    if (T !== F && typeof setFormat === 'function') setFormat(F);
  }
  return clone;
}

function _snapTokens(el) {
  var c = el.getAttribute && el.getAttribute('class');
  return c ? String(c).toLowerCase().split(/\s+/).filter(Boolean) : [];
}
function _snapRemoveToken(el, token) {
  var left = (el.getAttribute('class') || '').split(/\s+/).filter(function (t) { return t && t.toLowerCase() !== token; });
  if (left.length) el.setAttribute('class', left.join(' ')); else el.removeAttribute('class');
}

/* A cost cell of a customer view: emptied and given the zero-width box, NOT deleted (see the contract, finding 2). */
function _snapEmptyCostCell(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  var keep = {}, names = ['colspan', 'rowspan'];
  names.forEach(function (n) { if (el.hasAttribute(n)) keep[n] = el.getAttribute(n); });
  while (el.attributes.length) el.removeAttribute(el.attributes[0].name);
  Object.keys(keep).forEach(function (n) { el.setAttribute(n, keep[n]); });
  el.setAttribute('style', _SNAP_ZERO_BOX);
}

/* The rules of dispatch decision D14 b to e, applied to the clone. Returns counts for the report. */
function _snapCleanTree(root, T, counts) {
  var customer = T !== 'internal';
  var deleted = 0, unwrapped = 0, emptied = 0, tokensRemoved = 0;
  function remove(el) { if (el.parentNode) el.parentNode.removeChild(el); deleted++; }

  function visit(el) {
    var tag = el.localName.toLowerCase();
    var classes = _snapTokens(el);
    var id = (el.getAttribute('id') || '').toLowerCase();
    // the chat block is not part of the estimate: its text must never leave the browser (every view)
    if (id === 'chemcalc-chatbot') { remove(el); return; }
    // the two nodes print shows although they carry d-none
    if (classes.indexOf('print-header-block') !== -1) {
      if (classes.indexOf('d-none') !== -1) { _snapRemoveToken(el, 'd-none'); tokensRemoved++; classes = _snapTokens(el); }
    } else if (id === 'customersummary') {
      if (T !== 'summary') { remove(el); return; }
      if (classes.indexOf('d-none') !== -1) { _snapRemoveToken(el, 'd-none'); tokensRemoved++; classes = _snapTokens(el); }
    }
    var hiddenToken = el.hasAttribute('hidden') || classes.some(function (t) { return t === 'd-none' || t === 'd-print-none' || t === 'help-popover' || t.indexOf('modal') === 0; });
    if (hiddenToken) { remove(el); return; }
    if (tag.indexOf('-') !== -1 || _snapHas(_SNAP_DELETE_TAGS, tag)) { remove(el); return; }
    if (customer) {
      if (classes.indexOf('print-internal-label') !== -1 || _snapHas(_SNAP_LEAK_IDS, id) || (id === 'internalsummary')) { remove(el); return; }
      var isCost = classes.some(function (t) { return _snapHas(_SNAP_COST_COLUMNS, t); });
      if (isCost && (tag === 'th' || tag === 'td')) { _snapEmptyCostCell(el); emptied++; return; }
      if (classes.some(function (t) { return _snapHas(_SNAP_LEAK_CLASSES, t); })) { remove(el); return; }
    }
    var allowed = _snapHas(_SNAP_TAGS, tag);
    var svgNs = el.namespaceURI === 'http://www.w3.org/2000/svg';
    if (!allowed && svgNs) { remove(el); return; }
    if (tag === 'input') {
      var type = (el.getAttribute('type') || 'text').toLowerCase();
      if (!_snapHas(_SNAP_INPUT_TYPES, type)) { remove(el); return; }
    }
    // children first (the list is copied: a child may remove itself)
    Array.prototype.slice.call(el.children).forEach(visit);
    if (!allowed) {   // a tag the server does not know (nav, abbr, code ...): its children stay
      var parent = el.parentNode;
      while (el.firstChild) parent.insertBefore(el.firstChild, el);
      parent.removeChild(el);
      unwrapped++;
      return;
    }
    _snapCleanAttributes(el, tag);
  }
  Array.prototype.slice.call(root.children).forEach(visit);
  if (counts) { counts.deleted = deleted; counts.unwrapped = unwrapped; counts.emptied = emptied; counts.tokensRemoved = tokensRemoved; }
}

var _SNAP_CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

function _snapCleanAttributes(el, tag) {
  var names = Array.prototype.map.call(el.attributes, function (a) { return a.name; });
  var perTag = _SNAP_TAG_ATTRS[tag] || [];
  names.forEach(function (name) {
    var lname = name.toLowerCase();
    if (!_snapHas(_SNAP_GLOBAL_ATTRS, lname) && !_snapHas(perTag, lname)) { el.removeAttribute(name); return; }
    var value = el.getAttribute(name);
    var plainValue = value.replace(_SNAP_CTRL_RE, '');   // control characters out (the global regex is only used with replace)
    if (plainValue !== value) { value = plainValue; el.setAttribute(name, value); }
    if (lname === 'style') {
      var cleaned;
      try { cleaned = _snapCleanInlineStyle(value); } catch (e) { cleaned = ''; }
      if (cleaned) el.setAttribute('style', cleaned); else el.removeAttribute('style');
    } else if (tag === 'a' && lname === 'href') {
      var t = value.trim();
      if (!/^(https?:\/\/|mailto:|tel:|#)/i.test(t) || /[\u0000- \u007f-\u009f]/.test(t)) el.removeAttribute('href');
    } else if (tag === 'use' && lname === 'href') {
      if (!/^#[A-Za-z0-9_.:-]*$/.test(value.trim())) el.removeAttribute('href');
    } else if (tag === 'svg' && lname === 'xmlns') {
      if (value !== 'http://www.w3.org/2000/svg') el.removeAttribute('xmlns');
    } else if (tag === 'meta' && lname === 'charset') {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(value)) el.removeAttribute('charset');
    }
  });
  if (tag === 'img') {   // an image that is not an embedded raster image is deleted by the caller (_snapKeepImages)
    return;
  }
}

/* Every img that does not end up with a valid embedded raster src is deleted. The logo is handled by _snapLogo before this. */
function _snapKeepImages(root) {
  var removed = 0;
  Array.prototype.slice.call(root.querySelectorAll('img')).forEach(function (img) {
    var src = (img.getAttribute('src') || '').trim();
    var m = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+\/]+={0,2}$/.exec(src);
    if (!m || src.length > _SNAP_MAX_DATA_URI) { img.parentNode.removeChild(img); removed++; }
  });
  return removed;
}

function _snapStripComments(root) {
  var walker = document.createTreeWalker(root, 128 /* NodeFilter.SHOW_COMMENT */, null), nodes = [], n;
  while ((n = walker.nextNode())) nodes.push(n);
  nodes.forEach(function (c) { c.parentNode.removeChild(c); });
  return nodes.length;
}

var _snapSheetCache = {};   // href -> text; Bootstrap is fetched once per page load

/* The text of the page's stylesheets in document order: the page's own links (never the web-font sheet) and its inline style elements. */
async function _snapCollectCss(doc) {
  var parts = [];
  var sheets = doc.querySelectorAll('link[rel~="stylesheet"], style');
  for (var i = 0; i < sheets.length; i++) {
    var el = sheets[i];
    if (el.localName === 'style') { parts.push(el.textContent); continue; }
    var href = el.href;
    if (!href || /fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(href)) continue;
    if (_snapSheetCache[href] === undefined) {
      var res = await fetch(href, { mode: 'cors' });
      if (!res.ok) throw new Error('the page styles could not be loaded');
      _snapSheetCache[href] = await res.text();
    }
    parts.push(_snapSheetCache[href]);
  }
  return parts.join('\n');
}

/* The snapshot for view T: { html, bytes, logoNote, counts, ms }. Throws an Error with a short plain message when it cannot be built. */
async function _snapBuild(T, data) {
  var t0 = Date.now();
  var clone = _snapCloneLive(T);           // synchronous: the live page is back to its own view when this returns
  var counts = {};
  // body classes: exactly one print-<T>, customer-view for the customer views, pro-user (this is a Pro-only feature)
  var body = clone.querySelector('body');
  if (!body) throw new Error('the page has no body');
  ['print-summary', 'print-itemized', 'print-internal', 'fmt-summary', 'fmt-itemized', 'fmt-internal', 'customer-view', 'pro-user', 'free-user'].forEach(function (c) { body.classList.remove(c); });
  body.classList.add('print-' + T, 'fmt-' + T, 'pro-user');
  if (T !== 'internal') body.classList.add('customer-view');
  // the Pro logo (async, but only on the clone's own copy of the address)
  var logoNote = '';
  var logoEl = clone.querySelector('#printLogoImg');
  if (logoEl) {
    var logo = await _snapLogo(logoEl.getAttribute('src') || '');   // the address populatePrintHeader() just wrote, read from the clone
    if (logo.src) { logoEl.setAttribute('src', logo.src); logoEl.removeAttribute('srcset'); }
    else { logoEl.setAttribute('src', 'x:'); if (logo.omit) logoNote = logo.omit; }
  }
  _snapCleanTree(clone, T, counts);
  if (logoEl && logoEl.getAttribute('src') === 'x:' && logoEl.parentNode) logoEl.parentNode.removeChild(logoEl);
  counts.imagesDropped = _snapKeepImages(clone);
  counts.comments = _snapStripComments(clone);
  // head: charset, title, ONE style element
  var css = await _snapCollectCss(document);
  var rewritten = _snapRewriteCss(css);
  counts.css = rewritten.stats;
  var head = clone.querySelector('head');
  if (head) { while (head.firstChild) head.removeChild(head.firstChild); } else { head = document.createElement('head'); clone.insertBefore(head, clone.firstChild); }
  var meta = document.createElement('meta'); meta.setAttribute('charset', 'utf-8'); head.appendChild(meta);
  var title = document.createElement('title');
  title.textContent = estimateTitle(data) + (T === 'itemized' ? ' (Itemized)' : T === 'internal' ? ' (Internal)' : '');
  head.appendChild(title);
  var style = document.createElement('style'); style.textContent = rewritten.css; head.appendChild(style);
  _snapCleanAttributes(clone, 'html');
  var html = '<!DOCTYPE html>\n' + clone.outerHTML;
  html = html.replace(_SNAP_CTRL_RE, '');
  var bytes = new TextEncoder().encode(html).length;
  if (bytes > _SNAP_MAX_BYTES) { var big = new Error('the estimate page is too large to send'); big.snapshotTooLarge = true; throw big; }
  return { html: html, bytes: bytes, logoNote: logoNote, counts: counts, ms: Date.now() - t0 };
}

/* ---------------------------------------------------------------------------------------------------------------------
   Asking the function, and saying why it failed.
   --------------------------------------------------------------------------------------------------------------------- */

/* A short reason a person can read, from whatever the server answered. Never a URL, a token or the page text. */
function _pdfReasonText(status, detail, networkName) {
  function clean(t) {
    return String(t || '').replace(/https?:\/\/\S+/gi, '').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, 160);
  }
  // lower-case the first letter so the sentence fits inside the brackets, but leave an acronym (PDF) alone
  function lowerFirst(t) { return /^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1); }
  if (networkName === 'AbortError' || networkName === 'timeout') return 'it took too long';
  if (detail && typeof detail === 'object' && typeof detail.error === 'string') {
    if (detail.error === 'leak_check') return 'the estimate text contains a phrase ChemCalc keeps off customer PDFs ("Gross Profit", "Markup %", "Your Cost"); please reword it';
    var msg = clean(detail.message);
    if (typeof detail.message === 'string' && msg) return lowerFirst(msg);   // the function's own plain sentence
    var own = clean(detail.error);   // the trello function's shape: { error: <text> }
    if (own && !/^[a-z_]+$/.test(own)) return lowerFirst(own);
  }
  if (status === 401) return 'you are not signed in';
  if (status === 403) return 'the PDF needs a Pro plan';
  if (status === 400) return 'the estimate page could not be accepted';
  if (status === 413) return 'the estimate page is too large';
  if (status === 422) return 'the estimate page was not accepted';
  if (status === 429) return 'too many PDFs just now, wait a minute';
  if (status === 502 || status === 503 || status === 500) return 'the PDF service is not available right now';
  if (status) return 'the PDF service answered with an error';
  return 'no connection to the PDF service';
}

/* Ask the function for the PDF of a snapshot. Resolves { pdfBase64, pages, bytes }; rejects with an Error whose .reason is for the user. */
async function _pdfRequest(view, html) {
  if (typeof _sb === 'undefined' || !_sb) { var e0 = new Error('not signed in'); e0.reason = _pdfReasonText(401); throw e0; }
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, _PDF_ABORT_MS);
  var res;
  try {
    res = await _sb.functions.invoke(_PDF_FUNCTION, { body: { view: view, html: html }, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    var e1 = new Error('request failed'); e1.reason = _pdfReasonText(0, null, ctrl.signal.aborted ? 'timeout' : (e && e.name)); throw e1;
  }
  clearTimeout(timer);
  if (res && res.error) {
    var status = 0, detail = null;
    var ctx = res.error.context;
    if (ctx && typeof ctx.status === 'number') {
      status = ctx.status;
      try { detail = await ctx.json(); } catch (e) { detail = null; }   // a gateway failure has no JSON body
    }
    var e2 = new Error('the PDF could not be made');
    e2.reason = _pdfReasonText(status, detail, ctrl.signal.aborted ? 'timeout' : (status ? '' : (ctx && ctx.name) || res.error.name));
    throw e2;
  }
  var out = res && res.data;
  if (!out || typeof out.pdfBase64 !== 'string' || !out.pdfBase64) { var e3 = new Error('no PDF in the answer'); e3.reason = 'the PDF service sent no file'; throw e3; }
  return out;
}

/* ---------------------------------------------------------------------------------------------------------------------
   The choice popup (Itemized and Internal only) and the file name.
   --------------------------------------------------------------------------------------------------------------------- */

var _PDF_INTERNAL_WARNING = 'This copy shows your wholesale cost and markup for every material. Everyone on the Trello board can read the card.';

/* The buttons for the view the user is on; null for Summary (no popup). An "instead" choice is never MORE revealing than the current view. */
function _pdfChoices(current) {
  if (current === 'itemized') return [{ view: 'itemized', label: 'Attach Itemized (current view)' }, { view: 'summary', label: 'Attach Summary instead' }];
  if (current === 'internal') return [{ view: 'internal', label: 'Attach Internal Copy (current view)' }, { view: 'itemized', label: 'Attach Itemized instead' }, { view: 'summary', label: 'Attach Summary instead' }];
  return null;
}

function _pdfFileLabel(view) { return view === 'itemized' ? 'Itemized' : view === 'internal' ? 'Internal' : ''; }

/* Shows the popup and resolves with the chosen view, or null for Cancel, the X, a click on the overlay or the Escape key. */
function _pdfAskView(current) {
  var choices = _pdfChoices(current);
  if (!choices) return Promise.resolve(current);
  return _trelloAsk({
    warning: current === 'internal' ? _PDF_INTERNAL_WARNING : '',
    choices: choices.map(function (c) { return { value: c.view, label: c.label }; })
  });
}

/* The popup itself. ask: { title?, sub?, warning?, choices: [{value, label}] }; without a title the popup keeps its own wording. */
function _trelloAsk(ask) {
  var modal = document.getElementById('trelloPdfChoiceModal');
  if (!modal) return Promise.resolve(null);   // no popup markup: a choice cannot be made, so cancel (never attach a copy without the warning)
  return new Promise(function (resolve) {
    var list = document.getElementById('trelloPdfChoiceButtons'), warn = document.getElementById('trelloPdfChoiceWarning');
    var title = document.getElementById('trelloPdfChoiceTitle'), sub = modal.querySelector('.modal-sub');
    var own = { title: title ? title.textContent : '', sub: sub ? sub.textContent : '' };
    var done = false;
    function finish(value) {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      modal.removeEventListener('click', onOverlay);
      modal.style.display = 'none';
      if (title) title.textContent = own.title;
      if (sub) sub.textContent = own.sub;
      resolve(value);
    }
    function onKey(ev) { if (ev.key === 'Escape') { ev.stopPropagation(); finish(null); } }
    function onOverlay(ev) { if (ev.target === modal) finish(null); }
    if (title && ask.title) title.textContent = ask.title;
    if (sub && ask.sub) sub.textContent = ask.sub;
    if (warn) { warn.textContent = ask.warning || ''; warn.style.display = ask.warning ? '' : 'none'; }
    list.textContent = '';
    ask.choices.forEach(function (c, n) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = (n === 0 ? 'btn-modal-primary' : 'btn-modal-secondary') + ' trello-pdf-choice-btn';
      b.setAttribute('data-view', c.value);
      b.textContent = c.label;
      b.addEventListener('click', function () { finish(c.value); });
      list.appendChild(b);
    });
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn-modal-secondary trello-pdf-choice-btn trello-pdf-choice-cancel';
    cancel.setAttribute('data-view', '');
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', function () { finish(null); });
    list.appendChild(cancel);
    var x = document.getElementById('trelloPdfChoiceClose');
    if (x) x.onclick = function () { finish(null); };
    document.addEventListener('keydown', onKey, true);
    modal.addEventListener('click', onOverlay);
    modal.style.display = 'flex';
    var first = list.querySelector('button');
    if (first) first.focus();
  });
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
  var legalText = (isPro && biz && biz.customTerms) ? biz.customTerms : 'THIS PROPOSAL INCLUDES THE CONDITIONS NOTED BELOW. Perfect color match is not guaranteed on repairs. This estimate is valid for 10 days from the date of issue. Actual costs may vary based on conditions discovered during the repair process. Any changes to the scope of work require written approval before proceeding. Client is responsible for the cost of materials, shown on the Materials line and included in the estimate total. Materials may be billed separately and upfront. A signed estimate constitutes authorization to proceed with the described work. The contractor is not liable for pre-existing damage, hidden defects, or conditions not visible at the time of estimate. For contracts exceeding $1,000, a deposit on the estimate total, materials included, is required prior to commencement of work. The remaining balance is due upon completion of work.';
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

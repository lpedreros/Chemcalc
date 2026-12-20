/* ============================================================
   clients.js
   Saved clients and their boats for Pro users
   Reads/writes the 'clients' and 'client_boats' tables in Supabase.
   Everything stays hidden, and the estimator is untouched, until
   both tables answer.
   ============================================================ */

/* ── Helpers from the other scripts: each is used when its script loaded and has a plain version here when it did not ── */
/* Text for HTML: the shared escape when present, else the same four replacements. */
function scEscape(value) {
  if (typeof _libEscHtml === 'function') return _libEscHtml(value);
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
/* A message under a field that clears itself: the shared one when present, else the same with plain text. */
function scStatus(message, type, elementId, ms) {
  if (typeof showLibStatus === 'function') { showLibStatus(message, type, elementId, ms); return; }
  var el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = message;
  el.className = 'lib-status ' + (type === 'ok' ? 'lib-ok' : 'lib-error');
  clearTimeout(el._statusTimer);
  el._statusTimer = setTimeout(function () { el.textContent = ''; el.className = 'lib-status'; }, ms || 3000);
}
/* The company, else the first and last name. */
function scClientName(company, first, last) {
  if (typeof estimateClientName === 'function') return estimateClientName(company, first, last);
  var name = String(company == null ? '' : company).replace(/^\s+|\s+$/g, '');
  if (name) return name;
  return [first, last].map(function (v) { return String(v == null ? '' : v).replace(/^\s+|\s+$/g, ''); }).filter(Boolean).join(' ');
}

/* ── Matching rule (the same rule runs in the database import) ── */
var SC_CLIENT_FIELDS = ['company', 'first_name', 'last_name', 'phone', 'email'];
var SC_BOAT_FIELDS = ['name', 'make', 'model', 'number', 'year', 'hin'];
var SC_LIMIT = 200;
var SC_EMAIL_LIMIT = 254;

function scTrim(v) { return String(v == null ? '' : v).replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, ''); }
function scKey(v) { return scTrim(v).toLowerCase(); }
function scDigits(v) { return String(v == null ? '' : v).replace(/[^0-9]/g, ''); }
function scIdent(v) { return String(v == null ? '' : v).toLowerCase().replace(/[ \t\n\r\f\v-]/g, ''); }
function scClean(v, max) { return scTrim(v).slice(0, max); }

/* Clients are compared on the first identifier both have: company, then email (trimmed, case ignored), then first and last
   name together with phone digits (both have a first or last name and a phone). Equal there: the same client; different there:
   different clients. With none of the three in common, the same client only when all five fields are equal. */
function scClientMatch(a, b) {
  var ca = scKey(a.company), cb = scKey(b.company);
  if (ca && cb) return ca === cb;
  var ea = scKey(a.email), eb = scKey(b.email);
  if (ea && eb) return ea === eb;
  var fa = scKey(a.first_name), la = scKey(a.last_name), fb = scKey(b.first_name), lb = scKey(b.last_name);
  var pa = scDigits(a.phone), pb = scDigits(b.phone);
  if ((fa || la) && (fb || lb) && pa && pb) return fa === fb && la === lb && pa === pb;
  return ca === cb && ea === eb && fa === fb && la === lb && pa === pb;
}

/* Boats are compared on the first identifier both have: HIN, then boat number (case ignored, spaces and dashes removed), then
   boat name (and then make and model must be equal too). Equal there: the same boat; different there: different boats.
   With none of the three in common, the same boat only when all six fields are equal. */
function scBoatMatch(a, b) {
  var ha = scIdent(a.hin), hb = scIdent(b.hin);
  if (ha && hb) return ha === hb;
  var ua = scIdent(a.number), ub = scIdent(b.number);
  if (ua && ub) return ua === ub;
  var na = scKey(a.name), nb = scKey(b.name), ma = scKey(a.make), mb = scKey(b.make), da = scKey(a.model), db = scKey(b.model);
  if (na && nb) return na === nb && ma === mb && da === db;
  return na === nb && ma === mb && da === db && ua === ub && scKey(a.year) === scKey(b.year) && ha === hb;
}

/* Keeps only the listed fields, trimmed and cut to the column limits. */
function scPick(src, fields) {
  var out = {};
  fields.forEach(function (f) { out[f] = scClean(src[f], f === 'email' ? SC_EMAIL_LIMIT : SC_LIMIT); });
  return out;
}
function scHasDetail(obj, fields) {
  return fields.some(function (f) { return !!scTrim(obj[f]); });
}
/* The saved row's values, replaced by the estimate's where the estimate has one. */
function scMerge(row, obj, fields) {
  var out = {};
  fields.forEach(function (f) { out[f] = scTrim(obj[f]) ? obj[f] : scTrim(row[f]); });
  return out;
}
/* Whether the form still describes the saved client it was filled from: the companies do not differ (both filled and different),
   and the company, the email, the first and last name together, or the phone digits are filled on both sides and equal. */
function scClientStillLinked(saved, details) {
  var sc = scKey(saved.company), dc = scKey(details.company);
  if (sc && dc && sc !== dc) return false;
  if (sc && dc) return true;
  var se = scKey(saved.email), de = scKey(details.email);
  if (se && de && se === de) return true;
  var sf = scKey(saved.first_name), sl = scKey(saved.last_name), df = scKey(details.first_name), dl = scKey(details.last_name);
  if ((sf || sl) && (df || dl) && sf === df && sl === dl) return true;
  var sp = scDigits(saved.phone), dp = scDigits(details.phone);
  return !!sp && !!dp && sp === dp;
}
/* Whether the form still describes the saved boat it was filled from: the HINs do not differ (both filled and different),
   and the HIN, the boat number or the boat name is filled on both sides and equal; a saved boat with none of the three stays
   linked when its make and model are equal to the form's. */
function scBoatStillLinked(saved, details) {
  var sh = scIdent(saved.hin), dh = scIdent(details.hin);
  if (sh && dh && sh !== dh) return false;
  if (sh && dh) return true;
  var su = scIdent(saved.number), du = scIdent(details.number);
  if (su && du && su === du) return true;
  var sn = scKey(saved.name), dn = scKey(details.name);
  if (sn && dn && sn === dn) return true;
  if (sh || su || sn) return false;
  var sm = scKey(saved.make), sd = scKey(saved.model);
  return (!!sm || !!sd) && sm === scKey(details.make) && sd === scKey(details.model);
}
function scSameDetails(row, obj, fields) {
  return fields.every(function (f) { return scTrim(row[f]) === scTrim(obj[f]); });
}
/* A row's blank fields are stored as null. */
function scPayload(obj, fields) {
  var out = {};
  fields.forEach(function (f) { out[f] = obj[f] ? obj[f] : null; });
  return out;
}

/* The estimator's form data, as client and boat details. */
function scClientFromForm(form) {
  return scPick({
    company: form.clientCompany, first_name: form.clientFirst, last_name: form.clientLast,
    phone: form.clientPhone, email: form.clientEmail
  }, SC_CLIENT_FIELDS);
}
function scBoatFromForm(form) {
  return scPick({
    name: form.boatName, make: form.boatMake, model: form.boatModel,
    number: form.boatNumber, year: form.boatYear, hin: form.boatHIN
  }, SC_BOAT_FIELDS);
}

/* Search: part of a company, first name, last name, full name, email or phone (digits compare as digits). */
function scClientMatchesQuery(c, query) {
  var q = scKey(query);
  if (!q) return false;
  var digits = scDigits(q);
  var full = scKey(c.first_name) + ' ' + scKey(c.last_name);
  if ([scKey(c.company), scKey(c.first_name), scKey(c.last_name), full.trim(), scKey(c.email), scKey(c.phone)]
      .some(function (v) { return v.indexOf(q) !== -1; })) return true;
  return !!digits && scDigits(c.phone).indexOf(digits) !== -1;
}

/* Search: part of a HIN, name, boat number, make or model (a HIN or number compares without spaces and dashes). */
function scBoatMatchesQuery(b, query) {
  var q = scKey(query);
  if (!q) return true;
  var id = scIdent(q);
  if ([scKey(b.name), scKey(b.make), scKey(b.model), scKey(b.hin), scKey(b.number)].some(function (v) { return v.indexOf(q) !== -1; })) return true;
  return !!id && (scIdent(b.hin).indexOf(id) !== -1 || scIdent(b.number).indexOf(id) !== -1);
}

function scClientLabel(c) {
  return scClientName(c.company, c.first_name, c.last_name) || scTrim(c.email) || scTrim(c.phone) || 'Unnamed client';
}
function scBoatLabel(b) {
  var makeModel = [scTrim(b.make), scTrim(b.model)].filter(Boolean).join(' ');
  return [scTrim(b.name), makeModel].filter(Boolean).join(' - ') ||
    [scTrim(b.number), scTrim(b.year), scTrim(b.hin)].filter(Boolean).join(' ') || 'Boat';
}

var SC_BOAT_SEARCH_PLACEHOLDER = 'Type a HIN, name, number, make or model';
var SC_NO_BOATS = 'No saved boats for this client yet';

/* ── State ──────────────────────────────────────────────── */
var _clients = [];            // saved clients, oldest first
var _clientBoats = [];        // saved boats of every client, oldest first
var _clientsAvailable = false;
var _clientId = null;         // client linked to the estimate on screen
var _boatId = null;           // boat linked to the estimate on screen
var _clientGen = 0;           // bumped whenever the client or boat link changes
var _clientLoadGen = 0;       // bumped by every load and every hide
var _clientSaveChain = Promise.resolve();
var _clientEditing = null;    // { kind: 'client'|'boat'|'new-client'|'new-boat', id }

function scFindClient(id) { return id ? _clients.find(function (c) { return c.id === id; }) || null : null; }
function scBoatsOf(clientId) { return _clientBoats.filter(function (b) { return b.client_id === clientId; }); }
/* A client's boats, most recently changed first. */
function scBoatsNewest(clientId) {
  return scBoatsOf(clientId).sort(function (a, b) {
    return String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')) || scByCreated(b, a);
  });
}
function scByCreated(a, b) {
  return String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id));
}

/* ── Load ───────────────────────────────────────────────── */
function scSignedInId() {
  var user = typeof getUser === 'function' ? getUser() : null;
  return user && user.id ? user.id : '';
}

async function loadSavedClients() {
  if (typeof _sb === 'undefined' || !_sb) return;
  var loadGen = ++_clientLoadGen;
  var userId = scSignedInId();
  var stale = function () { return loadGen !== _clientLoadGen || scSignedInId() !== userId; };
  var cRes, bRes;
  try {
    cRes = await _sb.from('clients').select('*').order('created_at', { ascending: true }).order('id', { ascending: true });
    if (stale()) return;
    if (cRes.error) { hideSavedClients(); return; }
    bRes = await _sb.from('client_boats').select('*').order('created_at', { ascending: true }).order('id', { ascending: true });
    if (stale()) return;
    if (bRes.error) { hideSavedClients(); return; }
  } catch (e) {
    if (!stale()) hideSavedClients();
    return;
  }
  _clients = cRes.data || [];
  _clientBoats = bRes.data || [];
  _clientsAvailable = true;
  if (_clientId) {
    var kept = scResolveLinks(_clientId, _boatId);
    if (kept.clientId !== _clientId || kept.boatId !== _boatId) { _clientId = kept.clientId; _boatId = kept.boatId; _clientGen++; }
  }
  scBuildEstimatorUi();
  scRefreshEstimatorUi();
  refreshSavedClientsAccount();
}

/* Removes the Find a saved client field, the Saved boats list and the Saved Clients section, and forgets every saved client. */
function hideSavedClients() {
  _clientLoadGen++;
  _clientsAvailable = false;
  _clients = [];
  _clientBoats = [];
  _clientId = null;
  _boatId = null;
  _clientGen++;
  var ids = ['savedClientFindRow', 'savedBoatRow'];
  ids.forEach(function (id) {
    var el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  });
  scShowAccountSection(false);
}

/* ── Estimator: Find a saved client + Saved boats ───────── */
function scBuildEstimatorUi() {
  var company = document.getElementById('clientCompany');
  var vessel = document.querySelector('#vesselInfoCard .row');
  if (!company || !vessel) return;

  if (!document.getElementById('savedClientFindRow')) {
    var row = document.createElement('div');
    row.className = 'row g-3 d-print-none saved-client-row';
    row.id = 'savedClientFindRow';
    row.innerHTML =
      '<div class="col-md-12 saved-client-find">' +
      '  <label class="est-label" for="savedClientSearch">Find a saved client</label>' +
      '  <div class="saved-client-input"><input type="text" id="savedClientSearch" class="est-input" placeholder="Type a name, company, phone or email" autocomplete="off" /></div>' +
      '  <p class="lib-status" id="savedClientStatus" role="status"></p>' +
      '</div>';
    company.closest('.row').parentNode.insertBefore(row, company.closest('.row'));
    scAttachFind(document.getElementById('savedClientSearch'));
  }
  if (!document.getElementById('savedBoatRow')) {
    var boatRow = document.createElement('div');
    boatRow.className = 'row g-3 d-print-none saved-client-row saved-boat-row';
    boatRow.id = 'savedBoatRow';
    boatRow.innerHTML =
      '<div class="col-md-12">' +
      '  <label class="est-label" for="savedBoatSearch">Saved boats</label>' +
      '  <div class="saved-client-input"><input type="text" id="savedBoatSearch" class="est-input" placeholder="' + SC_BOAT_SEARCH_PLACEHOLDER + '" autocomplete="off" /></div>' +
      '</div>';
    vessel.parentNode.insertBefore(boatRow, vessel);
    scAttachBoatSearch(document.getElementById('savedBoatSearch'));
  }
}

function scRefreshEstimatorUi() {
  var find = document.getElementById('savedClientSearch');
  if (find) {
    var linked = scFindClient(_clientId);
    find.value = linked ? scClientLabel(linked) : '';
  }
  scRenderBoatSearch();
}

function scRenderBoatSearch() {
  var input = document.getElementById('savedBoatSearch');
  if (!input) return;
  var client = scFindClient(_clientId);
  var boats = client ? scBoatsOf(client.id) : [];
  var linked = boats.find(function (b) { return b.id === _boatId; });
  input.value = linked ? scBoatLabel(linked) : '';
  input.placeholder = client && !boats.length ? SC_NO_BOATS : SC_BOAT_SEARCH_PLACEHOLDER;
}

function scSetField(id, value) {
  var el = document.getElementById(id);
  if (!el) return;
  el.value = value || '';
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function scChooseClient(client) {
  _clientId = client.id;
  _boatId = null;
  _clientGen++;
  scSetField('clientCompany', client.company);
  scSetField('clientFirst', client.first_name);
  scSetField('clientLast', client.last_name);
  scSetField('clientPhone', client.phone);
  scSetField('clientEmail', client.email);
  scRefreshEstimatorUi();
  var boats = scBoatsOf(client.id);
  if (boats.length === 1) scChooseBoat(boats[0]);
}

function scChooseBoat(boat) {
  _boatId = boat.id;
  _clientGen++;
  scSetField('boatName', boat.name);
  scSetField('boatMake', boat.make);
  scSetField('boatModel', boat.model);
  scSetField('boatNumber', boat.number);
  scSetField('boatYear', boat.year);
  scSetField('boatHIN', boat.hin);
  scRenderBoatSearch();
}

/* Type-ahead shared by the client and boat fields. options: matches(query) returns the items to list, name(item) and meta(item) are
   their two lines, choose(item) is called with the picked one, and listOnFocus lists everything when the field gets focus. */
function scAttachTypeahead(input, options) {
  var dropdown = document.createElement('ul');
  dropdown.className = 'lib-typeahead-dropdown';
  input.parentNode.appendChild(dropdown);
  function show(query) {
    dropdown.innerHTML = '';
    var matches = options.matches(query);
    if (!matches.length) { dropdown.style.display = 'none'; return; }
    matches.forEach(function (item) {
      var meta = options.meta(item);
      var li = document.createElement('li');
      li.className = 'lib-typeahead-item';
      li.innerHTML = '<span class="lib-ta-name">' + scEscape(options.name(item)) + '</span>' +
        (meta ? '<span class="lib-ta-meta">' + scEscape(meta) + '</span>' : '');
      li.addEventListener('mousedown', function (e) {
        e.preventDefault();
        options.choose(item);
        dropdown.style.display = 'none';
      });
      dropdown.appendChild(li);
    });
    dropdown.style.display = 'block';
  }
  input.addEventListener('input', function () { show(input.value); });
  input.addEventListener('focus', function () { if (options.listOnFocus) show(''); else if (input.value) show(input.value); });
  input.addEventListener('blur', function () { setTimeout(function () { dropdown.style.display = 'none'; }, 150); });
  input.addEventListener('keydown', function (e) { if (typeof typeaheadKeydown === 'function') typeaheadKeydown(e, dropdown); });
}

/* The Find a saved client field. */
function scAttachFind(input) {
  scAttachTypeahead(input, {
    matches: function (query) {
      return _clients.filter(function (c) { return scClientMatchesQuery(c, query); })
        .sort(function (a, b) { return scClientLabel(a).localeCompare(scClientLabel(b)); })
        .slice(0, 8);
    },
    name: scClientLabel,
    meta: function (c) {
      var person = [scTrim(c.first_name), scTrim(c.last_name)].filter(Boolean).join(' ');
      return [scTrim(c.company) ? person : '', scTrim(c.phone), scTrim(c.email)].filter(Boolean).join(' \u2022 ');
    },
    choose: scChooseClient
  });
}

/* The Saved boats field: the chosen client's boats, most recently changed first. */
function scAttachBoatSearch(input) {
  scAttachTypeahead(input, {
    matches: function (query) {
      var client = scFindClient(_clientId);
      return client ? scBoatsNewest(client.id).filter(function (b) { return scBoatMatchesQuery(b, query); }) : [];
    },
    name: scBoatLabel,
    meta: function (b) { return [scTrim(b.hin), scTrim(b.number), scTrim(b.year)].filter(Boolean).join(' \u2022 '); },
    choose: scChooseBoat,
    listOnFocus: true
  });
}

/* ── Hooks used by estimate.js ──────────────────────────── */
/* The ids the estimate on screen is linked to ('' when none). */
function savedClientIds() {
  return { clientId: _clientId || '', boatId: _boatId || '' };
}
/* The estimate form's fields as the form data the client helpers read. */
function scFormFromFields() {
  var val = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
  return {
    clientCompany: val('clientCompany'), clientFirst: val('clientFirst'), clientLast: val('clientLast'),
    clientPhone: val('clientPhone'), clientEmail: val('clientEmail'),
    boatName: val('boatName'), boatMake: val('boatMake'), boatModel: val('boatModel'),
    boatNumber: val('boatNumber'), boatYear: val('boatYear'), boatHIN: val('boatHIN')
  };
}
/* The saved client and boat the cards describe, given the ids kept with an estimate: an id whose record differs from its card is
   replaced by the saved record that matches the card, or by none. */
function scResolveLinks(clientId, boatId) {
  var form = scFormFromFields();
  var details = scClientFromForm(form);
  var client = scFindClient(clientId);
  if (client && !scClientStillLinked(client, details)) client = null;
  if (!client && clientId && scHasDetail(details, SC_CLIENT_FIELDS)) {
    client = _clients.slice().sort(scByCreated).find(function (c) { return scClientMatch(c, details); }) || null;
  }
  var boat = null;
  var boatDetails = scBoatFromForm(form);
  if (client && boatId && scHasDetail(boatDetails, SC_BOAT_FIELDS)) {
    var own = scBoatsOf(client.id);
    boat = own.find(function (b) { return b.id === boatId && scBoatStillLinked(b, boatDetails); }) || own.find(function (b) { return scBoatMatch(b, boatDetails); }) || null;
  }
  return { clientId: client ? client.id : null, boatId: boat ? boat.id : null };
}
/* Links the estimate on screen to the ids it was saved with; the form fields stay as they are. */
function restoreSavedClientIds(clientId, boatId) {
  _clientId = clientId || null;
  _boatId = boatId || null;
  if (_clientId && _clientsAvailable) {
    var linked = scResolveLinks(_clientId, _boatId);
    _clientId = linked.clientId;
    _boatId = linked.boatId;
  }
  _clientGen++;
  scRefreshEstimatorUi();
}
function clearSavedClientIds() {
  restoreSavedClientIds(null, null);
}

/* ── Save with the estimate ─────────────────────────────── */
/* Saves the client and boat of a saved estimate; runs in the background and never throws. */
function saveClientsAfterEstimate(form, estimateId) {
  if (!_clientsAvailable || typeof _sb === 'undefined' || !_sb) return Promise.resolve();
  _clientSaveChain = _clientSaveChain.then(function () { return scSaveClientAndBoat(form, estimateId); }).catch(function () {});
  return _clientSaveChain;
}

/* Stores the ids a client save used in the estimate that save followed, only while that estimate still holds the data the save
   wrote (a newer save of it is left as it is). A failed write changes nothing. */
async function scLinkEstimate(estimateId, form, clientId, boatId) {
  var userId = scSignedInId();
  if (!estimateId || !form.loggedAt || !userId) return;
  if ((form.clientId || '') === clientId && (form.boatId || '') === boatId) return;
  var data = Object.assign({}, form);
  delete data.clientId;
  delete data.boatId;
  if (clientId) data.clientId = clientId;
  if (boatId) data.boatId = boatId;
  try {
    await _sb.from('estimates').update({ estimate_data: data }).eq('id', estimateId).eq('user_id', userId).eq('estimate_data->>loggedAt', form.loggedAt);
  } catch (e) {}
}

async function scSaveClientAndBoat(form, estimateId) {
  var details = scClientFromForm(form);
  if (!scHasDetail(details, SC_CLIENT_FIELDS)) { await scLinkEstimate(estimateId, form, '', ''); return; }
  var gen = _clientGen;
  try {
    var client = scFindClient(form.clientId);
    if (client && !scClientStillLinked(client, details)) client = null;
    if (!client) client = _clients.slice().sort(scByCreated).find(function (c) { return scClientMatch(c, details); }) || null;
    if (client) {
      var mergedClient = scMerge(client, details, SC_CLIENT_FIELDS);
      if (!scSameDetails(client, mergedClient, SC_CLIENT_FIELDS)) client = await scUpdateClient(client.id, mergedClient);
    } else {
      client = await scInsertClient(details);
    }

    var boat = null;
    var boatDetails = scBoatFromForm(form);
    if (scHasDetail(boatDetails, SC_BOAT_FIELDS)) {
      try {
        var own = scBoatsOf(client.id);
        boat = own.find(function (b) { return b.id === form.boatId && scBoatStillLinked(b, boatDetails); }) || own.find(function (b) { return scBoatMatch(b, boatDetails); }) || null;
        if (boat) {
          var mergedBoat = scMerge(boat, boatDetails, SC_BOAT_FIELDS);
          if (!scSameDetails(boat, mergedBoat, SC_BOAT_FIELDS)) boat = await scUpdateBoat(boat.id, mergedBoat);
        } else {
          boat = await scInsertBoat(client.id, boatDetails);
        }
      } catch (boatError) {
        await scLinkEstimate(estimateId, form, client.id, boat ? boat.id : '');
        throw boatError;
      }
    }

    await scLinkEstimate(estimateId, form, client.id, boat ? boat.id : '');
    if (gen === _clientGen) {
      _clientId = client.id;
      _boatId = boat ? boat.id : null;
      scRefreshEstimatorUi();
    }
    scRenderAccountList();
    scStatus('Client saved.', 'ok', 'savedClientStatus', 4000);
  } catch (e) {
    scRenderAccountList();
    scStatus('Estimate saved. The client could not be saved; save again to retry.', 'error', 'savedClientStatus', 8000);
  }
}

/* ── Table calls (each throws on an error) ──────────────── */
async function scInsertClient(details) {
  var res = await _sb.from('clients').insert(scPayload(details, SC_CLIENT_FIELDS)).select().single();
  if (res.error) throw res.error;
  _clients.push(res.data);
  return res.data;
}
async function scUpdateClient(id, details) {
  var res = await _sb.from('clients').update(scPayload(details, SC_CLIENT_FIELDS)).eq('id', id).select().single();
  if (res.error) throw res.error;
  var idx = _clients.findIndex(function (c) { return c.id === id; });
  if (idx > -1) _clients[idx] = res.data;
  return res.data;
}
async function scDeleteClient(id) {
  var res = await _sb.from('clients').delete().eq('id', id);
  if (res.error) throw res.error;
  _clients = _clients.filter(function (c) { return c.id !== id; });
  _clientBoats = _clientBoats.filter(function (b) { return b.client_id !== id; });
  if (_clientId === id) { _clientId = null; _boatId = null; _clientGen++; }
  scRefreshEstimatorUi();
}
async function scInsertBoat(clientId, details) {
  var payload = scPayload(details, SC_BOAT_FIELDS);
  payload.client_id = clientId;
  var res = await _sb.from('client_boats').insert(payload).select().single();
  if (res.error) throw res.error;
  _clientBoats.push(res.data);
  return res.data;
}
async function scUpdateBoat(id, details) {
  var res = await _sb.from('client_boats').update(scPayload(details, SC_BOAT_FIELDS)).eq('id', id).select().single();
  if (res.error) throw res.error;
  var idx = _clientBoats.findIndex(function (b) { return b.id === id; });
  if (idx > -1) _clientBoats[idx] = res.data;
  return res.data;
}
async function scDeleteBoat(id) {
  var res = await _sb.from('client_boats').delete().eq('id', id);
  if (res.error) throw res.error;
  _clientBoats = _clientBoats.filter(function (b) { return b.id !== id; });
  if (_boatId === id) { _boatId = null; _clientGen++; }
  scRefreshEstimatorUi();
}

/* ── My Account: Saved Clients ──────────────────────────── */
var SC_CLIENT_PLACEHOLDERS = { company: 'Company', first_name: 'First name', last_name: 'Last name', phone: 'Phone', email: 'Email' };
var SC_BOAT_PLACEHOLDERS = { name: 'Boat name', make: 'Make', model: 'Model', number: 'Boat #', year: 'Year', hin: 'HIN' };

function scShowAccountSection(on) {
  var el = document.getElementById('acctClients');
  if (el) el.classList.toggle('d-none', !on);
}

function scEditorHtml(fields, placeholders, values, attrs) {
  return '<div class="client-editor" ' + attrs + '>' +
    fields.map(function (f) {
      return '<input type="text" class="est-input" data-field="' + f + '" maxlength="' + (f === 'email' ? SC_EMAIL_LIMIT : SC_LIMIT) +
        '" placeholder="' + placeholders[f] + '" aria-label="' + placeholders[f] + '" value="' + scEscape(values[f] || '') + '" />';
    }).join('') +
    '<button type="button" class="btn-modal-primary client-act" data-act="save-edit">Save</button>' +
    '<button type="button" class="btn-modal-secondary client-act" data-act="cancel-edit">Cancel</button>' +
    '</div>';
}

function scBoatRowHtml(b) {
  if (_clientEditing && _clientEditing.kind === 'boat' && _clientEditing.id === b.id) {
    return scEditorHtml(SC_BOAT_FIELDS, SC_BOAT_PLACEHOLDERS, b, 'data-editor="boat" data-id="' + b.id + '"');
  }
  var meta = [scTrim(b.number), scTrim(b.year), scTrim(b.hin)].filter(Boolean).join(' \u2022 ');
  return '<div class="client-boat" data-boat-id="' + b.id + '">' +
    '<span class="client-boat-info"><span class="lib-ta-name">' + scEscape(scBoatLabel(b)) + '</span>' +
    (meta ? '<span class="lib-ta-meta">' + scEscape(meta) + '</span>' : '') + '</span>' +
    '<span class="client-actions">' +
    '<button type="button" class="btn-modal-secondary client-act" data-act="edit-boat" data-id="' + b.id + '">Edit</button>' +
    '<button type="button" class="btn-modal-secondary client-act" data-act="delete-boat" data-id="' + b.id + '">Delete</button>' +
    '</span></div>';
}

function scClientRowHtml(c) {
  var editing = _clientEditing && _clientEditing.kind === 'client' && _clientEditing.id === c.id;
  var person = [scTrim(c.first_name), scTrim(c.last_name)].filter(Boolean).join(' ');
  var meta = [scTrim(c.company) ? person : '', scTrim(c.phone), scTrim(c.email)].filter(Boolean).join(' \u2022 ');
  var head = editing
    ? scEditorHtml(SC_CLIENT_FIELDS, SC_CLIENT_PLACEHOLDERS, c, 'data-editor="client" data-id="' + c.id + '"')
    : '<div class="client-head"><span class="client-boat-info"><span class="lib-ta-name">' + scEscape(scClientLabel(c)) + '</span>' +
      (meta ? '<span class="lib-ta-meta">' + scEscape(meta) + '</span>' : '') + '</span>' +
      '<span class="client-actions">' +
      '<button type="button" class="btn-modal-secondary client-act" data-act="edit-client" data-id="' + c.id + '">Edit</button>' +
      '<button type="button" class="btn-modal-secondary client-act" data-act="add-boat" data-id="' + c.id + '">Add boat</button>' +
      '<button type="button" class="btn-modal-secondary client-act" data-act="delete-client" data-id="' + c.id + '">Delete</button>' +
      '</span></div>';
  var newBoat = (_clientEditing && _clientEditing.kind === 'new-boat' && _clientEditing.id === c.id)
    ? scEditorHtml(SC_BOAT_FIELDS, SC_BOAT_PLACEHOLDERS, {}, 'data-editor="new-boat" data-id="' + c.id + '"') : '';
  return '<div class="client-item" data-client-id="' + c.id + '">' + head +
    '<div class="client-boats">' + scBoatsNewest(c.id).map(scBoatRowHtml).join('') + newBoat + '</div></div>';
}

function scRenderAccountList() {
  var list = document.getElementById('clientsList');
  if (!list) return;
  var searchEl = document.getElementById('clientsSearch');
  var query = searchEl ? searchEl.value : '';
  var shown = _clients.slice().sort(function (a, b) { return scClientLabel(a).localeCompare(scClientLabel(b)); });
  if (scTrim(query)) shown = shown.filter(function (c) { return scClientMatchesQuery(c, query); });
  var html = '';
  if (_clientEditing && _clientEditing.kind === 'new-client') {
    html += scEditorHtml(SC_CLIENT_FIELDS, SC_CLIENT_PLACEHOLDERS, {}, 'data-editor="new-client"');
  }
  if (!_clients.length && !html) {
    html = '<p class="client-empty">No saved clients yet. They\u2019re added when you save an estimate.</p>';
  }
  list.innerHTML = html + shown.map(scClientRowHtml).join('');
}

function scEditorValues(editor, fields) {
  var out = {};
  fields.forEach(function (f) {
    var el = editor.querySelector('[data-field="' + f + '"]');
    out[f] = el ? el.value : '';
  });
  return scPick(out, fields);
}

async function scAccountClick(e) {
  var btn = e.target.closest('[data-act]');
  if (!btn) return;
  var act = btn.getAttribute('data-act');
  var id = btn.getAttribute('data-id');
  var status = function (msg, type) { scStatus(msg, type, 'clientsStatus'); };
  try {
    if (act === 'edit-client') { _clientEditing = { kind: 'client', id: id }; }
    else if (act === 'edit-boat') { _clientEditing = { kind: 'boat', id: id }; }
    else if (act === 'add-boat') { _clientEditing = { kind: 'new-boat', id: id }; }
    else if (act === 'cancel-edit') { _clientEditing = null; }
    else if (act === 'delete-client') {
      var c = scFindClient(id);
      if (!c) return;
      if (!confirm('Delete ' + scClientLabel(c) + ' and their saved boats? Your saved estimates stay as they are.')) return;
      await scDeleteClient(id);
      status('Deleted.', 'ok');
    } else if (act === 'delete-boat') {
      var b = _clientBoats.find(function (x) { return x.id === id; });
      if (!b) return;
      if (!confirm('Delete ' + scBoatLabel(b) + '? Your saved estimates stay as they are.')) return;
      await scDeleteBoat(id);
      status('Deleted.', 'ok');
    } else if (act === 'save-edit') {
      var editor = btn.closest('[data-editor]');
      var kind = editor.getAttribute('data-editor');
      var targetId = editor.getAttribute('data-id');
      var fields = (kind === 'boat' || kind === 'new-boat') ? SC_BOAT_FIELDS : SC_CLIENT_FIELDS;
      var values = scEditorValues(editor, fields);
      if (!scHasDetail(values, fields)) { status('Enter at least one detail.', 'error'); return; }
      if (kind === 'new-client') await scInsertClient(values);
      else if (kind === 'client') await scUpdateClient(targetId, values);
      else if (kind === 'new-boat') await scInsertBoat(targetId, values);
      else await scUpdateBoat(targetId, values);
      _clientEditing = null;
      scRefreshEstimatorUi();
      status('Saved.', 'ok');
    }
  } catch (err) {
    status(act.indexOf('delete') === 0 ? 'Couldn\u2019t delete. Please try again.' : 'Couldn\u2019t save your change. Please try again.', 'error');
  }
  scRenderAccountList();
}

/* Shows, wires and fills the Saved Clients section of the account modal. */
function refreshSavedClientsAccount() {
  initSavedClientsAccount();
  scShowAccountSection(_clientsAvailable);
  scRenderAccountList();
}

function initSavedClientsAccount() {
  var list = document.getElementById('clientsList');
  if (!list || list.dataset.wired) return;
  list.dataset.wired = '1';
  list.addEventListener('click', scAccountClick);
  var addBtn = document.getElementById('clientsAddBtn');
  if (addBtn) addBtn.addEventListener('click', function () {
    _clientEditing = { kind: 'new-client' };
    scRenderAccountList();
  });
  var search = document.getElementById('clientsSearch');
  if (search) search.addEventListener('input', scRenderAccountList);
}

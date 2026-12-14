/* ============================================================
   MARINE REPAIR ESTIMATOR - estimate.js
   chemcalc.co | Think & Engage LLC
   ============================================================ */

/* -- Session state -- */
var currentView = 'internal'; // 'internal' | 'customer'
var currentPrintStyle = 'summary'; // 'summary' | 'itemized'
var currentFormat = 'summary'; // 'summary' | 'itemized' | 'internal'
var taskCounter = 0;
var currentEstimateId = null; // database id of the saved estimate on screen (null = never saved); Save updates it
var grandTotalValue = 0;

/* setUserTier - called by auth.js after session loads */
function setUserTier(tier) {
  var isPro = tier === 'pro';

  // Pro-feature elements: always visible, but locked (grayed) for free users
  document.querySelectorAll('.pro-feature').forEach(function (el) {
    el.classList.toggle('pro-locked', !isPro);
  });
  // Pro-feature cards: always visible, but locked for free users
  document.querySelectorAll('.pro-feature-card').forEach(function (el) {
    el.classList.toggle('pro-locked-card', !isPro);
  });

  // Update format toggle button labels: show lock icon for free, remove for pro
  var btnFmtItemized = document.getElementById('btnFmtItemized');
  if (btnFmtItemized) btnFmtItemized.innerHTML = isPro ? 'Itemized' : 'Itemized &#128274;';
  var btnFmtInternal = document.getElementById('btnFmtInternal');
  if (btnFmtInternal) btnFmtInternal.innerHTML = 'Internal Copy';

  // Internal summary (logged in, Internal Copy format only)
  updateInternalSummary();

  // Body class for print CSS
  document.body.classList.toggle('free-user', !isPro);
  document.body.classList.toggle('pro-user', isPro);

  // Update estimate number prefix for pro users (from saved biz info)
  if (isPro) {
    var biz = loadBusinessInfo();
    if (biz && biz.prefix) {
      var estNum = document.getElementById('estimateNumber').value;
      var prefixPattern = /^[A-Z0-9]+-/;
      if (prefixPattern.test(estNum)) {
        document.getElementById('estimateNumber').value = estNum.replace(prefixPattern, biz.prefix.toUpperCase() + '-');
      }
    }
    // Pre-fill biz info modal fields
    populateBizInfoModal();
    // Load saved materials library
    if (typeof loadMaterialsLibrary === 'function') loadMaterialsLibrary();
  }

  // Show History nav link for Pro users
  var navHistoryLink = document.getElementById('navHistoryLink');
  if (navHistoryLink) navHistoryLink.classList.toggle('d-none', !isPro);

  // Deposit calculator - Pro only
  showDepositCalc(isPro);

  // Estimate History preview: signed out / free / Pro
  renderHistoryPreview(tier);

  // Populate print header with current data
  populatePrintHeader();

  // Publish the resolved auth state the way every other page does. The nav
  // pill and the saved tier in global-auth.js listen for chemcalc:authchange,
  // which global-account-modal.js fires from its own session check; that check
  // is skipped on this page (auth.js does the session work here), so without
  // this the pill reads the state once, before it has resolved, and stays on
  // "Log In / Sign Up" for a signed-in user. auth.js calls this function after
  // every session change, so this fires on login and logout too.
  try {
    window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: {
      user: (typeof getUser === 'function') ? getUser() : null,
      profile: (typeof getProfile === 'function') ? getProfile() : null
    } }));
  } catch (e) { /* never block the page on this */ }
}

/* -- Print Style Toggle -- */
function setPrintStyle(style) {
  currentPrintStyle = style;
  var btnSummary  = document.getElementById('btnPrintSummary');
  var btnItemized = document.getElementById('btnPrintItemized');
  if (btnSummary)  btnSummary.classList.toggle('active', style === 'summary');
  if (btnItemized) btnItemized.classList.toggle('active', style === 'itemized');
  // Apply mutually exclusive print body classes
  document.body.classList.toggle('print-summary',  style === 'summary');
  document.body.classList.toggle('print-itemized', style === 'itemized');
  document.body.classList.toggle('print-internal', style === 'internal');
}

/* -- Pro-gated action wrappers -- */
function _checkPro() {
  return (typeof isPro === 'function') ? isPro() : false;
}
function proAction(modalId) {
  if (_checkPro()) { openModal(modalId); } else { openModal('upgradeModal'); }
}
function proSaveDraft() {
  if (_checkPro()) { saveDraft(); } else { openModal('upgradeModal'); }
}
function proLoadDraft() {
  if (_checkPro()) { openLoadDraftModal(); } else { openModal('upgradeModal'); }
}
function proSetPrintItemized() {
  if (_checkPro()) { setPrintStyle('itemized'); } else { openModal('upgradeModal'); }
}

/* The internal cost block (your cost, gross profit, margin) is for the
   contractor only: it shows for a logged-in user on the Internal Copy format
   and on no other. Applied when the tier is set and again on every format
   change, so Summary and Itemized never carry it. */
function updateInternalSummary() {
  var el = document.getElementById('internalSummary');
  if (!el) return;
  var loggedIn = false;
  try { loggedIn = (typeof window.isLoggedIn === 'function') ? window.isLoggedIn() : false; } catch(e) {}
  el.classList.toggle('d-none', !(loggedIn && currentFormat === 'internal'));
}

/* -- Consolidated format selector -- */
function setFormat(fmt) {
  currentFormat = fmt;
  // Update pill active state (toolbar + FAP)
  ['summary','itemized','internal'].forEach(function(f) {
    var cap = f.charAt(0).toUpperCase() + f.slice(1);
    var btn = document.getElementById('btnFmt' + cap);
    if (btn) btn.classList.toggle('active', f === fmt);
    var fapBtn = document.getElementById('fapFmt' + cap);
    if (fapBtn) fapBtn.classList.toggle('fap-fmt-active', f === fmt);
  });
  // Body classes for screen + print differentiation
  document.body.classList.toggle('fmt-summary',  fmt === 'summary');
  document.body.classList.toggle('fmt-itemized',  fmt === 'itemized');
  document.body.classList.toggle('fmt-internal',  fmt === 'internal');
  // Apply view + print style
  if (fmt === 'summary') {
    setView('customer');
    setPrintStyle('summary');
  } else if (fmt === 'itemized') {
    setView('customer');
    setPrintStyle('itemized');
  } else { // internal
    setView('internal');
    setPrintStyle('internal');
  }
  updateInternalSummary();
}
function proSetFormat(fmt) {
  if (_checkPro()) { setFormat(fmt); } else { openModal('upgradeModal'); }
}
function proAddToTrello() {
  if (_checkPro()) { addToTrello(); } else { openModal('upgradeModal'); }
}

/* -- Business Info (Pro): saved to and loaded from the Supabase profile -- */
async function saveBusinessInfo() {
  var statusEl = document.getElementById('bizSaveStatus');
  var saveBtn = document.querySelector('#acctPanelBizInfo .btn-modal-primary');
  var say = function (kind, msg, ms) { if (typeof window.setSaveStatus === 'function') window.setSaveStatus(statusEl, kind, msg, ms); };

  var biz = {
    name:    document.getElementById('bizName').value.trim(),
    tagline: document.getElementById('bizTagline').value.trim(),
    phone:   document.getElementById('bizPhone').value.trim(),
    email:   document.getElementById('bizEmail').value.trim(),
    website: document.getElementById('bizWebsite').value.trim(),
    address: document.getElementById('bizAddress').value.trim(),
    prefix:  document.getElementById('bizPrefix').value.trim().toUpperCase(),
    logoUrl: document.getElementById('bizLogoUrl').value.trim(),
    customTerms: document.getElementById('bizCustomTerms').value.trim()
  };
  // Always save to localStorage as fast local cache
  localStorage.setItem('chemcalc_biz_info', JSON.stringify(biz));

  // Apply prefix to current estimate number
  if (biz.prefix) {
    var estNum = document.getElementById('estimateNumber').value;
    var prefixPattern = /^[A-Z0-9]+-/;
    if (prefixPattern.test(estNum)) {
      document.getElementById('estimateNumber').value = estNum.replace(prefixPattern, biz.prefix + '-');
    }
  }

  populatePrintHeader();

  // Save biz info + Trello settings to Supabase so it travels with the user
  var user = (typeof getUser === 'function') ? getUser() : null;
  if (!(user && _sb)) {
    // Not logged in - at least update in-memory Trello state
    if (typeof trelloCollectSettings === 'function') trelloCollectSettings();
    say('info', 'Saved on this device only. Sign in to keep it with your account.', 6000);
    return;
  }

  var profileUpdate = {
    biz_name:     biz.name,
    biz_tagline:  biz.tagline,
    biz_phone:    biz.phone,
    biz_email:    biz.email,
    biz_website:  biz.website,
    biz_address:  biz.address,
    biz_prefix:   biz.prefix,
    biz_logo_url: biz.logoUrl,
    biz_custom_terms: biz.customTerms
  };
  // Merge Trello settings if available
  if (typeof trelloCollectSettings === 'function') Object.assign(profileUpdate, trelloCollectSettings());

  // Wait for the database and say what happened: a rejected save used to show "Saved!" anyway
  say('pending', 'Saving\u2026');
  if (saveBtn) saveBtn.disabled = true;
  var failure = '';
  try {
    var res = await _sb.from('profiles').update(profileUpdate).eq('id', user.id);
    if (res.error) failure = res.error.message || 'unknown error';
  } catch (e) {
    failure = (e && e.message) || 'network error';
  }
  if (saveBtn) saveBtn.disabled = false;

  if (failure) {
    console.warn('Profile save error:', failure);
    say('error', 'Couldn\u2019t save your changes (' + failure + '). Please try again.');
    return;
  }

  // loadBusinessInfo() and trelloInit() read the profile held in memory, which a save does not refresh: bring it up to date
  // (Business Info AND Trello columns) so the printed header shows what was just saved and reopening the account modal
  // does not reset the Trello connection to its old values, which the next save would then write back
  var live = (typeof getProfile === 'function') ? getProfile() : null;
  if (live) { Object.assign(live, profileUpdate); populatePrintHeader(); }

  // the logo copy (Pro only): a new or changed address is copied now, a cleared address has its copy removed
  var saved = function () { say('ok', '\u2713 Saved to your account', 5000); };
  var need = live ? logoCopyNeeded(live, Date.now()) : 'none';
  var isProNow = (typeof window.isPro === 'function') ? window.isPro() : false;
  if (need === 'none') {
    if (live && isProNow && String(live.biz_logo_url || '').trim() !== '' && !logoAddressUsable(live.biz_logo_url)) {
      say('info', 'Saved. Logo links must start with https:// and be no longer than 2000 characters to be copied. Your logo may be left out of PDFs attached to Trello.', 12000);
    } else {
      saved();
    }
    return;
  }
  say('pending', need === 'make' ? 'Copying your logo...' : 'Removing your old logo copy...');
  if (saveBtn) saveBtn.disabled = true;
  var copied;
  try {
    copied = await logoImportCopy(25000);
  } catch (e) {
    copied = { ok: false, reason: 'ChemCalc could not copy the logo right now' };
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
  if (copied && copied.ok) saved();
  else if (need === 'make') say('info', 'Saved. Your logo could not be copied (' + ((copied && copied.reason) || 'ChemCalc could not copy the logo right now') + '). Your logo may be left out of PDFs attached to Trello.', 12000);
  else say('info', 'Saved. Your old logo copy could not be removed; Save again to retry.', 12000);
}

function loadBusinessInfo() {
  // The Supabase profile (already loaded into currentProfile by auth.js) is the only source. With no business name and
  // no custom terms there is no business info, and this returns null.
  var profile = (typeof getProfile === 'function') ? getProfile() : null;
  if (profile && (profile.biz_name || profile.biz_custom_terms)) {
    return {
      name:    profile.biz_name    || '',
      tagline: profile.biz_tagline || '',
      phone:   profile.biz_phone   || '',
      email:   profile.biz_email   || '',
      website: profile.biz_website || '',
      address: profile.biz_address || '',
      prefix:  profile.biz_prefix  || '',
      logoUrl: profile.biz_logo_url || '',   // what the user pasted: the Business Info form shows this
      // what to DRAW: the ChemCalc copy while it was made from the address that is saved now, otherwise the pasted address
      logoSrc: (profile.biz_logo_copy_url && profile.biz_logo_copy_source === profile.biz_logo_url) ? profile.biz_logo_copy_url : (profile.biz_logo_url || ''),
      customTerms: profile.biz_custom_terms || ''
    };
  }
  return null;
}

/* -- The logo copy (Pro): the logo-import function copies the image at the saved Logo URL into ChemCalc's own storage -- */
var LOGO_COPY_REFRESH_DAYS = 30;   // mirrors REFRESH_DAYS in the function: an older copy is made again
var LOGO_ADDRESS_MAX_CHARS = 2000; // mirrors MAX_ADDRESS_CHARS: the function refuses anything longer or not https
var LOGO_IMPORT_FUNCTION = 'logo-import';
var LOGO_GENERIC_REASON = 'ChemCalc could not copy the logo right now';
// the error codes the function sends (its own message is shown only for these)
var LOGO_ERROR_CODES = ['unauthorized', 'pro_required', 'pro_check_failed', 'method', 'bad_address', 'blocked', 'folder_link', 'fetch_failed', 'site_refused',
  'not_image', 'too_large', 'too_many_pixels', 'limit', 'limit_day', 'changed', 'storage_failed', 'db_unavailable', 'auth_unavailable', 'config', 'internal'];
var _logoInflight = null;   // { address, promise }: one request per address at a time

/* true only for an address the function can accept: https, and at most 2000 characters as stored (a refused call still counts toward its limits) */
function logoAddressUsable(raw) {
  raw = (raw === null || raw === undefined) ? '' : String(raw);
  return raw.length <= LOGO_ADDRESS_MAX_CHARS && /^https:\/\//i.test(raw.trim());
}

/* 'make', 'clear' or 'none'. Free users are always 'none' (the function would refuse them). The function compares the RAW string. */
function logoCopyNeeded(profile, nowMs) {
  var pro = (typeof window.isPro === 'function') ? window.isPro() : false;
  if (!pro || !profile) return 'none';
  if (nowMs === undefined || nowMs === null) nowMs = Date.now();
  var raw = (profile.biz_logo_url === null || profile.biz_logo_url === undefined) ? '' : String(profile.biz_logo_url);
  var hasCopy = !!profile.biz_logo_copy_url;
  if (raw.trim() === '') return hasCopy ? 'clear' : 'none';
  if (!logoAddressUsable(raw)) return 'none';
  if (hasCopy && profile.biz_logo_copy_source === raw) {
    var at = Date.parse(profile.biz_logo_copied_at);
    if (nowMs - at < LOGO_COPY_REFRESH_DAYS * 86400000) return 'none';   // an unreadable date is NaN: the comparison is false, so the copy is made again
  }
  return 'make';
}

// the function's own sentence, cleaned for the inside of brackets (no address, no long token, no final period, first letter lower-case)
function _logoReasonText(message) {
  var t = String(message || '').replace(/https?:\/\/\S+/gi, '').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '').slice(0, 160);
  if (!t) return '';
  return /^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
}

async function _logoImportRun(timeoutMs) {
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs);
  var res;
  try {
    res = await _sb.functions.invoke(LOGO_IMPORT_FUNCTION, { body: {}, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    return { ok: false, reason: ctrl.signal.aborted ? 'it took too long' : LOGO_GENERIC_REASON };
  }
  clearTimeout(timer);
  if (ctrl.signal.aborted) return { ok: false, reason: 'it took too long' };
  if (res && res.error) {
    var detail = null, ctx = res.error.context;
    if (ctx && typeof ctx.status === 'number') { try { detail = await ctx.json(); } catch (e) { detail = null; } }   // a gateway failure has no JSON body
    // the function's sentence only when the body is the function's own shape: an `error` field that is one of its codes
    if (detail && typeof detail === 'object' && typeof detail.error === 'string' && LOGO_ERROR_CODES.indexOf(detail.error) !== -1) {
      var own = _logoReasonText(detail.message);
      if (own) return { ok: false, reason: own };
    }
    return { ok: false, reason: LOGO_GENERIC_REASON };
  }
  var out = res && res.data;
  if (!out || out.ok !== true || typeof out.status !== 'string') return { ok: false, reason: LOGO_GENERIC_REASON };

  // apply an answer only if it is for the address the user has NOW (the server already refuses a changed address, but a late answer is not trusted)
  var live = (typeof getProfile === 'function') ? getProfile() : null;
  if (!live) return { ok: false, reason: LOGO_GENERIC_REASON };
  var current = (live.biz_logo_url === null || live.biz_logo_url === undefined) ? '' : String(live.biz_logo_url);
  var changed = { ok: false, reason: 'the address changed while it was being copied' };
  if (out.status === 'removed' || out.status === 'none') {
    if (current.trim() !== '') return changed;
    live.biz_logo_copy_url = null; live.biz_logo_copy_source = null; live.biz_logo_copied_at = null;
  } else if (out.status === 'copied' || out.status === 'unchanged') {
    if (typeof out.copyUrl !== 'string' || !/^https:\/\//i.test(out.copyUrl) || typeof out.source !== 'string') return { ok: false, reason: LOGO_GENERIC_REASON };
    if (out.source !== current) return changed;
    live.biz_logo_copy_url = out.copyUrl; live.biz_logo_copy_source = out.source; live.biz_logo_copied_at = new Date().toISOString();
  } else {
    return { ok: false, reason: LOGO_GENERIC_REASON };
  }
  populatePrintHeader();   // #printLogoImg now draws the copy
  return { ok: true, status: out.status, copyUrl: (typeof out.copyUrl === 'string' ? out.copyUrl : null), source: (typeof out.source === 'string' ? out.source : null) };
}

/* Ask the function to copy (or clear) the logo for the saved address. Never throws. Resolves { ok: true, status, copyUrl, source } or { ok: false, reason }.
   One request per address at a time: a second call for the SAME address shares the first; a call for a DIFFERENT address waits for the first to settle. */
function logoImportCopy(timeoutMs) {
  var user = (typeof getUser === 'function') ? getUser() : null;
  if (typeof _sb === 'undefined' || !_sb || !user) return Promise.resolve({ ok: false, reason: 'not signed in' });
  var live = (typeof getProfile === 'function') ? getProfile() : null;
  var address = (live && live.biz_logo_url !== null && live.biz_logo_url !== undefined) ? String(live.biz_logo_url) : '';
  if (_logoInflight && _logoInflight.address === address) return _logoInflight.promise;
  var before = _logoInflight ? _logoInflight.promise : Promise.resolve();
  var entry = { address: address, promise: null };
  entry.promise = before.then(function () {
    return _logoImportRun(timeoutMs).catch(function () { return { ok: false, reason: LOGO_GENERIC_REASON }; });
  }).then(function (r) {
    if (_logoInflight === entry) _logoInflight = null;
    return r;
  });
  _logoInflight = entry;
  return entry.promise;
}
window.logoImportCopy = logoImportCopy;

function populateBizInfoModal() {
  // With no business info there is nothing to fill in, but the Trello state below still has to be restored: a Business
  // Info save writes the Trello board and list back to the profile, so unrestored they would be saved blank.
  var biz = loadBusinessInfo() || {};
  var fields = {
    bizName: biz.name, bizTagline: biz.tagline, bizPhone: biz.phone,
    bizEmail: biz.email, bizWebsite: biz.website, bizAddress: biz.address,
    bizPrefix: biz.prefix, bizLogoUrl: biz.logoUrl, bizCustomTerms: biz.customTerms
  };
  Object.keys(fields).forEach(function (id) {
    var el = document.getElementById(id);
    if (el && fields[id]) el.value = fields[id];
  });
  // Restore Trello UI from saved profile
  if (typeof trelloInit === 'function') {
    var profile = (typeof getProfile === 'function') ? getProfile() : null;
    trelloInit(profile);
  }
}

/* -- Populate print header with live estimate + biz data -- */
function populatePrintHeader() {
  var isPro = (typeof window.isPro === 'function') ? window.isPro() : false;
  var biz = isPro ? loadBusinessInfo() : null;

  // Estimate meta
  var estNum = document.getElementById('estimateNumber').value;
  var estDate = getEstDate('estimateDate');
  var estValid = getEstDate('estimateValidUntil');
  // Estimate name (optional — shown below REPAIR ESTIMATE title on PDF)
  var estNameEl = document.getElementById('estimateName');
  var estName   = estNameEl ? estNameEl.value.trim() : '';
  var nameBlock = document.getElementById('printEstNameBlock');
  if (nameBlock) {
    nameBlock.textContent = estName;
    nameBlock.style.display = estName ? '' : 'none';
  }
  setText('printEstNum',   estNum   ? 'Est. #' + estNum : '');
  setText('printEstDate',  estDate  ? 'Date: ' + estDate : '');
  setText('printEstValid', estValid ? 'Valid until: ' + estValid : '');

  // Company info (pro): a Pro user with no business info gets blank fields, not whatever was drawn last
  if (isPro) {
    var co = biz || {};
    setText('printCompanyName',    co.name    || '');
    setText('printCompanyTagline', co.tagline || '');
    setText('printCompanyPhone',   co.phone   || '');
    setText('printCompanyEmail',   co.email   || '');
    setText('printCompanyWebsite', co.website || '');
    setText('printCompanyAddress', co.address || '');
    // Logo
    var logoEl = document.getElementById('printLogoImg');
    if (logoEl) {
      if (co.logoSrc || co.logoUrl) logoEl.src = co.logoSrc || co.logoUrl;
      else logoEl.removeAttribute('src');
    }
  }

  // Terms & Conditions: a Pro user's own text replaces the standard paragraph (textContent, so it is plain text; the
  // .legal-text--custom class keeps its line breaks). With none, or not Pro, the standard paragraph from the page is back.
  var legalEl = document.getElementById('legalText');
  if (legalEl) {
    if (legalEl.getAttribute('data-default-text') === null) legalEl.setAttribute('data-default-text', legalEl.textContent);
    var customTerms = (biz && biz.customTerms) ? biz.customTerms : '';
    legalEl.textContent = customTerms || legalEl.getAttribute('data-default-text');
    legalEl.classList.toggle('legal-text--custom', !!customTerms);
  }

  // Signature caption: a Pro user's own business name replaces "Think & Engage LLC"; falls back to the
  // default for free tier or a Pro user who hasn't set a business name.
  var sigRepEl = document.getElementById('sigRepCaption');
  if (sigRepEl) {
    if (sigRepEl.getAttribute('data-default-text') === null) sigRepEl.setAttribute('data-default-text', sigRepEl.textContent);
    sigRepEl.textContent = (biz && biz.name) ? ('Authorized Representative, ' + biz.name) : sigRepEl.getAttribute('data-default-text');
  }
}

function setText(id, val) {
  var el = document.getElementById(id);
  if (el) el.textContent = val;
}

/* -- Phone auto-formatter: produces (xxx) xxx-xxxx as user types -- */
function fmtPhone(input) {
  var digits = input.value.replace(/\D/g, '').slice(0, 10);
  var fmt = '';
  if (digits.length > 0) fmt = '(' + digits.slice(0, 3);
  if (digits.length >= 4) fmt += ') ' + digits.slice(3, 6);
  if (digits.length >= 7) fmt += '-' + digits.slice(6, 10);
  input.value = fmt;
}

/* -- Email validator: clears field and shows error if invalid on blur -- */
function validateEmail(input) {
  var val = input.value.trim();
  if (!val) return; // blank is fine
  var valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
  var errEl = document.getElementById('clientEmailError');
  if (!valid) {
    input.value = '';
    if (errEl) { errEl.style.display = ''; setTimeout(function(){ errEl.style.display = 'none'; }, 3000); }
  } else {
    if (errEl) errEl.style.display = 'none';
  }
}

/* -- Affiliate links map (keyed from affiliate_links.js globals) -- */
function getAffiliateLink(key) {
  if (typeof affiliateLinksData !== 'undefined' && affiliateLinksData[key]) {
    return affiliateLinksData[key].url;
  }
  return null;
}

/* -- Init -- */
// -- Help popover toggle --
function showHelp(id, iconEl) {
  var el = document.getElementById(id);
  if (!el) return;
  var isOpen = el.classList.contains('help-popover--open');
  document.querySelectorAll('.help-popover--open').forEach(function(p) {
    p.classList.remove('help-popover--open');
  });
  if (!isOpen) {
    var rect = iconEl.getBoundingClientRect();
    el.style.top = (rect.bottom + 8) + 'px';
    el.style.right = (window.innerWidth - rect.right) + 'px';
    el.classList.add('help-popover--open');
    // Keep it fully on screen (it is position:fixed, so the page cannot scroll it into view): below the icon if it fits,
    // else above the icon, else clamped with an 8px margin. Horizontally it stays anchored to the icon's right edge.
    var vw = document.documentElement.clientWidth, vh = window.innerHeight, m = 8;
    var pop = el.getBoundingClientRect();
    var top = rect.bottom + 8;
    if (top + pop.height + m > vh) top = rect.top - 8 - pop.height;
    top = Math.max(m, Math.min(top, vh - pop.height - m));
    var left = Math.max(m, Math.min(rect.right - pop.width, vw - pop.width - m));
    el.style.top = top + 'px';
    el.style.right = (window.innerWidth - (left + pop.width)) + 'px';
  }
}
document.addEventListener('click', function(e) {
  if (!e.target.classList.contains('help-icon')) {
    document.querySelectorAll('.help-popover--open').forEach(function(p) {
      p.classList.remove('help-popover--open');
    });
  }
});

/* Summary rail (screen, 1024px and up): always sticky. style.css gives it top: min(6rem, --est-rail-fit). This sets --est-rail-fit
   to (window height - rail height - 8px): when the rail fits that is larger than 6rem and nothing changes; when the rail is
   taller than the window it is negative, which pins the rail's BOTTOM edge 8px above the window bottom so the Total and the
   buttons stay on screen while the page scrolls. The custom property does not change the rail's height, so there is no
   feedback loop. Cleared below 1024px, where the rail has no box. */
function initRailMode() {
  var rail = document.querySelector('.est-rail');
  if (!rail || !window.matchMedia) return;
  var wide = window.matchMedia('screen and (min-width: 1024px)');
  function update() {
    if (!wide.matches) { rail.style.removeProperty('--est-rail-fit'); return; }
    var fit = (document.documentElement.clientHeight - rail.offsetHeight - 8) + 'px';
    if (rail.style.getPropertyValue('--est-rail-fit') !== fit) rail.style.setProperty('--est-rail-fit', fit);
  }
  window.addEventListener('resize', update);
  if (wide.addEventListener) wide.addEventListener('change', update);
  if (window.ResizeObserver) new ResizeObserver(update).observe(rail);
  update();
}

document.addEventListener('DOMContentLoaded', function () {
  initEstimate();
  initRailMode();
  checkExpiry();
  // auth.js initializes session and calls setUserTier()
  if (typeof authInit === 'function') authInit();

  // Auto-load duplicate from sessionStorage (used by History page Copy button)
  var urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('duplicate') === '1') {
    var dupData = sessionStorage.getItem('chemcalc_duplicate');
    if (dupData) {
      sessionStorage.removeItem('chemcalc_duplicate');
      try {
        var parsed = JSON.parse(dupData);
        // Wait for the account (as ?draft= does) so a Pro user's business prefix is known when the new number is made;
        // if the account is slow, setUserTier() swaps the EST- prefix when it does arrive.
        whenAuthReady(function () {
          var orig = parsed.estimateNumber;
          var today = new Date();
          var num = newEstimateNumber();
          while (num === orig) num = newEstimateNumber();
          parsed.estimateNumber = num;
          parsed.estimateDate = formatDate(today);
          parsed.estimateValidUntil = formatDate(addDays(today, 10));
          loadDraft(parsed);
        });
      } catch(e) { console.warn('Duplicate load failed:', e); }
    }
  }

  // Auto-load estimate from ?draft=UUID URL param (used by Trello card links)
  var draftId = urlParams.get('draft');
  if (draftId) {
    // Wait for auth session to be ready before loading
    var _draftLoadAttempts = 0;
    var _draftLoadInterval = setInterval(function () {
      _draftLoadAttempts++;
      if (typeof window.loadEstimateById === 'function' && typeof window.isLoggedIn === 'function' && window.isLoggedIn()) {
        clearInterval(_draftLoadInterval);
        window.loadEstimateById(draftId).then(function (data) {
          if (data) {
            loadDraft(data, draftId);
          } else {
            console.warn('Draft not found or access denied for id:', draftId);
          }
        });
      } else if (_draftLoadAttempts > 40) {
        clearInterval(_draftLoadInterval); // give up after 4s
      }
    }, 100);
  } else {
    // Default: blank estimate, no task pre-added - user clicks Add Task
  }

  // Init typeahead observer for material/paint name inputs
  if (typeof initTypeaheadObserver === 'function') initTypeaheadObserver();

  // Load materials library immediately on page load (will no-op if not logged in)
  if (typeof loadMaterialsLibrary === 'function') loadMaterialsLibrary();

  // Fill the Scope of Work template dropdown as soon as task_presets.js has its rows (retries briefly)
  if (typeof populateScopeSnippetOptions === 'function') populateScopeSnippetOptions();
});

/* New estimate number: EST-YYYYMMDD-#### (four random digits). newEstimateNumber() also applies a Pro user's business prefix. */
function generateEstimateNumber() {
  var now = new Date();
  return 'EST-' + now.getFullYear() +
    pad(now.getMonth() + 1) + pad(now.getDate()) + '-' +
    Math.floor(1000 + Math.random() * 9000);
}
function newEstimateNumber() {
  var num = generateEstimateNumber();
  var isPro = (typeof window.isPro === 'function') ? window.isPro() : false;
  var biz = isPro ? loadBusinessInfo() : null;
  if (biz && biz.prefix) num = num.replace(/^[A-Z0-9]+-/, biz.prefix.toUpperCase() + '-');
  return num;
}

/* Run fn once the account is loaded (polls up to 4 s, then runs anyway so a guest or a slow account never blocks the page). */
function whenAuthReady(fn) {
  var tries = 0;
  var t = setInterval(function () {
    tries++;
    var ready = (typeof window.isLoggedIn === 'function' && window.isLoggedIn());
    if (ready || tries > 40) { clearInterval(t); fn(); }
  }, 100);
}

function initEstimate() {
  var now = new Date();
  document.getElementById('estimateNumber').value = newEstimateNumber();
  setEstDate('estimateDate', formatDate(now));
  setEstDate('estimateValidUntil', formatDate(addDays(now, 10)));
  // Populate print header once dates are set
  setTimeout(populatePrintHeader, 0);
  // Apply initial format so body classes are set correctly
  setFormat('internal');
  initSortable();
}

/* The banner follows the dates: shown only once the valid-until day has fully passed (valid THROUGH the end of that day). */
function checkExpiry() {
  var warn = document.getElementById('expiryWarning');
  var p = parseMdy(getEstDate('estimateValidUntil'));
  if (!p) { warn.classList.add('d-none'); return; }
  var firstExpiredMoment = new Date(p.y, p.m - 1, p.d + 1);
  warn.classList.toggle('d-none', new Date() < firstExpiredMoment);
}

/* -- Estimate date + valid-until: native date inputs (value YYYY-MM-DD) whose stored/printed/shared form stays MM/DD/YYYY -- */
function parseMdy(s) {
  var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s || '');
  if (!m) return null;
  var y = +m[3], mo = +m[1], d = +m[2];
  var t = new Date(y, mo - 1, d);
  if (y < 2000 || y > 2100 || t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return null;
  return { y: y, m: mo, d: d };
}
function mdyToIso(s) {
  var p = parseMdy(s);
  return p ? p.y + '-' + pad(p.m) + '-' + pad(p.d) : '';
}
function isoToMdy(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return '';
  var mdy = m[2] + '/' + m[3] + '/' + m[1];
  return parseMdy(mdy) ? mdy : '';
}
function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function getEstDate(id) { return isoToMdy(document.getElementById(id).value); }
function setEstDate(id, mdy) {
  var el = document.getElementById(id);
  el.value = mdyToIso(mdy);
  el.setAttribute('data-good', el.value);   // last accepted value, restored if the user enters something invalid
}
/* onchange of either date input. Invalid or empty input reverts to the last good value. */
function onEstDateChange(el) {
  var mdy = isoToMdy(el.value);
  if (!mdy) { el.value = el.getAttribute('data-good') || ''; return; }
  el.setAttribute('data-good', el.value);
  if (el.id === 'estimateDate') {
    var p = parseMdy(mdy);
    setEstDate('estimateValidUntil', formatDate(addDays(new Date(p.y, p.m - 1, p.d), 10)));
  }
  checkExpiry();
  populatePrintHeader();
}

/* -- View toggle -- */
function setView(view) {
  currentView = view;
  if (view === 'customer') {
    document.body.classList.add('customer-view');
  } else {
    document.body.classList.remove('customer-view');
  }
  updateSummary();
}

/* -- Add material row -- */
/* restoreRowMarkup is true only from loadDraft: a saved row keeps its own saved markup (0 included). Every other caller
   (Add Item, preset merge) takes the global field's value. A blank or non-numeric global field falls back to 40; 0 is a real value. */
function addRow(bodyId, markupId, subtotalId, sumId, prefill, restoreRowMarkup) {
  var tbody = document.getElementById(bodyId);
  var markupPct = parseFloat(document.getElementById(markupId).value);
  if (!isFinite(markupPct)) markupPct = 40;
  if (restoreRowMarkup && prefill) {
    var saved = parseFloat(prefill.markup);
    if (isFinite(saved) && saved >= 0) markupPct = saved;
  }
  var item = prefill || { name: '', cost: 0, qty: 1, source: 'wm', affKey: null };

  var tr = document.createElement('tr');
  tr.setAttribute('data-source', item.source || 'wm');
  tr.setAttribute('data-affkey', item.affKey || '');

  var retailPrice = item.cost * (1 + markupPct / 100);
  var lineTotal = retailPrice * (item.qty || 1);
  var buyHtml = buildBuyLink(item.affKey, item.source);

  tr.innerHTML =
    '<td class="col-drag d-print-none"><span class="drag-handle">&#9776;</span></td>' +
    '<td><input type="text" class="item-name-input" value="' + escHtml(item.name) + '" oninput="recalcRow(this)" placeholder="Item name" /><span class="print-mirror item-name-print">' + escHtml(item.name) + '</span></td>' +
    '<td class="col-cost"><input type="number" class="cost-input" value="' + (item.cost || '') + '" min="0" step="0.01" oninput="recalcRow(this)" placeholder="0.00" /></td>' +
    '<td class="col-markup"><input type="number" class="markup-row-input" value="' + markupPct + '" min="0" max="500" step="1" oninput="recalcRow(this)" /></td>' +
    '<td class="col-retail"><span class="retail-display">' + fmtCurrency(retailPrice) + '</span></td>' +
    '<td class="col-qty"><input type="number" class="qty-input" value="' + (item.qty || 1) + '" min="0" step="0.01" oninput="recalcRow(this)" /></td>' +
    '<td class="col-total"><span class="line-total-display">' + fmtCurrency(lineTotal) + '</span></td>' +
    '<td class="col-actions d-print-none">' +
      buyHtml +
      '<button class="btn-save-lib" onclick="saveRowToLibrary(this)" title="Save to My Library">&#9733;</button>' +
      '<button class="btn-del-row" onclick="delRow(this, \'' + subtotalId + '\', \'' + sumId + '\')" title="Remove">&#10005;</button>' +
    '</td>';

  tbody.appendChild(tr);
  recalcSection(bodyId, markupId, subtotalId, sumId);
}

function buildBuyLink(affKey, source) {
  var url = affKey ? getAffiliateLink(affKey) : null;
  if (url) {
    var reportBtn = '<button class="btn-report-link" onclick="reportBrokenLink(\'' + escHtml(affKey) + '\')" title="Report missing or broken link">&#9888;</button>';
    return '<a href="' + url + '" target="_blank" rel="noopener" class="buy-link">Buy</a>' + reportBtn;
  }
  return '<span class="buy-link-none">-</span>';
}

/* -- Report broken/missing affiliate link -- */
function reportBrokenLink(affKey) {
  var data = (typeof affiliateLinksData !== 'undefined' && affiliateLinksData[affKey]) ? affiliateLinksData[affKey] : {};
  var productName = data.name || affKey;
  var productUrl = data.url || 'No URL found';
  var profile = (typeof getProfile === 'function') ? getProfile() : null;
  var user = (typeof getUser === 'function') ? getUser() : null;
  var params = new URLSearchParams({
    subject: 'Broken Link Report',
    product: productName,
    affKey: affKey,
    url: productUrl
  });
  if (profile && profile.full_name) params.set('name', profile.full_name);
  if (user && user.email) params.set('email', user.email);
  window.open('/contact.html?' + params.toString(), '_blank');
}

/* -- Drag-and-drop reordering (SortableJS) -- */
function initSortable() {
  // SortableJS comes from a CDN that some networks block. Without it only drag-to-reorder is missing.
  if (typeof Sortable === 'undefined') {
    if (!initSortable.warned) { initSortable.warned = true; console.warn('Drag-to-reorder is unavailable: the SortableJS library did not load.'); }
    return;
  }
  // Materials table rows
  var matBody = document.getElementById('materialsBody');
  if (matBody && !matBody._sortable) {
    matBody._sortable = Sortable.create(matBody, {
      animation: 150,
      handle: '.drag-handle',
      onEnd: function() { recalcSection('materialsBody','materialsMarkup','materialsSubtotal','sumMaterials'); }
    });
  }
  // Repair cards (reorder entire tasks)
  var tasksContainer = document.getElementById('tasksContainer');
  if (tasksContainer && !tasksContainer._sortable) {
    tasksContainer._sortable = Sortable.create(tasksContainer, {
      animation: 150,
      handle: '.drag-handle-card',
      onEnd: function() { updateLaborSummary(); }
    });
  }
  // Task rows within each repair card
  document.querySelectorAll('.repair-task-table tbody').forEach(function(tbody) {
    if (!tbody._sortable) {
      tbody._sortable = Sortable.create(tbody, {
        animation: 150,
        handle: '.drag-handle',
        onEnd: function() {
          var id = tbody.closest('.repair-card').getAttribute('data-task-id');
          recalcTask(parseInt(id));
        }
      });
    }
  });
}

function recalcRow(input) {
  var tr = input.closest('tr');
  var cost = parseFloat(tr.querySelector('.cost-input').value) || 0;
  var markup = parseFloat(tr.querySelector('.markup-row-input').value) || 0;
  var qty = parseFloat(tr.querySelector('.qty-input').value) || 0;
  var retail = cost * (1 + markup / 100);
  var total = retail * qty;
  tr.querySelector('.retail-display').textContent = fmtCurrency(retail);
  tr.querySelector('.line-total-display').textContent = fmtCurrency(total);

  // Determine which section this row belongs to
  var tbody = tr.closest('tbody');
  if (tbody) {
    var bodyId = tbody.id;
    if (bodyId === 'materialsBody') recalcSection('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials');
  }
}

function recalcSection(bodyId, markupId, subtotalId, sumId) {
  var rows = document.querySelectorAll('#' + bodyId + ' tr');
  var subtotal = 0;
  var costTotal = 0;
  rows.forEach(function (tr) {
    var cost = parseFloat(tr.querySelector('.cost-input') ? tr.querySelector('.cost-input').value : 0) || 0;
    var markup = parseFloat(tr.querySelector('.markup-row-input') ? tr.querySelector('.markup-row-input').value : 0) || 0;
    var qty = parseFloat(tr.querySelector('.qty-input') ? tr.querySelector('.qty-input').value : 0) || 0;
    var retail = cost * (1 + markup / 100);
    subtotal += retail * qty;
    costTotal += cost * qty;
  });
  document.getElementById(subtotalId).textContent = fmtCurrency(subtotal);
  if (document.getElementById(sumId)) {
    document.getElementById(sumId).textContent = fmtCurrency(subtotal);
  }
  updateSummary();
}

function delRow(btn, subtotalId, sumId) {
  var tr = btn.closest('tr');
  var tbody = tr.closest('tbody');
  tr.remove();
  var bodyId = tbody.id;
  if (bodyId === 'materialsBody') recalcSection('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials');
}

/* -- Markup global change -- */
document.addEventListener('input', function (e) {
  if (e.target.id === 'materialsMarkup') {
    applyGlobalMarkup('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials');
  } else if (e.target.id === 'hourlyRate') {
    recalcAllTasks();
  }
});

function applyGlobalMarkup(bodyId, markupId, subtotalId, sumId) {
  var markup = parseFloat(document.getElementById(markupId).value) || 0;
  var rows = document.querySelectorAll('#' + bodyId + ' tr');
  rows.forEach(function (tr) {
    var inp = tr.querySelector('.markup-row-input');
    if (inp) { inp.value = markup; recalcRow(inp); }
  });
  recalcSection(bodyId, markupId, subtotalId, sumId);
}

/* -- Repair task cards -- */
function addRepairTask(taskName, taskList) {
  taskCounter++;
  var id = taskCounter;
  var name = taskName || 'Repair Task ' + id;
  var tasks = taskList || [
    { name: 'Getting Ready', hours: 0.5 },
    { name: 'Mask', hours: 0.5 },
    { name: 'Grind', hours: 1.0 },
    { name: 'Cut Cloth', hours: 0.5 },
    { name: 'Glass', hours: 1.0 },
    { name: 'Fill & Shape', hours: 1.5 },
    { name: 'Match', hours: 0.5 },
    { name: 'Shoot Gel Coat', hours: 1.0 },
    { name: 'Wet Sand & Buff', hours: 1.5 },
    { name: 'Cleanup', hours: 0.5 },
    { name: 'Driving', hours: 0.5 }
  ];

  var card = document.createElement('div');
  card.className = 'repair-card';
  card.id = 'repairCard' + id;
  card.setAttribute('data-task-id', id);

  var rowsHtml = '';
  tasks.forEach(function (t) {
    var rate = hourlyRateOrDefault(document.getElementById('hourlyRate').value);
    var price = t.hours * rate;
    rowsHtml +=
      '<tr>' +
      '<td class="col-drag d-print-none"><span class="drag-handle">&#9776;</span></td>' +
      '<td><input type="text" value="' + escHtml(t.name) + '" oninput="recalcTask(' + id + ')" /></td>' +
      '<td><input type="number" class="task-hours" value="' + t.hours + '" min="0" step="0.25" oninput="recalcTask(' + id + ')" /></td>' +
      '<td><span class="task-price-display">' + fmtCurrency(price) + '</span></td>' +
      '<td class="d-print-none"><button class="btn-del-row" onclick="delTaskRow(this,' + id + ')" title="Remove">&#10005;</button></td>' +
      '</tr>';
  });

  card.innerHTML =
    '<div class="repair-card-header">' +
      '<span class="drag-handle-card">&#9776;</span>' +
      '<input type="text" class="repair-name-input" value="' + escHtml(name) + '" oninput="updateLaborSummary()" placeholder="Repair name" />' +
      '<div class="repair-card-actions d-print-none">' +
        '<button class="btn-save-template d-print-none" onclick="saveTaskAsTemplate(' + id + ')" title="Save as My Template">&#9733; Save as Template</button>' +
        '<button class="btn-dup-task" onclick="duplicateTask(' + id + ')" title="Duplicate this repair">&#128260; Duplicate</button>' +
        '<button class="btn-del-task" onclick="deleteTask(' + id + ')" title="Remove this repair">&#10005;</button>' +
      '</div>' +
    '</div>' +
    '<div class="table-responsive">' +
      '<table class="repair-task-table" id="taskTable' + id + '">' +
        '<thead><tr><th class="col-drag d-print-none"></th><th>Task</th><th>Hours</th><th>Price</th><th class="d-print-none"></th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
        '<tfoot>' +
          '<tr class="repair-subtotal-row">' +
            '<td class="d-print-none"></td>' +
            '<td colspan="2" class="repair-subtotal-label">Labor Subtotal</td>' +
            '<td class="repair-subtotal-val" id="taskSubtotal' + id + '">' + fmtCurrency(calcTaskTotal(tasks)) + '</td>' +
            '<td class="d-print-none"></td>' +
          '</tr>' +
        '</tfoot>' +
      '</table>' +
    '</div>' +
    '<div class="d-print-none">' +
      '<button class="btn-add-task-row" onclick="addTaskRow(' + id + ')">+ Add Task</button>' +
    '</div>' +
    '<div class="repair-scope-wrap">' +
      '<button class="repair-scope-toggle d-print-none" onclick="toggleScope(this)">+ Add scope of work note</button>' +
      '<textarea class="repair-scope-textarea" id="repairScope' + id + '" rows="3" placeholder="Optional: describe the work for this repair..."></textarea>' +
      '<div class="print-mirror"></div>' +
    '</div>';

  document.getElementById('tasksContainer').appendChild(card);
  recalcTask(id);
  updateLaborSummary();
  initSortable();
}

function calcTaskTotal(tasks) {
  var rate = hourlyRateOrDefault(document.getElementById('hourlyRate').value);
  var total = 0;
  tasks.forEach(function (t) { total += t.hours * rate; });
  return total;
}

function recalcTask(id) {
  var table = document.getElementById('taskTable' + id);
  if (!table) return;
  var rate = hourlyRateOrDefault(document.getElementById('hourlyRate').value);
  var total = 0;
  var rows = table.querySelectorAll('tbody tr');
  rows.forEach(function (tr) {
    var hoursInput = tr.querySelector('.task-hours');
    var hours = parseFloat(hoursInput ? hoursInput.value : 0) || 0;
    var price = hours * rate;
    total += price;
    var priceEl = tr.querySelector('.task-price-display');
    if (priceEl) priceEl.textContent = fmtCurrency(price);
  });
  var subtotalEl = document.getElementById('taskSubtotal' + id);
  if (subtotalEl) subtotalEl.textContent = fmtCurrency(total);
  updateLaborSummary();
}

function recalcAllTasks() {
  var cards = document.querySelectorAll('.repair-card');
  cards.forEach(function (card) {
    var id = card.getAttribute('data-task-id');
    if (id) recalcTask(parseInt(id));
  });
}

function addTaskRow(id) {
  var tbody = document.querySelector('#taskTable' + id + ' tbody');
  var rate = hourlyRateOrDefault(document.getElementById('hourlyRate').value);
  var tr = document.createElement('tr');
  // drag-handle column must match thead structure so SortableJS can grab the row
  tr.innerHTML =
    '<td class="col-drag d-print-none"><span class="drag-handle">&#9776;</span></td>' +
    '<td><input type="text" value="" oninput="recalcTask(' + id + ')" placeholder="Task name" /></td>' +
    '<td><input type="number" class="task-hours" value="0" min="0" step="0.25" oninput="recalcTask(' + id + ')" /></td>' +
    '<td><span class="task-price-display">' + fmtCurrency(0) + '</span></td>' +
    '<td class="d-print-none"><button class="btn-del-row" onclick="delTaskRow(this,' + id + ')" title="Remove">&#10005;</button></td>';
  tbody.appendChild(tr);
}

function delTaskRow(btn, id) {
  btn.closest('tr').remove();
  recalcTask(id);
}

function deleteTask(id) {
  var card = document.getElementById('repairCard' + id);
  if (card) card.remove();
  updateLaborSummary();
}

function duplicateTask(id) {
  var card = document.getElementById('repairCard' + id);
  if (!card) return;
  var nameInput = card.querySelector('.repair-name-input');
  var taskName = (nameInput ? nameInput.value : 'Repair Task') + ' (Copy)';
  var rows = card.querySelectorAll('#taskTable' + id + ' tbody tr');
  var tasks = [];
  rows.forEach(function (tr) {
    var nameEl = tr.querySelector('input[type="text"]');
    var hoursEl = tr.querySelector('.task-hours');
    tasks.push({
      name: nameEl ? nameEl.value : '',
      hours: parseFloat(hoursEl ? hoursEl.value : 0) || 0
    });
  });
  addRepairTask(taskName, tasks);
}

function toggleScope(btn) {
  var wrap = btn.closest('.repair-scope-wrap');
  var textarea = wrap.querySelector('.repair-scope-textarea');
  if (textarea.style.display === 'block') {
    textarea.style.display = 'none';
    btn.textContent = '+ Add scope of work note';
  } else {
    textarea.style.display = 'block';
    btn.textContent = '- Hide scope note';
    textarea.focus();
  }
}

/* -- Summary -- */
/* The two lines between the job rows and the total, in both summary blocks: Labor subtotal (only with two or more jobs:
   with one job it would repeat the job line) and Materials (only above $0.00, at the price the customer pays). Display
   only: the figures are the ones updateSummary() already added up. */
function updateSummaryLines(matVal, laborTotal) {
  var showMaterials = matVal > 0;
  var showLabor = document.querySelectorAll('.repair-card').length >= 2;
  [['customerLaborRow', 'customerLabor', showLabor, laborTotal], ['laborRow', 'sumLabor', showLabor, laborTotal],
   ['customerMaterialsRow', 'customerMaterials', showMaterials, matVal], ['materialsRow', null, showMaterials, matVal]].forEach(function (line) {
    var row = document.getElementById(line[0]);
    if (!row) return;
    row.classList.toggle('summary-line-off', !line[2]);
    if (line[1]) setText(line[1], fmtCurrency(line[3]));
  });
}

function updateLaborSummary() {
  var laborRows = document.getElementById('laborSummaryRows');
  var customerRepairRows = document.getElementById('customerRepairRows');
  laborRows.innerHTML = '';
  customerRepairRows.innerHTML = '';

  var cards = document.querySelectorAll('.repair-card');
  cards.forEach(function (card) {
    var id = card.getAttribute('data-task-id');
    var nameInput = card.querySelector('.repair-name-input');
    var name = nameInput ? nameInput.value || ('Repair Task ' + id) : ('Repair Task ' + id);
    var subtotalEl = document.getElementById('taskSubtotal' + id);
    var val = subtotalEl ? subtotalEl.textContent : '$0.00';

    // Internal summary row
    var div = document.createElement('div');
    div.className = 'summary-row';
    // the suffix is its own element so the customer's Itemized print can hide it (the Internal Copy keeps it)
    div.innerHTML = '<span>' + escHtml(name) + '<span class="job-suffix"> (Labor)</span></span><span>' + val + '</span>';
    laborRows.appendChild(div);

    // Customer summary row
    var cdiv = document.createElement('div');
    cdiv.className = 'summary-row';
    cdiv.innerHTML = '<span>' + escHtml(name) + '</span><span>' + val + '</span>';
    customerRepairRows.appendChild(cdiv);
  });

  updateSummary();
}

function updateSummary() {
  var matVal = parseCurrency(document.getElementById('materialsSubtotal').textContent);
  var laborTotal = 0;
  document.querySelectorAll('[id^="taskSubtotal"]').forEach(function (el) {
    laborTotal += parseCurrency(el.textContent);
  });

  var grand = matVal + laborTotal;
  grandTotalValue = grand;

  document.getElementById('grandTotal').textContent = fmtCurrency(grand);
  document.getElementById('grandTotalCustomer').textContent = fmtCurrency(grand);
  document.getElementById('sumMaterials').textContent = fmtCurrency(matVal);
  updateSummaryLines(matVal, laborTotal);

  // Internal cost summary
  var matCost = calcSectionCost('materialsBody');
  var grossProfit = grand - matCost;
  var margin = grand > 0 ? (grossProfit / grand * 100) : 0;

  document.getElementById('sumCostMaterials').textContent = fmtCurrency(matCost);
  document.getElementById('grossProfit').textContent = fmtCurrency(grossProfit);
  document.getElementById('marginPct').textContent = margin.toFixed(1) + '%';
  updateDeposit();
}


/* -- Scope of Work templates ------------------------------
   The "Insert Scope Template" dropdown at the bottom of the page reads
   TASK_PRESETS (task_presets.js, from Supabase task_presets.scope_steps), the
   same rows tsApplyPreset() puts in a task's own scope note, so the content
   exists once and the two lists cannot drift apart. */
/* A preset's scope steps as one numbered list ("1. ...", "2. ..."), or '' when it has none. The one place that turns
   steps into text, for the Scope of Work box below and for the steps a task offers to "Save as Template". */
function presetScopeSteps(preset) {
  if (!preset || !preset.scopeSteps || !preset.scopeSteps.length) return '';
  return preset.scopeSteps.map(function(s, i) {
    return (i + 1) + '. ' + s;
  }).join('\n');
}

/* Appends a preset's scope ("Name:" then its numbered steps) to the one Scope of Work box.
   Used by the template dropdown and by Task Starter, so both write exactly the same text. */
function appendPresetScope(preset) {
  var ta = document.getElementById('scopeNotes');
  var steps = presetScopeSteps(preset);
  if (!ta || !steps) return false;
  var text = preset.name + ':\n' + steps;
  ta.value += (ta.value ? '\n\n' : '') + text;
  syncPrintMirror(ta);
  return true;
}

function insertScopeSnippet(sel) {
  var name = sel.value;
  if (!name) return;
  var preset = (typeof TASK_PRESETS !== 'undefined')
    ? TASK_PRESETS.find(function(p) { return p.name === name; })
    : null;
  var added = appendPresetScope(preset);
  sel.value = ''; // reset dropdown
  if (added) document.getElementById('scopeNotes').focus();
}

function populateScopeSnippetOptions(sel, _attempt) {
  sel = sel || document.getElementById('scopeSnippet');
  if (!sel) return;
  _attempt = _attempt || 0;
  if (typeof TASK_PRESETS === 'undefined' || !TASK_PRESETS.length) {
    // task_presets.js fetch may not have resolved yet - retry briefly, then give up.
    if (_attempt < 10) setTimeout(function() { populateScopeSnippetOptions(sel, _attempt + 1); }, 500);
    return;
  }
  // Keep the placeholder option (the first child), rebuild everything after it. Remove child nodes,
  // not options: sel.remove(i) takes an <option> out of its <optgroup> and leaves the empty group behind.
  while (sel.children.length > 1) sel.removeChild(sel.lastChild);
  var byCategory = {};
  var order = [];
  TASK_PRESETS.forEach(function(p) {
    if (!p.scopeSteps || !p.scopeSteps.length) return; // nothing to insert for this preset
    var cat = p.category || 'General';
    if (!byCategory[cat]) { byCategory[cat] = []; order.push(cat); }
    byCategory[cat].push(p);
  });
  order.forEach(function(cat) {
    var group = document.createElement('optgroup');
    group.label = cat;
    byCategory[cat].forEach(function(p) {
      var opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = p.name;
      group.appendChild(opt);
    });
    sel.appendChild(group);
  });
}

/* -- Print mirrors of the scope textareas ---------------
   A <textarea> cannot print all of its text (Chromium sizes it from its rows
   attribute and treats overflow: visible as auto), so a long note printed as a
   clipped, scrollable box. The scope textareas therefore print through a plain
   .print-mirror element placed right after each one: style.css shows only that
   element in print and only the textarea on screen. Typing keeps it current
   through the input listener below; code that sets a scope textarea's value
   directly must call syncPrintMirror(textarea) afterwards. The textarea stays
   the source of truth (collectEstimateData and the Trello PDF read it). */
function syncPrintMirror(ta) {
  var mirror = ta && ta.nextElementSibling;
  if (mirror && mirror.classList.contains('print-mirror')) mirror.textContent = ta.value;
}
function syncAllPrintMirrors() {
  document.querySelectorAll('.print-mirror').forEach(function (m) { syncPrintMirror(m.previousElementSibling); });
  markBlankPrintFields();   // the same moments (print, Save as PDF, the Trello snapshot) need the blank boxes marked
}
/* Optional client and boat boxes that are empty do not print: their column gets .print-blank (style.css hides it in
   print only), and a row whose boxes are all empty gets it too, so it leaves no gap. */
function markBlankPrintFields() {
  var rows = [];
  ['clientFirst', 'clientLast', 'boatName', 'boatNumber', 'boatYear', 'boatHIN'].forEach(function (id) {
    var input = document.getElementById(id);
    if (!input) return;
    var col = input.parentElement;
    col.classList.toggle('print-blank', !input.value.trim());
    if (rows.indexOf(col.parentElement) === -1) rows.push(col.parentElement);
  });
  rows.forEach(function (row) {
    row.classList.toggle('print-blank', Array.prototype.every.call(row.children, function (c) { return c.classList.contains('print-blank'); }));
  });
}
window.addEventListener('beforeprint', markBlankPrintFields);
document.addEventListener('input', function (e) {
  if (e.target.matches && e.target.matches('#scopeNotes, .repair-scope-textarea, .item-name-input')) syncPrintMirror(e.target);
});
// A reload or back navigation can restore a textarea's text without firing input
window.addEventListener('pageshow', syncAllPrintMirrors);

/* -- Deposit Calculator --------------------------------- */
function updateDeposit() {
  var toggle  = document.getElementById('depositToggle');
  var pctSel  = document.getElementById('depositPct');
  var custom  = document.getElementById('depositCustomPct');
  var block   = document.getElementById('depositSummaryBlock');
  if (!toggle || !block) return;

  // Show/hide custom input
  if (pctSel.value === 'custom') {
    custom.classList.remove('d-none');
  } else {
    custom.classList.add('d-none');
  }

  if (!toggle.checked) {
    block.classList.add('d-none');
    return;
  }

  var pct = pctSel.value === 'custom'
    ? (parseFloat(custom.value) || 0)
    : parseFloat(pctSel.value);

  if (pct <= 0) { block.classList.add('d-none'); return; }

  var deposit  = grandTotalValue * (pct / 100);
  var balance  = grandTotalValue - deposit;

  document.getElementById('depositLabel').textContent  = 'Deposit Required (' + pct + '%)';
  document.getElementById('depositAmount').textContent  = fmtCurrency(deposit);
  document.getElementById('depositBalance').textContent = fmtCurrency(balance);
  block.classList.remove('d-none');
}

function showDepositCalc(show) {
  var block = document.getElementById('depositCalcBlock');
  if (block) {
    if (show) block.classList.remove('d-none');
    else      block.classList.add('d-none');
  }
  if (!show) {
    var summaryBlock = document.getElementById('depositSummaryBlock');
    if (summaryBlock) summaryBlock.classList.add('d-none');
    var toggle = document.getElementById('depositToggle');
    if (toggle) toggle.checked = false;
  }
}

function calcSectionCost(bodyId) {
  var total = 0;
  document.querySelectorAll('#' + bodyId + ' tr').forEach(function (tr) {
    var costEl = tr.querySelector('.cost-input');
    var qtyEl = tr.querySelector('.qty-input');
    var cost = parseFloat(costEl ? costEl.value : 0) || 0;
    var qty = parseFloat(qtyEl ? qtyEl.value : 0) || 0;
    total += cost * qty;
  });


  return total;
}

/* -- Auth (real Supabase auth; see auth.js) -- */
/* doLogin / doLogout / doSignup / doGoogleLogin are defined in auth.js */

/* -- Auth tab switcher -- */
function switchAuthTab(tab) {
  document.getElementById('authPanelLogin').style.display  = tab === 'login'  ? '' : 'none';
  document.getElementById('authPanelSignup').style.display = tab === 'signup' ? '' : 'none';
  document.getElementById('tabLogin').classList.toggle('active',  tab === 'login');
  document.getElementById('tabSignup').classList.toggle('active', tab === 'signup');
}

/* -- Save / Load drafts (Pro, Supabase) -- */
/* The one save path (Save and Add to Trello): updates the saved estimate on screen, or inserts a new one and remembers its id. */
var saveInFlight = null; // the running save's promise: a second Save (or Add to Trello) while it runs gets the same result, never a second row
function saveCurrentEstimate() {
  if (saveInFlight) return saveInFlight;
  var data = collectEstimateData();
  var p = window.saveEstimateToSupabase(data, currentEstimateId).then(function (result) {
    if (result && !result.error && result.data && result.data.id) currentEstimateId = result.data.id;
    return result;
  });
  saveInFlight = p;
  var done = function () { if (saveInFlight === p) saveInFlight = null; };
  p.then(done, done); // success, error result or rejection: the next Save runs normally
  return p;
}
window.saveCurrentEstimate = saveCurrentEstimate;

function saveDraft() {
  if (!window.isPro || !window.isPro()) { openModal('upgradeModal'); return; }
  if (saveInFlight) return; // a save is already running: ignore the second click
  saveCurrentEstimate().then(function(result) {
    if (result.error) {
      alert('Save failed: ' + result.error.message);
    } else {
      alert('Estimate saved: ' + document.getElementById('estimateNumber').value);
      renderHistoryPreview('pro');
    }
  });
}

function openLoadDraftModal() {
  if (!window.isPro || !window.isPro()) { openModal('upgradeModal'); return; }
  var list = document.getElementById('savedEstimatesList');
  var noMsg = document.getElementById('noSavedMsg');
  list.innerHTML = '<p style="color:#aaa;">Loading...</p>';
  openModal('loadDraftModal');

  window.loadEstimatesFromSupabase().then(function(rows) {
    list.innerHTML = '';
    if (!rows || rows.length === 0) {
      noMsg.style.display = '';
    } else {
      noMsg.style.display = 'none';
      rows.forEach(function(row) {
        var item = document.createElement('div');
        item.className = 'saved-item';
        item.innerHTML =
          '<div>' +
            '<div>' + escHtml(row.estimate_number) + ' - ' + escHtml(window.estimateClientName(row.client_company, row.customer_first, row.customer_last)) + '</div>' +
            '<div class="saved-item-meta">' + escHtml(row.created_at ? row.created_at.slice(0,10) : '') + ' | ' + escHtml(row.estimate_name || ((row.boat_make || '') + ' ' + (row.boat_model || '')).trim() || '') + ' | $' + (row.grand_total || 0).toFixed(2) + '</div>' +
          '</div>' +
          '<button class="saved-item-del" onclick="deleteSavedEstimate(\'' + row.id + '\')" title="Delete">&#10005;</button>';
        item.addEventListener('click', function(e) {
          if (e.target.classList.contains('saved-item-del')) return;
          window.loadEstimateById(row.id).then(function(data) {
            if (data) { loadDraft(data, row.id); closeModal('loadDraftModal'); }
          });
        });
        list.appendChild(item);
      });
    }
  });
}

function deleteSavedEstimate(id) {
  if (confirm('Delete this saved estimate?')) {
    window.deleteEstimateById(id).then(function() { openLoadDraftModal(); renderHistoryPreview('pro'); });
  }
}

/* ============================================================
   ESTIMATE HISTORY PREVIEW (left column, last card)
   The newest saved estimates, from the same loader the Load Estimate modal and
   history.html use (loadEstimatesFromSupabase, auth.js). Gated the way
   history.html is: signed out -> log in, free -> Pro feature, Pro -> the
   list. The status on each row is the shared status select
   (estimate-status.js), so changing it here saves exactly as it does on the
   History page. Rows open in place, like Load Estimate.
   ============================================================ */
var HISTORY_PREVIEW_COUNT = 5;
var _histPreviewSeq = 0;     // a newer refresh makes an older, slower one drop its result
var _histPreviewRows = [];

function renderHistoryPreview(tier) {
  if (!document.getElementById('historyPreview')) return;
  var loggedIn = false;
  try { loggedIn = (typeof window.isLoggedIn === 'function') ? window.isLoggedIn() : false; } catch (e) {}
  var seq = ++_histPreviewSeq;

  function show(which) {
    ['histPrevAuth', 'histPrevPro', 'histPrevEmpty', 'histPrevLoading', 'histPrevList'].forEach(function (id) {
      document.getElementById(id).classList.toggle('d-none', id !== which);
    });
  }

  // Logged out or free: never leave the last user's estimates on screen.
  if (!loggedIn) { _histPreviewRows = []; show('histPrevAuth'); return; }
  if (tier !== 'pro') { _histPreviewRows = []; show('histPrevPro'); return; }

  show('histPrevLoading');
  window.loadEstimatesFromSupabase().then(function (rows) {
    if (seq !== _histPreviewSeq) return;
    _histPreviewRows = (rows || []).slice(0, HISTORY_PREVIEW_COUNT);
    if (!_histPreviewRows.length) { show('histPrevEmpty'); return; }
    var list = document.getElementById('histPrevList');
    list.innerHTML = '';
    _histPreviewRows.forEach(function (est) {
      var clientName = window.estimateHistoryLine(est.client_company, est.customer_first, est.customer_last, est.boat_make, est.boat_model) || '\u2014';
      var num = escHtml(est.estimate_number || '\u2014');
      var li = document.createElement('li');
      li.className = 'est-history-row';
      li.setAttribute('data-id', est.id);
      li.innerHTML =
        '<a href="estimate.html?draft=' + est.id + '" class="history-est-link history-est-link--sm est-history-ref" data-id="' + est.id + '">' + num + '</a>' +
        '<span class="est-history-client" title="' + escHtml(clientName) + '">' + escHtml(clientName) + '</span>' +
        '<span class="est-history-total">' + fmtCurrency(est.grand_total) + '</span>' +
        estimateStatusSelectHtml(est.id, est.status || 'draft', num, 'updatePreviewStatus');
      list.appendChild(li);
    });
    show('histPrevList');
  });
}

/* A status chosen in the preview: the shared save, then keep the preview's own copy in step. */
async function updatePreviewStatus(id, selectEl) {
  var newStatus = await saveEstimateStatus(id, selectEl);
  if (newStatus === null) { showEstimateStatusError(document.getElementById('histPrevList'), 'beforebegin'); return; }
  var row = _histPreviewRows.find(function (r) { return r.id === id; });
  if (row) row.status = newStatus;
}

/* An estimate number opens that estimate here, the way Load Estimate does (a modified click still opens the link). */
document.addEventListener('click', function (e) {
  var link = e.target.closest ? e.target.closest('.est-history-ref') : null;
  if (!link || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  window.loadEstimateById(link.getAttribute('data-id')).then(function (data) {
    if (!data) return;
    loadDraft(data, link.getAttribute('data-id'));
    var top = document.getElementById('estimateInfoCard');
    if (top && top.scrollIntoView) top.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});

function loadDraft(data, estimateId) {
  // Restore header fields
  document.getElementById('estimateNumber').value = data.estimateNumber || '';
  setEstDate('estimateDate', data.estimateDate || '');
  setEstDate('estimateValidUntil', data.estimateValidUntil || '');
  document.getElementById('hourlyRate').value = hourlyRateOrDefault(data.hourlyRate);
  if (document.getElementById('estimateName')) document.getElementById('estimateName').value = data.estimateName || '';
  if (document.getElementById('clientCompany')) document.getElementById('clientCompany').value = data.clientCompany || '';
  document.getElementById('clientFirst').value = data.clientFirst || '';
  document.getElementById('clientLast').value = data.clientLast || '';
  document.getElementById('clientPhone').value = data.clientPhone || '';
  document.getElementById('clientEmail').value = data.clientEmail || '';
  document.getElementById('boatMake').value = data.boatMake || '';
  document.getElementById('boatModel').value = data.boatModel || '';
  document.getElementById('boatName').value = data.boatName || '';
  document.getElementById('boatYear').value = data.boatYear || '';
  document.getElementById('boatHIN').value = data.boatHIN || '';
  document.getElementById('boatNumber').value = data.boatNumber || '';
  document.getElementById('scopeNotes').value = data.scopeNotes || '';
  syncPrintMirror(document.getElementById('scopeNotes'));
  var savedGlobalMarkup = parseFloat(data.materialsMarkup);
  document.getElementById('materialsMarkup').value = isFinite(savedGlobalMarkup) ? savedGlobalMarkup : 40;
  // Restore materials
  document.getElementById('materialsBody').innerHTML = '';
  (data.materials || []).forEach(function (item) {
    addRow('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials', item, true);
  });
  // With no saved materials nothing above recalculates: without this the previous estimate's Materials amount stays
  recalcSection('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials');

  // Restore tasks
  document.getElementById('tasksContainer').innerHTML = '';
  taskCounter = 0;
  (data.tasks || []).forEach(function (t) {
    addRepairTask(t.name, t.rows);
    // Restore scope note if present
    if (t.scope) {
      var scopeEl = document.getElementById('repairScope' + taskCounter);
      if (scopeEl) {
        scopeEl.value = t.scope;
        syncPrintMirror(scopeEl);
        scopeEl.style.display = 'block';
        var toggleBtn = scopeEl.closest('.repair-scope-wrap') && scopeEl.closest('.repair-scope-wrap').querySelector('.repair-scope-toggle');
        if (toggleBtn) toggleBtn.textContent = '\u2212 Hide scope note';
      }
    }
  });
  // With no saved jobs addRepairTask never ran: without this the previous estimate's job rows stay in the summary
  updateLaborSummary();

  checkExpiry();
  updateSummary();
  populatePrintHeader();
  currentEstimateId = estimateId || null;
}

/* -- Collect estimate data -- */
/* A blank estimate number or date must never reach a save, share or Trello card: fill it the way a new estimate would. */
function ensureEstimateHeader() {
  var changed = false;
  var numEl = document.getElementById('estimateNumber');
  if (!numEl.value.trim()) { numEl.value = newEstimateNumber(); changed = true; }
  if (!getEstDate('estimateDate')) { setEstDate('estimateDate', formatDate(new Date())); changed = true; }
  if (!getEstDate('estimateValidUntil')) {
    var p = parseMdy(getEstDate('estimateDate'));
    setEstDate('estimateValidUntil', formatDate(addDays(new Date(p.y, p.m - 1, p.d), 10)));
    changed = true;
  }
  if (changed) { checkExpiry(); populatePrintHeader(); }
}

function collectEstimateData() {
  ensureEstimateHeader();
  var materials = [];
  document.querySelectorAll('#materialsBody tr').forEach(function (tr) {
    var nameEl = tr.querySelector('.item-name-input');
    var costEl = tr.querySelector('.cost-input');
    var markupEl = tr.querySelector('.markup-row-input');
    var qtyEl = tr.querySelector('.qty-input');
    materials.push({
      name: nameEl ? nameEl.value : '',
      cost: parseFloat(costEl ? costEl.value : 0) || 0,
      markup: parseFloat(markupEl ? markupEl.value : 0) || 0,
      qty: parseFloat(qtyEl ? qtyEl.value : 1) || 1,
      source: tr.getAttribute('data-source') || 'wm',
      affKey: tr.getAttribute('data-affkey') || ''
    });
  });

  var tasks = [];
  document.querySelectorAll('.repair-card').forEach(function (card) {
    var id = card.getAttribute('data-task-id');
    var nameInput = card.querySelector('.repair-name-input');
    var rows = [];
    card.querySelectorAll('#taskTable' + id + ' tbody tr').forEach(function (tr) {
      var tNameEl = tr.querySelector('input[type="text"]');
      var hoursEl = tr.querySelector('.task-hours');
      rows.push({
        name: tNameEl ? tNameEl.value : '',
        hours: parseFloat(hoursEl ? hoursEl.value : 0) || 0
      });
    });
    var scopeEl = document.getElementById('repairScope' + id);
    tasks.push({
      name: nameInput ? nameInput.value : '',
      rows: rows,
      scope: scopeEl ? scopeEl.value : ''
    });
  });

  return {
    estimateName: document.getElementById('estimateName') ? document.getElementById('estimateName').value : '',
    estimateNumber: document.getElementById('estimateNumber').value,
    estimateDate: getEstDate('estimateDate'),
    estimateValidUntil: getEstDate('estimateValidUntil'),
    hourlyRate: document.getElementById('hourlyRate').value,
    clientCompany: document.getElementById('clientCompany') ? document.getElementById('clientCompany').value : '',
    clientFirst: document.getElementById('clientFirst').value,
    clientLast: document.getElementById('clientLast').value,
    clientPhone: document.getElementById('clientPhone').value,
    clientEmail: document.getElementById('clientEmail').value,
    boatMake: document.getElementById('boatMake').value,
    boatModel: document.getElementById('boatModel').value,
    boatName: document.getElementById('boatName').value,
    boatYear: document.getElementById('boatYear').value,
    boatHIN: document.getElementById('boatHIN').value,
    boatNumber: document.getElementById('boatNumber').value,
    scopeNotes: document.getElementById('scopeNotes').value,
    materialsMarkup: document.getElementById('materialsMarkup').value,
    grandTotal: grandTotalValue,
    materials: materials,
    tasks: tasks,
    company: (typeof getProfile === 'function' && getProfile()) ? (getProfile().company_name || '') : '',
    userEmail: (typeof getUser === 'function' && getUser()) ? getUser().email : null,
    tier: (typeof getProfile === 'function' && getProfile()) ? (getProfile().tier || 'free') : 'free',
    loggedAt: new Date().toISOString()
  };
}

/* -- Export / Share -- */
function exportPDF() {
  var pro = _checkPro();
  // The print title is the saved PDF file name: Client - Boat Name - Make - Boat # - HIN - Estimate #
  var modeSuffix = currentPrintStyle === 'internal' ? ' (Internal)'
                 : currentPrintStyle === 'itemized'  ? ' (Itemized)'
                 : '';
  var prevTitle = document.title;
  document.title = estimateTitle(collectEstimateData()) + modeSuffix;

  // The scope notes print exactly as typed (numbered lines stay numbered lines); what prints is the
  // mirror, so make sure it matches the textareas right now.
  syncAllPrintMirrors();

  function afterPrint() {
    document.title = prevTitle;
    window.removeEventListener('afterprint', afterPrint);
  }
  window.addEventListener('afterprint', afterPrint);

  if (pro) {
    document.body.classList.add('pro-user');
    document.body.classList.remove('free-user');
    if (currentPrintStyle === 'summary') {
      setView('customer');
      setTimeout(function () { window.print(); }, 150);
    } else {
      window.print();
    }
  } else {
    document.body.classList.add('free-user');
    document.body.classList.remove('pro-user');
    setView('customer');
    setTimeout(function () { window.print(); }, 150);
  }

}

function shareEstimate() {

  var data = collectEstimateData();
  var title = 'Repair Estimate ' + data.estimateNumber;
  var clientDisplay = (data.clientCompany || '').trim() || ((data.clientFirst || '') + ' ' + (data.clientLast || '')).trim() || 'Client';
  var text = 'Marine Repair Estimate for ' + clientDisplay +
    '\nVessel: ' + data.boatYear + ' ' + data.boatMake + ' ' + data.boatModel +
    '\nTotal: ' + fmtCurrency(data.grandTotal) +
    '\nValid until: ' + data.estimateValidUntil;

  if (navigator.share) {
    // Web Share API - works on mobile (iMessage, WhatsApp, Email, etc.)
    navigator.share({ title: title, text: text })
      .catch(function (err) {
        if (err.name !== 'AbortError') fallbackShare(title, text);
      });
  } else {
    fallbackShare(title, text);
  }
}

function fallbackShare(title, text) {
  var subject = encodeURIComponent(title);
  var body = encodeURIComponent(text);
  window.open('mailto:?subject=' + subject + '&body=' + body, '_blank');
}

function newEstimate() {
  if (confirm('Start a new estimate? Unsaved changes will be lost.')) {
    if (document.getElementById('clientCompany')) document.getElementById('clientCompany').value = '';
    document.getElementById('clientFirst').value = '';
    document.getElementById('clientLast').value = '';
    document.getElementById('clientPhone').value = '';
    document.getElementById('clientEmail').value = '';
    document.getElementById('boatMake').value = '';
    document.getElementById('boatModel').value = '';
    document.getElementById('boatName').value = '';
    document.getElementById('boatYear').value = '';
    document.getElementById('boatHIN').value = '';
    document.getElementById('boatNumber').value = '';
    document.getElementById('scopeNotes').value = '';
    syncPrintMirror(document.getElementById('scopeNotes'));
    document.getElementById('materialsBody').innerHTML = '';
    document.getElementById('tasksContainer').innerHTML = '';
    taskCounter = 0;
    document.getElementById('materialsSubtotal').textContent = '$0.00';
    document.getElementById('materialsMarkup').value = 40;
    document.getElementById('expiryWarning').classList.add('d-none');
    currentEstimateId = null;
    initEstimate();
    updateSummary();
  }
}

/* -- Modal helpers -- */
function openModal(id) {
  var el = document.getElementById(id);
  if (el) el.style.display = 'flex';
}
function closeModal(id) {
  var el = document.getElementById(id);
  if (el) el.style.display = 'none';
}
function overlayClose(event, id) {
  if (event.target === document.getElementById(id)) closeModal(id);
}

/* -- Utilities -- */
function fmtCurrency(val) {
  return '$' + (parseFloat(val) || 0).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function parseCurrency(str) {
  return parseFloat((str || '0').replace(/[$,]/g, '')) || 0;
}
function formatDate(d) {
  return pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + '/' + d.getFullYear();
}
function pad(n) { return n < 10 ? '0' + n : '' + n; }
function escHtml(str) {
  return (str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

/* ============================================================
   TASK STARTER MODAL
   ============================================================ */

var _userTemplates    = [];   // in-memory cache of user's saved templates
var _tsTemplatesLoaded = false;

/* -- Open modal (Pro-gated) -------------------------------- */
function openTaskStarter() {
  var taskCount = document.querySelectorAll('.repair-card').length;
  var pro = _checkPro();
  if (!pro && taskCount >= 2) { openModal('upgradeModal'); return; }
  tsShowTab('presets');
  tsRenderPresets();
  if (pro) tsLoadUserTemplates();
  openModal('taskStarterModal');
}

/* -- Tab switcher ------------------------------------------ */
function tsShowTab(tab) {
  document.getElementById('tsPanelPresets').style.display = tab === 'presets' ? '' : 'none';
  document.getElementById('tsPanelMine').style.display    = tab === 'mine'    ? '' : 'none';
  document.getElementById('tsTabPresets').classList.toggle('active', tab === 'presets');
  document.getElementById('tsTabMine').classList.toggle('active',    tab === 'mine');
}

/* -- Render shared presets grid ---------------------------- */
function tsRenderPresets() {
  var grid = document.getElementById('tsPresetGrid');
  if (!grid || typeof TASK_PRESETS === 'undefined') return;

  // Group by category
  var categories = {};
  TASK_PRESETS.forEach(function(p) {
    var cat = p.category || 'General';
    if (!categories[cat]) categories[cat] = [];
    categories[cat].push(p);
  });

  var html = '';
  Object.keys(categories).forEach(function(cat) {
    html += '<div class="ts-category-label">' + escHtml(cat) + '</div>';
    html += '<div class="ts-row">';
    categories[cat].forEach(function(p, i) {
      var idx = TASK_PRESETS.indexOf(p);
      html +=
        '<div class="ts-card" onclick="tsApplyPreset(' + idx + ')">' +
          '<div class="ts-card-icon">' + (p.icon || '') + '</div>' +
          '<div class="ts-card-name">' + escHtml(p.name) + '</div>' +
          '<div class="ts-card-desc">' + escHtml(p.description || '') + '</div>' +
        '</div>';
    });
    html += '</div>';
  });
  grid.innerHTML = html;
}

/* -- Apply a shared preset --------------------------------- */
function tsApplyPreset(idx) {
  var preset = (typeof TASK_PRESETS !== 'undefined') ? TASK_PRESETS[idx] : null;
  if (!preset) return;
  closeModal('taskStarterModal');
  addRepairTask(preset.name, preset.taskRows);
  // Remember which steps this task came from. addRepairTask already incremented taskCounter, so it is the new card's id.
  // "Save as Template" falls back to these when the user has not written a note of their own on the task.
  var presetSteps = presetScopeSteps(preset);
  var presetCard = document.getElementById('repairCard' + taskCounter);
  if (presetCard && presetSteps) presetCard.dataset.presetScope = presetSteps;
  mergePresetMaterials(preset);
  // The preset's scope steps go into the one Scope of Work box at the bottom of the page, the same text the
  // template dropdown inserts. The task's own "+ Add scope of work note" stays empty unless the user adds one.
  appendPresetScope(preset);
}

/* -- Merge preset materials into existing sections -------- */
function mergePresetMaterials(preset) {
  function mergeRows(bodyId, markupId, subtotalId, sumId, items) {
    if (!items || !items.length) return;
    items.forEach(function(item) {
      // Look for an existing row with the same item name (case-insensitive)
      var existing = null;
      document.querySelectorAll('#' + bodyId + ' tr').forEach(function(tr) {
        var nameEl = tr.querySelector('.item-name-input');
        if (nameEl && nameEl.value.trim().toLowerCase() === item.name.trim().toLowerCase()) {
          existing = tr;
        }
      });
      if (existing) {
        // Add 0.5 to qty of existing row
        var qtyInput = existing.querySelector('.qty-input');
        if (qtyInput) {
          qtyInput.value = Math.round((parseFloat(qtyInput.value) || 0) * 100 + 50) / 100;
          recalcRow(qtyInput);
        }
      } else {
        // Add as a new row with preset qty
        addRow(bodyId, markupId, subtotalId, sumId, item);
      }
    });
  }
  mergeRows('materialsBody', 'materialsMarkup', 'materialsSubtotal', 'sumMaterials', preset.materialRows);
}

/* -- Blank task -------------------------------------------- */
function tsPickBlank() {
  closeModal('taskStarterModal');
  addRepairTask();
}

/* -- Load user templates from Supabase --------------------- */
async function tsLoadUserTemplates() {
  if (!_sb) return;
  var { data: { session } } = await _sb.auth.getSession();
  if (!session) { tsRenderMyTemplates(); return; }
  var { data, error } = await _sb
    .from('user_task_templates')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) { console.warn('Template load error:', error.message); return; }
  _userTemplates = data || [];
  _tsTemplatesLoaded = true;
  tsRenderMyTemplates();
}

/* -- Render My Templates tab ------------------------------- */
function tsRenderMyTemplates() {
  var grid  = document.getElementById('tsMyGrid');
  var empty = document.getElementById('tsMyEmpty');
  if (!grid) return;
  if (_userTemplates.length === 0) {
    grid.innerHTML = '';
    if (empty) empty.style.display = '';
    return;
  }
  if (empty) empty.style.display = 'none';
  grid.innerHTML = '<div class="ts-row">' + _userTemplates.map(function(t) {
    var rows = t.task_rows ? JSON.parse(typeof t.task_rows === 'string' ? t.task_rows : JSON.stringify(t.task_rows)) : [];
    var rowCount = rows.length;
    return (
      '<div class="ts-card ts-card-mine">' +
        '<div class="ts-card-icon">&#9733;</div>' +
        '<div class="ts-card-name">' + escHtml(t.name) + '</div>' +
        '<div class="ts-card-desc">' + rowCount + ' step' + (rowCount !== 1 ? 's' : '') + '</div>' +
        '<div class="ts-card-actions">' +
          '<button class="ts-use-btn" onclick="tsApplyUserTemplate(\'' + t.id + '\')">Use</button>' +
          '<button class="ts-del-btn" onclick="tsDeleteUserTemplate(\'' + t.id + '\', event)">&#10005;</button>' +
        '</div>' +
      '</div>'
    );
  }).join('') + '</div>';
}

/* -- Apply a user template --------------------------------- */
function tsApplyUserTemplate(id) {
  var t = _userTemplates.find(function(x) { return x.id === id; });
  if (!t) return;
  closeModal('taskStarterModal');
  var rows = t.task_rows ? (typeof t.task_rows === 'string' ? JSON.parse(t.task_rows) : t.task_rows) : [];
  addRepairTask(t.name, rows);
  // Populate scope textarea with saved steps
  if (t.scope_steps) {
    var taskId = taskCounter;
    var scopeEl = document.getElementById('repairScope' + taskId);
    if (scopeEl) {
      scopeEl.value = t.scope_steps;
      syncPrintMirror(scopeEl);
      var toggle = scopeEl.previousElementSibling;
      if (toggle && toggle.classList.contains('repair-scope-toggle')) {
        scopeEl.style.display = 'block';
        toggle.textContent = '- Hide scope note';
      }
    }
  }
}

/* -- Save current task card as a user template ------------- */
async function saveTaskAsTemplate(cardId) {
  if (!_checkPro()) { openModal('upgradeModal'); return; }
  if (!_sb) return;
  var { data: { session } } = await _sb.auth.getSession();
  if (!session) { openModal('loginModal'); return; }

  var card = document.getElementById('repairCard' + cardId);
  if (!card) return;

  var nameInput = card.querySelector('.repair-name-input');
  var tName = nameInput ? nameInput.value.trim() : 'My Template';
  if (!tName) tName = 'My Template';

  // Collect task rows
  var rows = [];
  card.querySelectorAll('#taskTable' + cardId + ' tbody tr').forEach(function(tr) {
    var n = tr.querySelector('input[type="text"]');
    var h = tr.querySelector('.task-hours');
    rows.push({ name: n ? n.value : '', hours: parseFloat(h ? h.value : 0) || 0 });
  });

  // Collect scope text: the user's own note on this task wins. A task that came from a preset has no note of its own (its steps
  // went into the Scope of Work box), so with no note the template carries that preset's steps instead of saving blank scope.
  var scopeEl = document.getElementById('repairScope' + cardId);
  var scopeText = scopeEl ? scopeEl.value.trim() : '';
  if (!scopeText) scopeText = card.dataset.presetScope || '';

  // Duplicate check
  var existing = _userTemplates.find(function(t) {
    return t.name.toLowerCase() === tName.toLowerCase();
  });
  if (existing) {
    if (!confirm('"' + tName + '" already exists in My Templates. Overwrite it?')) return;
    var { error: upErr } = await _sb
      .from('user_task_templates')
      .update({ task_rows: rows, scope_steps: scopeText })
      .eq('id', existing.id);
    if (upErr) { alert('Save failed: ' + upErr.message); return; }
    existing.task_rows  = rows;
    existing.scope_steps = scopeText;
  } else {
    var payload = {
      user_id:     session.user.id,
      name:        tName,
      scope_steps: scopeText || null,
      task_rows:   rows
    };
    var { data: inserted, error: insErr } = await _sb
      .from('user_task_templates')
      .insert(payload)
      .select()
      .single();
    if (insErr) { alert('Save failed: ' + insErr.message); return; }
    _userTemplates.unshift(inserted);
  }

  // Visual feedback on the button
  var btn = card.querySelector('.btn-save-template');
  if (btn) {
    var orig = btn.innerHTML;
    btn.innerHTML = '&#10003; Saved!';
    btn.style.color = '#7ed47e';
    setTimeout(function() { btn.innerHTML = orig; btn.style.color = ''; }, 2000);
  }
}

/* -- Delete a user template -------------------------------- */
async function tsDeleteUserTemplate(id, e) {
  e.stopPropagation();
  if (!confirm('Delete this template?')) return;
  var { error } = await _sb.from('user_task_templates').delete().eq('id', id);
  if (error) { alert('Delete failed: ' + error.message); return; }
  _userTemplates = _userTemplates.filter(function(t) { return t.id !== id; });
  tsRenderMyTemplates();
}

/* -- Help modal (estimate.html) ----------------------------- */
/* Shows free or pro content based on current user tier.       */
function openHelpModal() {
  var proUser = (typeof window.isPro === 'function') ? window.isPro() : false;
  // Activate the correct content section
  document.querySelectorAll('#helpModal .help-modal-section').forEach(function(s) {
    s.classList.remove('active');
  });
  var sectionId = proUser ? 'helpContentPro' : 'helpContentFree';
  var section = document.getElementById(sectionId);
  if (section) section.classList.add('active');
  openModal('helpModal');
}

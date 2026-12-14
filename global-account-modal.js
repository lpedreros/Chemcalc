// global-account-modal.js
// Injects the Login modal and the tabbed Account modal on every page.
// SELF-CONTAINED: defines its own doLogin, doSignup, doGoogleLogin, doLogout,
// getUser, getProfile, isPro so it works WITHOUT auth.js on non-estimator pages.
// On estimate.html, auth.js loads first and defines these — this script will
// NOT overwrite them (uses "if not already defined" guards).
//
// Depends on: supabase-client.js (_sb)
// On estimate.html, additional tabs (Biz Info, Trello, Materials Library) are shown
// because estimate.js, trello.js and materials_library.js provide the required functions.
//
// Usage: <script src="/global-account-modal.js"></script>
//        Tolerates loading either before or after supabase-client.js --
//        resolveSession() polls for _sb to appear (bounded wait, ~10s)
//        instead of assuming it is already there.
(function () {
  'use strict';

  // ── Helpers ──────────────────────────────────────────────────────────────
  function escHtml(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SELF-CONTAINED AUTH FUNCTIONS
  // These only define themselves if not already present (auth.js on estimate.html
  // defines them first, so they won't be overwritten there).
  // ══════════════════════════════════════════════════════════════════════════

  // Internal user/profile cache (filled by resolveSession(), which runs on every
  // page except estimate.html)
  var _cachedUser = null;
  var _cachedProfile = null;
  var _sessionReady = null; // Promise: resolves when profile fetch completes
  
  // ── getUser / getProfile / isPro ─────────────────────────────────────────
  if (typeof window.getUser !== 'function') {
    window.getUser = function () { return _cachedUser; };
  }
  if (typeof window.getProfile !== 'function') {
    window.getProfile = function () { return _cachedProfile; };
  }
  if (typeof window.isPro !== 'function') {
    window.isPro = function () {
      var p = _cachedProfile;
      return (p && p.tier === 'pro') || (p && p.subscription_status === 'active');
    };
  }
  // Shared synchronous auth-state getter (2026-10-02 consolidation) -- for
  // any script that runs after resolution has already happened and needs
  // the current value without waiting for a chemcalc:authchange event.
  // Reads through getUser()/getProfile() rather than closing over
  // _cachedUser/_cachedProfile directly: on estimate.html, resolveSession()
  // below never runs (auth.js handles session resolution there instead,
  // see isEstimatorPage), so _cachedUser/_cachedProfile would always be
  // null there -- but getUser()/getProfile() already resolve correctly on
  // every page regardless, via the same "if not already defined" guard
  // that lets auth.js's own versions win on estimate.html. Without this,
  // global-auth.js's nav pill would always show logged-out on estimate.html.
  if (typeof window.getAuthState !== 'function') {
    window.getAuthState = function () { return { user: getUser(), profile: getProfile() }; };
  }

  // ── doLogin (email/password) ─────────────────────────────────────────────
  if (typeof window.doLogin !== 'function') {
    window.doLogin = async function () {
      var email = document.getElementById('loginEmail').value.trim();
      var password = document.getElementById('loginPassword').value;
      var errEl = document.getElementById('loginError');
      if (errEl) errEl.textContent = '';
      if (!email || !password) {
        if (errEl) errEl.textContent = 'Please enter your email and password.';
        return;
      }
      var result = await _sb.auth.signInWithPassword({ email: email, password: password });
      if (result.error) {
        if (errEl) errEl.textContent = result.error.message;
      } else {
        closeModal('loginModal');
      }
    };
  }

  // ── doGoogleLogin ────────────────────────────────────────────────────────
  if (typeof window.doGoogleLogin !== 'function') {
    window.doGoogleLogin = async function () {
      var result = await _sb.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin + window.location.pathname + window.location.search,
          queryParams: { prompt: 'select_account' }
        }
      });
      if (result.error) alert('Google sign-in failed: ' + result.error.message);
    };
  }

  // ── doSignup ─────────────────────────────────────────────────────────────
  if (typeof window.doSignup !== 'function') {
    window.doSignup = async function () {
      var email = document.getElementById('signupEmail').value.trim();
      var password = document.getElementById('signupPassword').value;
      var name = document.getElementById('signupName').value.trim();
      var errEl = document.getElementById('signupError');
      if (errEl) errEl.textContent = '';
      if (!email || !password || !name) {
        if (errEl) errEl.textContent = 'All fields are required.';
        return;
      }
      if (password.length < 8) {
        if (errEl) errEl.textContent = 'Password must be at least 8 characters.';
        return;
      }
      var result = await _sb.auth.signUp({
        email: email,
        password: password,
        options: { data: { full_name: name } }
      });
      if (result.error) {
        if (errEl) errEl.textContent = result.error.message;
      } else {
        closeModal('loginModal');
        alert('Account created! Check your email to confirm your address, then log in.');
      }
    };
  }

  // ── doLogout ─────────────────────────────────────────────────────────────
  if (typeof window.doLogout !== 'function') {
    window.doLogout = async function () {
      // Same rule as doLogout in auth.js: if the server does not confirm, still sign this device out.
      var out = await _sb.auth.signOut();
      if (out && out.error) await _sb.auth.signOut({ scope: 'local' });
      _cachedUser = null;
      _cachedProfile = null;
      // Close the account modal if open
      closeModal('accountModal');
    };
  }

  // ── Internal: resolve session and cache user/profile ─────────────────────
  // This runs IMMEDIATELY at script parse time (in <head>) so the profile
  // fetch starts as early as possible. _sessionReady resolves when done.
  // On estimate.html, auth.js handles this via authInit() and this never runs;
  // on every other page it does run (history.html also loads auth.js, but
  // still runs this).
  function resolveSession() {
    _sessionReady = _doResolveSession();
  }
  async function _doResolveSession() {
    // _sb is a top-level `const` in supabase-client.js -- a lexical
    // binding, never a window property, so `window._sb` is always
    // undefined. On 15 of 20 pages this script loads in <head> BEFORE
    // supabase-client.js, so _sb genuinely does not exist yet here.
    // Poll for it instead of giving up immediately; bounded so a page
    // that never loads supabase-client.js still gives up cleanly.
    var waitedMs = 0;
    var pollMs = 50;
    var maxWaitMs = 10000;
    while (!(typeof _sb !== 'undefined' && _sb) && waitedMs < maxWaitMs) {
      await new Promise(function (resolve) { setTimeout(resolve, pollMs); });
      waitedMs += pollMs;
    }
    if (typeof _sb === 'undefined' || !_sb) return;
    try {
      var sessionResult = await _sb.auth.getSession();
      var session = sessionResult.data && sessionResult.data.session;
      if (session && session.user) {
        _cachedUser = session.user;
        var profileResult = await _sb.from('profiles')
          .select('full_name, tier, subscription_status, company_name, beta_tester, stripe_customer_id')
          .eq('id', session.user.id)
          .single();
        if (profileResult.data) _cachedProfile = profileResult.data;
      }
    } catch (e) { /* fail silently */ }

    // Broadcast the initial resolution before registering the live
    // listener below, so any script that needs auth state (global-auth.js's
    // nav pill, main.js's favorites Pro-gate) can read it via a
    // chemcalc:authchange listener instead of each running its own
    // independent getSession()/profile fetch -- that duplication (four
    // separate places doing this) is what the login-indicator bug
    // (diagnosed via commit 4b6f080's temporary logging) and the
    // favorites race (fixed in commit 421da99, but only by working around
    // the duplication rather than removing it) both trace back to.
    window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: { user: _cachedUser, profile: _cachedProfile } }));

    // Listen for auth changes (login/logout from this page)
    _sb.auth.onAuthStateChange(async function (event, newSession) {
      if (newSession && newSession.user) {
        _cachedUser = newSession.user;
        var profileResult = await _sb.from('profiles')
          .select('full_name, tier, subscription_status, company_name, beta_tester, stripe_customer_id')
          .eq('id', newSession.user.id)
          .single();
        if (profileResult.data) _cachedProfile = profileResult.data;
      } else {
        _cachedUser = null;
        _cachedProfile = null;
      }
      window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: { user: _cachedUser, profile: _cachedProfile } }));
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SELF-CONTAINED STRIPE CHECKOUT FUNCTIONS
  // On estimate.html, stripe-checkout.js loads after this script and redefines
  // these, so its versions win there.
  // ══════════════════════════════════════════════════════════════════════════

  var _selectedPlan = 'monthly';

  var STRIPE_CONFIG = {
    prices: {
      monthly: 'price_1U1b72FiIkcVqHXIn9kpkCPQ',
      annual:  'price_1U1b8jFiIkcVqHXINIsKENRB'
    },
    checkoutFunctionUrl: 'https://rnrzjlfpwxzomupnxikt.supabase.co/functions/v1/create-checkout'
  };

  if (typeof window.setUpgradePlan !== 'function') {
    window.setUpgradePlan = function (plan) {
      _selectedPlan = plan;
      var monthlyBtn = document.getElementById('planToggleMonthly');
      var annualBtn  = document.getElementById('planToggleAnnual');
      if (monthlyBtn) monthlyBtn.classList.toggle('active', plan === 'monthly');
      if (annualBtn)  annualBtn.classList.toggle('active',  plan === 'annual');
    };
  }

  if (typeof window.launchStripeCheckout !== 'function') {
    window.launchStripeCheckout = async function () {
      var user = typeof getUser === 'function' ? getUser() : null;
      if (!user) {
        closeModal('accountModal');
        openModal('loginModal');
        return;
      }
      var btn = document.getElementById('stripeCheckoutBtn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Redirecting to checkout\u2026';
      }
      try {
        var sessionResult = await _sb.auth.getSession();
        var session = sessionResult.data && sessionResult.data.session;
        var authHeader = (session && session.access_token)
          ? { 'Authorization': 'Bearer ' + session.access_token }
          : {};
        var res = await fetch(STRIPE_CONFIG.checkoutFunctionUrl, {
          method: 'POST',
          headers: Object.assign({ 'Content-Type': 'application/json' }, authHeader),
          body: JSON.stringify({
            priceId:    STRIPE_CONFIG.prices[_selectedPlan],
            email:      user.email,
            userId:     user.id,
            successUrl: window.location.href + '?upgrade=success',
            cancelUrl:  window.location.href + '?upgrade=cancelled'
          })
        });
        if (!res.ok) throw new Error('Checkout session creation failed.');
        var data = await res.json();
        if (!data.url) throw new Error('No checkout URL returned.');
        window.location.href = data.url;
      } catch (err) {
        console.error('Stripe checkout error:', err);
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Upgrade to Pro';
        }
        alert('Could not start checkout. Please try again or contact support.');
      }
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // MODAL INFRASTRUCTURE
  // ══════════════════════════════════════════════════════════════════════════

  // ── Modal open/close (global; on estimate.html, estimate.js loads after this and redefines them) ─────────────
  window.openModal = function (id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'flex';
  };
  window.closeModal = function (id) {
    var el = document.getElementById(id);
    if (el) el.style.display = 'none';
  };
  window.overlayClose = function (event, id) {
    if (event.target === document.getElementById(id)) closeModal(id);
  };
  window.switchAuthTab = function (tab) {
    var login  = document.getElementById('authPanelLogin');
    var signup = document.getElementById('authPanelSignup');
    var tabL   = document.getElementById('tabLogin');
    var tabS   = document.getElementById('tabSignup');
    if (login)  login.style.display  = tab === 'login'  ? '' : 'none';
    if (signup) signup.style.display = tab === 'signup' ? '' : 'none';
    if (tabL) tabL.classList.toggle('active', tab === 'login');
    if (tabS) tabS.classList.toggle('active', tab === 'signup');
  };

  // ── Detect if we're on the estimator page ────────────────────────────────
  var isEstimatorPage = /estimate\.html/i.test(window.location.pathname);

  // ── Login Modal HTML ─────────────────────────────────────────────────────
  var loginModalHTML = '' +
    '<div class="modal-overlay" id="loginModal" style="display:none;" onclick="overlayClose(event,\'loginModal\')">' +
    '  <div class="modal-box" onclick="event.stopPropagation()">' +
    '    <button class="modal-close" onclick="closeModal(\'loginModal\')">&#10005;</button>' +
    '    <div class="auth-tabs">' +
    '      <button class="auth-tab active" id="tabLogin" onclick="switchAuthTab(\'login\')">Log In</button>' +
    '      <button class="auth-tab" id="tabSignup" onclick="switchAuthTab(\'signup\')">Sign Up</button>' +
    '    </div>' +
    '    <div id="authPanelLogin">' +
    '      <p class="modal-sub">Access your saved estimates and contractor pricing.</p>' +
    '      <label class="est-label">Email</label>' +
    '      <input type="email" id="loginEmail" class="est-input" placeholder="email@example.com" />' +
    '      <label class="est-label mt-3">Password</label>' +
    '      <input type="password" id="loginPassword" class="est-input" placeholder="Password" />' +
    '      <p class="auth-error" id="loginError"></p>' +
    '      <button class="btn-modal-primary mt-3" onclick="doLogin()">Log In</button>' +
    '      <div class="auth-divider"><span>or</span></div>' +
    '      <button class="btn-google" onclick="doGoogleLogin()">' +
    '        <svg width="18" height="18" viewBox="0 0 48 48" style="vertical-align:middle;margin-right:8px;"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/><path fill="none" d="M0 0h48v48H0z"/></svg>' +
    '        Continue with Google' +
    '      </button>' +
    '    </div>' +
    '    <div id="authPanelSignup" style="display:none;">' +
    '      <p class="modal-sub">Create a free account to save your estimates.</p>' +
    '      <label class="est-label">Full Name</label>' +
    '      <input type="text" id="signupName" class="est-input" placeholder="Your name" />' +
    '      <label class="est-label mt-3">Email</label>' +
    '      <input type="email" id="signupEmail" class="est-input" placeholder="email@example.com" />' +
    '      <label class="est-label mt-3">Password</label>' +
    '      <input type="password" id="signupPassword" class="est-input" placeholder="Min. 8 characters" />' +
    '      <p class="auth-error" id="signupError"></p>' +
    '      <button class="btn-modal-primary mt-3" onclick="doSignup()">Create Account</button>' +
    '      <div class="auth-divider"><span>or</span></div>' +
    '      <button class="btn-google" onclick="doGoogleLogin()">' +
    '        <svg width="18" height="18" viewBox="0 0 48 48" style="vertical-align:middle;margin-right:8px;"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/><path fill="none" d="M0 0h48v48H0z"/></svg>' +
    '        Continue with Google' +
    '      </button>' +
    '    </div>' +
    '  </div>' +
    '</div>';

  // ── Account Modal Tab HTML Builders ──────────────────────────────────────

  function buildProfileTab() {
    return '' +
      '<div class="acct-tab-panel" id="acctPanelProfile">' +
      '  <h4 class="acct-section-title">My Profile</h4>' +
      '  <div class="row g-3">' +
      '    <div class="col-md-6">' +
      '      <label class="est-label">Full Name</label>' +
      '      <input type="text" id="profileFullName" class="est-input" placeholder="Your name" />' +
      '    </div>' +
      '    <div class="col-md-6">' +
      '      <label class="est-label">Email</label>' +
      '      <input type="email" id="profileEmail" class="est-input" readonly />' +
      '    </div>' +
      '  </div>' +
      '  <div id="profilePasswordSection" class="mt-4">' +
      '    <h5 class="acct-subsection-title">Change Password</h5>' +
      '    <p class="scope-hint" id="profileGoogleNote" style="display:none;">You signed in with Google. Password is managed by Google.</p>' +
      '    <div class="row g-3" id="profilePasswordFields">' +
      '      <div class="col-md-6">' +
      '        <label class="est-label">New Password</label>' +
      '        <input type="password" id="profileNewPassword" class="est-input" placeholder="Min. 8 characters" />' +
      '      </div>' +
      '      <div class="col-md-6">' +
      '        <label class="est-label">Confirm New Password</label>' +
      '        <input type="password" id="profileConfirmPassword" class="est-input" placeholder="Confirm password" />' +
      '      </div>' +
      '    </div>' +
      '  </div>' +
      '  <button class="btn-modal-primary mt-4" onclick="saveProfile()">Save Profile</button>' +
      '  <p class="modal-footer-link" id="profileSaveStatus" role="status" aria-live="polite"></p>' +
      '  <hr class="trello-divider" />' +
      '  <button class="btn-logout-sm" onclick="doLogout()">Log Out</button>' +
      '</div>';
  }

  function buildSubscriptionTab() {
    return '' +
      '<div class="acct-tab-panel" id="acctPanelSubscription" style="display:none;">' +
      '  <h4 class="acct-section-title">Subscription</h4>' +
      '  <div id="subInfoBlock">' +
      '    <p class="sub-tier-display">Current Plan: <strong id="subTierName">Free</strong></p>' +
      '    <div id="subUpgradeBlock">' +
      '      <p class="modal-sub">Upgrade to Pro for cloud saving, materials library, Trello integration, and more.</p>' +
      '      <div class="plan-toggle-row">' +
      '        <button class="btn-plan-toggle active" id="planToggleMonthly" onclick="setUpgradePlan(\'monthly\')">Monthly — $5/mo</button>' +
      '        <button class="btn-plan-toggle" id="planToggleAnnual" onclick="setUpgradePlan(\'annual\')">Annual — $39/yr</button>' +
      '      </div>' +
      '      <button class="btn-modal-primary mt-3" id="stripeCheckoutBtn" onclick="launchStripeCheckout()">Upgrade to Pro</button>' +
      '    </div>' +
      '    <div id="subManageBlock" style="display:none;">' +
      '      <p class="modal-sub">You are on the <strong>Pro</strong> plan. Manage your billing and subscription below.</p>' +
      '      <button class="btn-modal-secondary" onclick="window.open(\'https://billing.stripe.com/p/login/7sY8wPehIbUY6Wn6xE6wE00\',\'_blank\')">Manage Subscription</button>' +
      '    </div>' +
      '    <div id="subCompedBlock" style="display:none;">' +
      '      <p class="modal-sub">You\'re on a complimentary Pro plan. Contact us if you need to make changes.</p>' +
      '    </div>' +
      '  </div>' +
      '</div>';
  }

  function buildBizInfoTab() {
    return '' +
      '<div class="acct-tab-panel" id="acctPanelBizInfo" style="display:none;">' +
      '  <h4 class="acct-section-title">Business Info</h4>' +
      '  <div class="row g-3">' +
      '    <div class="col-md-6"><label class="est-label">Company Name</label><input type="text" id="bizName" class="est-input" placeholder="Your Business Name" /></div>' +
      '    <div class="col-md-6"><label class="est-label">Tagline</label><input type="text" id="bizTagline" class="est-input" placeholder="e.g. Marine Repair Specialists" /></div>' +
      '    <div class="col-md-6"><label class="est-label">Phone</label><input type="tel" id="bizPhone" class="est-input" placeholder="(555) 123-4567" /></div>' +
      '    <div class="col-md-6"><label class="est-label">Email</label><input type="email" id="bizEmail" class="est-input" placeholder="you@company.com" /></div>' +
      '    <div class="col-md-6"><label class="est-label">Website</label><input type="url" id="bizWebsite" class="est-input" placeholder="https://yoursite.com" /></div>' +
      '    <div class="col-md-6"><label class="est-label">Address</label><input type="text" id="bizAddress" class="est-input" placeholder="123 Marina Blvd, Daytona Beach, FL" /></div>' +
      '    <div class="col-md-6"><label class="est-label">Estimate # Prefix</label><input type="text" id="bizPrefix" class="est-input" placeholder="e.g. DMG or TE" maxlength="6" /><p class="scope-hint">Estimates will be numbered DMG-20260629-1234</p></div>' +
      '    <div class="col-md-6"><label class="est-label">Logo URL <span class="scope-hint">(link to your logo image)</span></label><input type="url" id="bizLogoUrl" class="est-input" placeholder="https://yoursite.com/logo.png" /><p class="scope-hint">PNG, JPEG, GIF or WebP, up to 1 MB. Google Drive and Dropbox share links work if shared with "Anyone with the link".</p></div>' +
      '    <div class="col-md-12"><label class="est-label">Custom Terms &amp; Conditions <span class="scope-hint">(replaces the standard terms on your printed estimates &mdash; leave blank to keep the default)</span></label><textarea id="bizCustomTerms" class="est-textarea" rows="8" placeholder="Paste your own Terms &amp; Conditions text here. Each clause on its own paragraph."></textarea></div>' +
      '  </div>' +
      '  <button class="btn-modal-primary mt-4" onclick="saveBusinessInfo()">Save Business Info</button>' +
      '  <p class="modal-footer-link" id="bizSaveStatus" role="status" aria-live="polite"></p>' +
      '</div>';
  }

  function buildTrelloTab() {
    return '' +
      '<div class="acct-tab-panel" id="acctPanelTrello" style="display:none;">' +
      '  <h4 class="acct-section-title">Trello Integration <span class="pro-badge-inline">Pro</span></h4>' +
      '  <p class="scope-hint"><a href="/trello-setup.html" target="_blank">Full setup guide &#8599;</a></p>' +
      '  <p class="modal-sub">Connect your Trello account to send estimates directly to your board.</p>' +
      '  <div class="row g-3">' +
      '    <div class="col-12" id="trelloConnectRow">' +
      '      <label class="est-label">Trello API Key</label>' +
      '      <div class="trello-key-row">' +
      '        <input type="text" id="trelloApiKey" class="est-input" placeholder="Paste your Trello API key here" />' +
      '        <button class="btn-trello-auth" id="trelloAuthBtn" onclick="trelloAuthorize()">Authorize Trello &#8599;</button>' +
      '      </div>' +
      '      <p class="scope-hint">Get your API key at <a href="https://trello.com/power-ups/admin" target="_blank">trello.com/power-ups/admin</a></p>' +
      '    </div>' +
      '    <div class="col-12" id="trelloConnectedRow" style="display:none;">' +
      '      <div class="trello-connected-row">' +
      '        <p class="trello-connected-line">&#10003; Trello is connected.</p>' +
      '        <button class="btn-trello-disconnect" id="trelloDisconnectBtn" onclick="trelloDisconnect()">Disconnect Trello</button>' +
      '      </div>' +
      '    </div>' +
      '    <div class="col-12" id="trelloBoardRow" style="display:none;">' +
      '      <label class="est-label">Default Board &amp; List</label>' +
      '      <div class="trello-picker-row">' +
      '        <select id="trelloBoardSelect" class="est-input" onchange="trelloLoadLists()"><option value="">- Select a board -</option></select>' +
      '        <select id="trelloListSelect" class="est-input" onchange="trelloSaveBoardList()"><option value="">- Select a list -</option></select>' +
      '      </div>' +
      '      <button class="btn-trello-load" onclick="trelloLoadBoards()">&#8635; Refresh Boards</button>' +
      '    </div>' +
      '    <div class="col-12"><p class="trello-status" id="trelloStatus"></p></div>' +
      '  </div>' +
      '</div>';
  }

  function buildLibraryTab() {
    return '' +
      '<div class="acct-tab-panel" id="acctPanelLibrary" style="display:none;">' +
      '  <h4 class="acct-section-title">Materials Library <span class="pro-badge-inline">Pro</span></h4>' +
      '  <p class="modal-sub">Save your go-to materials and paint products. Start typing in any item name field to search your library.</p>' +
      '  <div class="lib-add-form row g-2 mb-3">' +
      '    <div class="col-12 col-md-4"><input type="text" id="libNewName" class="est-input" placeholder="Item name (required)" /></div>' +
      '    <div class="col-6 col-md-2"><select id="libNewType" class="est-input"><option value="material">Material</option><option value="paint">Paint</option><option value="other">Other</option></select></div>' +
      '    <div class="col-6 col-md-1"><input type="text" id="libNewUnit" class="est-input" placeholder="Unit" value="each" /></div>' +
      '    <div class="col-6 col-md-2"><input type="number" id="libNewCost" class="est-input" placeholder="Cost $" min="0" step="0.01" /></div>' +
      '    <div class="col-6 col-md-1"><input type="number" id="libNewMarkup" class="est-input" placeholder="Markup %" value="40" min="0" step="1" /></div>' +
      '    <div class="col-12 col-md-3"><input type="url" id="libNewUrl" class="est-input" placeholder="Buy URL (optional)" /></div>' +
      '    <div class="col-12 col-md-2"><button class="btn-modal-secondary w-100" onclick="addLibraryItemFromForm()">+ Add Item</button></div>' +
      '  </div>' +
      '  <p class="lib-status" id="libStatus"></p>' +
      '  <div class="lib-table-wrap">' +
      '    <table class="est-table lib-table">' +
      '      <colgroup><col style="width:35%"><col style="width:12%"><col style="width:12%"><col style="width:12%"><col style="width:20%"><col style="width:9%"></colgroup>' +
      '      <thead><tr><th>Name</th><th>Type</th><th>Cost</th><th>Markup %</th><th>Buy URL</th><th></th></tr></thead>' +
      '      <tbody id="libTableBody"><tr><td colspan="6" style="text-align:center;color:#888;padding:1rem;">Loading...</td></tr></tbody>' +
      '    </table>' +
      '  </div>' +
      '</div>';
  }

  // ── Account Modal (tabbed) ───────────────────────────────────────────────
  function buildAccountModal() {
    // Tab buttons — always show Profile + Subscription; conditionally show Biz/Trello/Library on estimator
    var tabs = '' +
      '<button class="acct-tab active" data-panel="acctPanelProfile" onclick="switchAcctTab(this)">Profile</button>';
    if (isEstimatorPage) {
      tabs += '<button class="acct-tab" data-panel="acctPanelBizInfo" onclick="switchAcctTab(this)">Business</button>';
      tabs += '<button class="acct-tab" data-panel="acctPanelTrello" onclick="switchAcctTab(this)">Trello</button>';
      tabs += '<button class="acct-tab" data-panel="acctPanelLibrary" onclick="switchAcctTab(this)">Library</button>';
    }
    tabs += '<button class="acct-tab" data-panel="acctPanelSubscription" onclick="switchAcctTab(this)">Subscription</button>';

    var panels = buildProfileTab() + buildSubscriptionTab();
    if (isEstimatorPage) {
      panels = buildProfileTab() + buildBizInfoTab() + buildTrelloTab() + buildLibraryTab() + buildSubscriptionTab();
    }

    return '' +
      '<div class="modal-overlay" id="accountModal" style="display:none;" onclick="overlayClose(event,\'accountModal\')">' +
      '  <div class="modal-box modal-wide" onclick="event.stopPropagation()">' +
      '    <button class="modal-close" onclick="closeModal(\'accountModal\')">&#10005;</button>' +
      '    <h3 class="modal-title">My Account</h3>' +
      '    <div class="acct-tabs-row">' + tabs + '</div>' +
      '    <div class="acct-panels">' + panels + '</div>' +
      '  </div>' +
      '</div>';
  }

  // ── Tab switching for account modal ──────────────────────────────────────
  window.switchAcctTab = function (btn) {
    var panelId = btn.getAttribute('data-panel');
    // Deactivate all tabs
    var allTabs = document.querySelectorAll('#accountModal .acct-tab');
    allTabs.forEach(function (t) { t.classList.remove('active'); });
    btn.classList.add('active');
    // Hide all panels
    var allPanels = document.querySelectorAll('#accountModal .acct-tab-panel');
    allPanels.forEach(function (p) { p.style.display = 'none'; });
    // Show target panel
    var target = document.getElementById(panelId);
    if (target) target.style.display = '';
  };

  // ── Open account modal (called by global-auth.js) ────────────────────────
  // Awaits _sessionReady so profile is guaranteed loaded before showing tier.
  window.openAccountModal = async function () {
    if (_sessionReady) await _sessionReady;
    populateAccountModal();
    openModal('accountModal');
  };

  // ── Populate account modal with current user data ────────────────────────
  function populateAccountModal() {
    var user = (typeof getUser === 'function') ? getUser() : null;
    var profile = (typeof getProfile === 'function') ? getProfile() : null;
    if (!user) return;

    // Profile tab
    var nameEl = document.getElementById('profileFullName');
    var emailEl = document.getElementById('profileEmail');
    if (nameEl) nameEl.value = (profile && profile.full_name) ? profile.full_name : '';
    if (emailEl) emailEl.value = user.email || '';

    // Detect Google provider — gray out password fields
    var isGoogle = (user.app_metadata && user.app_metadata.provider === 'google') ||
      (user.identities && user.identities.some(function(i) { return i.provider === 'google'; }));
    var googleNote = document.getElementById('profileGoogleNote');
    var pwFields = document.getElementById('profilePasswordFields');
    if (isGoogle) {
      if (googleNote) googleNote.style.display = '';
      if (pwFields) {
        pwFields.style.opacity = '0.4';
        pwFields.style.pointerEvents = 'none';
      }
    } else {
      if (googleNote) googleNote.style.display = 'none';
      if (pwFields) {
        pwFields.style.opacity = '';
        pwFields.style.pointerEvents = '';
      }
    }

    // Subscription tab
    // Use sessionStorage (set by global-auth.js) as reliable fallback
    var storedTier = sessionStorage.getItem('chemcalc_user_tier');
    var proActive = (storedTier === 'pro') || ((typeof isPro === 'function') ? isPro() : false);
    var hasStripeCustomer = !!(profile && profile.stripe_customer_id);
    var tierEl = document.getElementById('subTierName');
    var upgradeBlock = document.getElementById('subUpgradeBlock');
    var manageBlock = document.getElementById('subManageBlock');
    var compedBlock = document.getElementById('subCompedBlock');
    if (tierEl) tierEl.textContent = proActive ? 'Pro' : 'Free';
    if (upgradeBlock) upgradeBlock.style.display = proActive ? 'none' : '';
    if (manageBlock) manageBlock.style.display = (proActive && hasStripeCustomer) ? '' : 'none';
    if (compedBlock) compedBlock.style.display = (proActive && !hasStripeCustomer) ? '' : 'none';

    // Biz Info tab (only on estimator — populateBizInfoModal() in estimate.js fills
    // the fields; loadBusinessInfo() just returns the saved values)
    if (isEstimatorPage && typeof loadBusinessInfo === 'function') {
      loadBusinessInfo();
    }
  }

  // ── Save Profile function ────────────────────────────────────────────────
  window.saveProfile = async function () {
    var user = (typeof getUser === 'function') ? getUser() : null;
    if (!user) return;

    var newName = document.getElementById('profileFullName').value.trim();
    var newPw = document.getElementById('profileNewPassword').value;
    var confirmPw = document.getElementById('profileConfirmPassword').value;
    var statusEl = document.getElementById('profileSaveStatus');
    window.setSaveStatus(statusEl, 'pending', 'Saving\u2026');

    // Update name in profiles table
    if (newName) {
      var nameFailure = '';
      try {
        var nameRes = await _sb.from('profiles').update({ full_name: newName }).eq('id', user.id);
        if (nameRes.error) nameFailure = nameRes.error.message || 'unknown error';
      } catch (e) {
        nameFailure = (e && e.message) || 'network error';
      }
      if (nameFailure) {
        console.warn('Profile name save error:', nameFailure);
        window.setSaveStatus(statusEl, 'error', 'Couldn\u2019t save your name (' + nameFailure + '). Please try again.');
        return;
      }
    }

    // Update password if provided
    if (newPw) {
      if (newPw.length < 8) {
        window.setSaveStatus(statusEl, 'error', 'Password must be at least 8 characters.');
        return;
      }
      if (newPw !== confirmPw) {
        window.setSaveStatus(statusEl, 'error', 'Passwords do not match.');
        return;
      }
      var result = await _sb.auth.updateUser({ password: newPw });
      if (result.error) {
        window.setSaveStatus(statusEl, 'error', 'Password update failed: ' + result.error.message);
        return;
      }
    }

    window.setSaveStatus(statusEl, 'ok', '\u2713 Saved', 5000);

    // A new name: update the cached profile and publish the shared auth-change event, so the nav greeting
    // (global-auth.js) re-renders with it. A password-only save changes no name and publishes nothing.
    if (newName) {
      var cachedProfile = (typeof window.getProfile === 'function') ? window.getProfile() : null;
      if (cachedProfile && typeof cachedProfile === 'object') cachedProfile.full_name = newName;
      window.dispatchEvent(new CustomEvent('chemcalc:authchange', { detail: {
        user: (typeof window.getUser === 'function') ? window.getUser() : null,
        profile: cachedProfile
      } }));
    }
  };

  // One way to show the result of a save in the account modal. kind: 'pending' | 'ok' | 'error' | 'info'; the colors
  // are the .save-status--* rules in style.css. autoClearMs clears the message later (errors are left until the next save).
  window.setSaveStatus = function (el, kind, message, autoClearMs) {
    if (!el) return;
    clearTimeout(el._saveStatusTimer);
    ['pending', 'ok', 'error', 'info'].forEach(function (k) { el.classList.remove('save-status--' + k); });
    if (kind) el.classList.add('save-status--' + kind);
    el.textContent = message || '';
    if (autoClearMs) {
      el._saveStatusTimer = setTimeout(function () {
        el.textContent = '';
        ['pending', 'ok', 'error', 'info'].forEach(function (k) { el.classList.remove('save-status--' + k); });
      }, autoClearMs);
    }
  };

  // ── Inject modals into the page ──────────────────────────────────────────
  function inject() {
    // Only inject if not already present
    if (document.getElementById('loginModal') || document.getElementById('accountModal')) return;

    var container = document.createElement('div');
    container.id = 'globalModalsContainer';
    container.innerHTML = loginModalHTML + buildAccountModal();
    document.body.appendChild(container);
  }

  // ── Init ─────────────────────────────────────────────────────────────────
  // IMPORTANT: resolveSession() starts IMMEDIATELY at script parse time.
  // It does NOT assume _sb has already loaded -- _doResolveSession() polls
  // for it (bounded wait, ~10s; see line 14 and _doResolveSession() below),
  // since global-account-modal.js can execute before supabase-client.js
  // finishes loading.
  // This gives the async profile fetch maximum time to complete before
  // the user can interact with the page.
  // inject() still waits for DOMContentLoaded because it needs the DOM.
  if (!isEstimatorPage) {
    resolveSession();
  }

  function injectWhenReady() {
    inject();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectWhenReady);
  } else {
    injectWhenReady();
  }
})();


// ── Global Help Modal Opener ─────────────────────────────────────────────────
// Used by HelpButton.lbi on every page that has a #helpModal.
// Shows the correct Guest, Free or Pro content section based on the user's tier.
// NOTE: estimate.js also defines this function, but its version only has the
// free/pro states (no guest case); on estimate.html it loads after this file, so
// it wins there.
// ── openHelpModal (three-state: guest / free / pro) ────────────────────────
// Shows different help content based on auth state:
//   - Not logged in → helpContentGuest (Sign Up / Log In)
//   - Logged in, Free tier → helpContentFree (Upgrade to Pro)
//   - Logged in, Pro tier → helpContentPro (full reference)
// RELIABILITY: Uses sessionStorage.chemcalc_user_tier (set by global-auth.js)
// as primary source. Falls back to getUser()/isPro() from resolveSession().
// This avoids the race condition where resolveSession() hasn't finished yet.
function openHelpModal() {
  // Primary: sessionStorage (set by global-auth.js from the auth state this file resolves)
  var storedTier = sessionStorage.getItem('chemcalc_user_tier');
  // Secondary: internal cache (set by resolveSession in this file)
  var user = (typeof window.getUser === 'function') ? window.getUser() : null;
  var proUser = (typeof window.isPro === 'function') ? window.isPro() : false;

  // Determine which section to show
  var sectionId;
  if (storedTier === 'pro' || proUser) {
    // User is Pro (either source confirms it)
    sectionId = 'helpContentPro';
  } else if (storedTier === 'free' || user) {
    // User is logged in but on Free tier
    sectionId = 'helpContentFree';
  } else {
    // No session detected — guest
    sectionId = 'helpContentGuest';
  }

  // Hide all sections, show the correct one
  document.querySelectorAll('#helpModal .help-modal-section').forEach(function(s) {
    s.classList.remove('active');
  });
  var section = document.getElementById(sectionId);
  if (section) section.classList.add('active');
  openModal('helpModal');
}

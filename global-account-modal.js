// global-account-modal.js
// Injects the Login modal and the tabbed Account modal on every page.
// Holds the Upgrade to Pro plan choice and checkout for every page, and startUpgrade(), which every
// page's upgrade buttons, links and favorite stars call.
// Defines doLogin, doSignup, doGoogleLogin, doLogout, getUser, getProfile and isPro
// when they are not already defined.
//
// Depends on: supabase-client.js (_sb)
// On estimate.html, additional tabs (Biz Info, Trello, Materials Library) are shown.
//
// resolveSession() polls for _sb to appear (bounded wait, ~10s).
(function () {
  'use strict';

  // ── Helpers ──────────────────────────────────────────────────────────────
  function escHtml(str) {
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SELF-CONTAINED AUTH FUNCTIONS
  // These only define themselves if not already present.
  // ══════════════════════════════════════════════════════════════════════════

  // Internal user/profile cache (filled by resolveSession(), which runs on every
  // page except estimate.html)
  var _cachedUser = null;
  var _cachedProfile = null;
  var _sessionReady = null; // Promise: resolves when profile fetch completes
  var _windowsAdded;
  var _windowsReady = new Promise(function (resolve) { _windowsAdded = resolve; }); // resolves when the windows are on the page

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
  // Shared synchronous auth-state getter: returns the current user and profile through getUser()/getProfile().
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
      var options = { data: { full_name: name } };
      var returnTo = window.upgradeReturnUrl();
      if (returnTo) options.emailRedirectTo = returnTo;
      var result = await _sb.auth.signUp({ email: email, password: password, options: options });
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
      // If the server does not confirm, still sign this device out.
      var out = await _sb.auth.signOut();
      if (out && out.error) await _sb.auth.signOut({ scope: 'local' });
      _cachedUser = null;
      _cachedProfile = null;
      // Close the account modal if open
      closeModal('accountModal');
    };
  }

  // ── Internal: resolve session and cache user/profile ─────────────────────
  // This runs at script parse time (in <head>) and starts the profile fetch.
  // _sessionReady resolves when done. It never runs on estimate.html; it runs on every other page.
  function resolveSession() {
    _sessionReady = _doResolveSession();
  }
  async function _doResolveSession() {
    // Polls for _sb until supabase-client.js has defined it; the wait is bounded.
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

    // Broadcast the initial resolution before registering the live listener below.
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
  // UPGRADE TO PRO
  // One plan choice and one checkout for the estimator's upgrade window and the
  // account window's Subscription tab.
  // ══════════════════════════════════════════════════════════════════════════

  var STRIPE_CONFIG = {
    publishableKey: 'pk_live_51TyyPdFiIkcVqHXIWI8Mbd3vG07BDnPrDBxHZYX4wqyVI98erkuantwRmUb851MxRv4fpMUSZguKIgcPuppmGCUZ00WYRLDBcT',
    prices: {
      monthly: 'price_1U1b72FiIkcVqHXIn9kpkCPQ',
      annual:  'price_1U1b8jFiIkcVqHXINIsKENRB'
    },
    checkoutFunctionUrl: 'https://rnrzjlfpwxzomupnxikt.supabase.co/functions/v1/create-checkout',
    successUrl: 'https://chemcalc.co/estimate.html?upgrade=success',
    billingUrl: 'https://billing.stripe.com/p/login/7sY8wPehIbUY6Wn6xE6wE00'
  };

  var PROFILE_WAIT_MS = 8000;    // the longest a checkout click waits for the profile
  var CHECKOUT_WAIT_MS = 20000;  // the longest the checkout request is waited for

  // What is said when the checkout will not sell, by the code it answers with.
  var REFUSED = {
    already_pro: 'This account already has Pro. Please reload the page.',
    has_subscription: 'This account already has a subscription. Your billing page opens next. If a payment failed, update your card there and Pro comes back.'
  };

  var _selectedPlan = 'monthly';
  var _checkoutBusy = false;

  // Highlights the plan in every window. The choice is fixed while a checkout is starting.
  window.setUpgradePlan = function (plan) {
    if (_checkoutBusy) return;
    _selectedPlan = plan;
    document.querySelectorAll('[data-plan]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-plan') === plan);
    });
    var priceEl = document.getElementById('selectedPlanPrice');
    if (priceEl) priceEl.textContent = plan === 'monthly' ? '$5/month' : '$39/year';
  };

  // ── Upgrade after signing in ──
  // A signed-out visitor is asked to sign in, and the upgrade window opens again once they have.
  // The plan is held in memory, and in sessionStorage for a sign-in that leaves the page (Google).
  var RESUME_KEY = 'chemcalc_upgrade_plan';
  var _resumePlan = takeStoredPlan();
  var _resumeFromRedirect = !!_resumePlan;

  function takeStoredPlan() {
    try {
      var plan = sessionStorage.getItem(RESUME_KEY);
      sessionStorage.removeItem(RESUME_KEY);
      return (plan === 'monthly' || plan === 'annual') ? plan : null;
    } catch (e) { return null; }
  }

  function forgetUpgrade() {
    _resumePlan = null;
    try { sessionStorage.removeItem(RESUME_KEY); } catch (e) { /* storage is unavailable */ }
  }

  function askToSignIn() {
    _resumePlan = _selectedPlan;
    _resumeFromRedirect = false;
    try { sessionStorage.setItem(RESUME_KEY, _selectedPlan); } catch (e) { /* storage is unavailable */ }
    closeModal('upgradeModal');
    closeModal('accountModal');
    openModal('loginModal');
    var note = document.getElementById('loginUpgradeNote');
    if (note) note.style.display = '';
  }

  function showUpgrade() {
    if (document.getElementById('upgradeModal')) { openModal('upgradeModal'); return; }
    openAccountModal().then(function () {
      var tab = document.querySelector('#accountModal [data-panel="acctPanelSubscription"]');
      if (tab) switchAcctTab(tab);
    });
  }

  // ── The account behind an upgrade ──
  var UNREAD_ACCOUNT = "We couldn't load your account. Please reload the page and try again.";

  function hasPro(profile) {
    return profile.tier === 'pro' || profile.subscription_status === 'active';
  }

  // The account's tier and subscription status as the server holds them now; null when they cannot be read.
  async function readTier(user) {
    try {
      var result = await _sb.from('profiles').select('tier, subscription_status').eq('id', user.id).single();
      return result.data || null;
    } catch (e) { return null; }
  }

  // Runs on every sign-in state change. A visitor who has Pro is not shown the upgrade window, and one whose
  // profile could not be read is told so.
  function resumeUpgrade(user, profile) {
    if (!_resumePlan) return;
    if (!user) {
      if (_resumeFromRedirect) forgetUpgrade();
      return;
    }
    var plan = _resumePlan;
    forgetUpgrade();
    _windowsReady.then(async function () {
      closeModal('loginModal');
      var account = profile || await readTier(user);
      if (!account) { alert(UNREAD_ACCOUNT); return; }
      if (hasPro(account)) return;
      setUpgradePlan(plan);
      showUpgrade();
    });
  }

  window.addEventListener('chemcalc:authchange', function (e) {
    var state = e.detail || {};
    resumeUpgrade(state.user, state.profile);
  });

  // ── Starting an upgrade ──
  // The estimator's sign-in state is known at auth.js's first announcement; every other page's when the
  // session lookup above ends.
  var _announced = new Promise(function (resolve) {
    window.addEventListener('chemcalc:authchange', resolve, { once: true });
  });
  function whenReady() {
    return Promise.all([_sessionReady || _announced, _windowsReady]);
  }
  // Resolves once the sign-in state is known and the windows are on the page.
  window.whenAccountReady = whenReady;

  // Every "Upgrade to Pro" button and link, and the favorite stars. Signed out: the sign-in window with its
  // upgrade line, then the upgrade offer after signing in. Signed in without Pro: the offer. With Pro: nothing.
  // A profile still loading is waited for; one that cannot be read gets a message and no offer.
  window.startUpgrade = function () {
    return whenReady().then(async function () {
      var user = getUser();
      if (!user) { askToSignIn(); return; }
      var profile = getProfile() || await readTier(user);
      if (!profile) alert(UNREAD_ACCOUNT);
      else if (!hasPro(profile)) showUpgrade();
    });
  };

  // The offer on a given plan, signed out included, for the addresses that open it. Not shown with Pro. A
  // signed-in account whose profile cannot be read gets a message and no offer.
  window.offerUpgrade = function (plan) {
    return whenReady().then(async function () {
      var user = getUser();
      if (user && !getProfile()) {
        // For a sign-in that left the page, resumeUpgrade() gives the message.
        if (!_resumeFromRedirect && !(await readTier(user))) alert(UNREAD_ACCOUNT);
        return;
      }
      if (user && isPro()) return;
      setUpgradePlan(plan);
      showUpgrade();
    });
  };

  // The address a new account's confirmation link is asked to return to while an upgrade is waiting for a
  // sign-in; otherwise null.
  window.upgradeReturnUrl = function () {
    return _resumePlan ? window.location.origin + '/estimate.html?upgrade=' + _resumePlan : null;
  };

  // ── Checkout ──
  // This page's address, without sign-in tokens or an empty fragment.
  function thisPage() {
    var url = window.location.href;
    if (/[#&](access_token|refresh_token)=/.test(url)) url = url.split('#')[0];
    return url.replace(/#$/, '');
  }

  function releaseCheckout() {
    _checkoutBusy = false;
    document.querySelectorAll('[data-checkout]').forEach(function (b) {
      b.disabled = false;
      b.textContent = 'Upgrade to Pro';
    });
  }

  function closeOfferWindows() {
    closeModal('upgradeModal');
    closeModal('accountModal');
  }

  // The promise's value, or null once the time has passed.
  function within(promise, ms) {
    return new Promise(function (resolve) {
      var timer = setTimeout(function () { resolve(null); }, ms);
      promise.then(function (value) { clearTimeout(timer); resolve(value); });
    });
  }

  // Never starts a checkout for an account that has Pro, or whose profile cannot be read.
  window.launchStripeCheckout = async function (clicked) {
    if (_checkoutBusy) return;
    var user = typeof getUser === 'function' ? getUser() : null;
    if (!user) {
      askToSignIn();
      return;
    }
    if (isPro()) { closeOfferWindows(); return; }
    _checkoutBusy = true;
    var plan = _selectedPlan;
    document.querySelectorAll('[data-checkout]').forEach(function (b) { b.disabled = true; });
    if (clicked) clicked.textContent = 'Redirecting to checkout\u2026';
    // The plan is read again before anything is sent; the page's copy is used when that read fails or takes too long.
    var profile = (await within(readTier(user), PROFILE_WAIT_MS)) || getProfile();
    if (!profile || hasPro(profile)) {
      releaseCheckout();
      closeOfferWindows();
      if (!profile) alert(UNREAD_ACCOUNT);
      return;
    }
    var giveUp = new AbortController();
    var timer;
    try {
      var sessionResult = await _sb.auth.getSession();
      var session = sessionResult.data && sessionResult.data.session;
      var authHeader = (session && session.access_token)
        ? { 'Authorization': 'Bearer ' + session.access_token }
        : {};
      timer = setTimeout(function () { giveUp.abort(); }, CHECKOUT_WAIT_MS);
      var res = await fetch(STRIPE_CONFIG.checkoutFunctionUrl, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, authHeader),
        body: JSON.stringify({
          priceId:    STRIPE_CONFIG.prices[plan],
          email:      user.email,
          userId:     user.id,
          successUrl: STRIPE_CONFIG.successUrl,
          cancelUrl:  thisPage()
        }),
        signal: giveUp.signal
      });
      var data = await res.json().catch(function () { return null; });
      if (res.status === 409 && data && REFUSED[data.code]) {
        releaseCheckout();
        closeOfferWindows();
        alert(REFUSED[data.code]);
        if (data.code === 'has_subscription') window.location.href = STRIPE_CONFIG.billingUrl;
        return;
      }
      if (!res.ok) throw new Error('Checkout session creation failed.');
      if (!data || !data.url) throw new Error('No checkout URL returned.');
      window.location.href = data.url;
    } catch (err) {
      console.error('Stripe checkout error:', err);
      releaseCheckout();
      alert('Could not start checkout. Please try again or contact support.');
    } finally {
      clearTimeout(timer);
    }
  };

  // Releases the buttons when the page is shown again, a page kept in memory included.
  window.addEventListener('pageshow', function (e) {
    if (e.persisted || !_checkoutBusy) releaseCheckout();
  });

  // ══════════════════════════════════════════════════════════════════════════
  // MODAL INFRASTRUCTURE
  // ══════════════════════════════════════════════════════════════════════════

  // ── Modal open/close (global) ─────────────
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
    '    <p class="modal-sub" id="loginUpgradeNote" style="display:none;">Sign in or create a free account first. Then you can upgrade to Pro.</p>' +
    '    <div id="authPanelLogin">' +
    '      <p class="modal-sub">Access your saved estimates and contractor pricing.</p>' +
    '      <label class="est-label" for="loginEmail">Email</label>' +
    '      <input type="email" id="loginEmail" class="est-input" placeholder="email@example.com" />' +
    '      <label class="est-label mt-3" for="loginPassword">Password</label>' +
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
    '      <label class="est-label" for="signupName">Full Name</label>' +
    '      <input type="text" id="signupName" class="est-input" placeholder="Your name" />' +
    '      <label class="est-label mt-3" for="signupEmail">Email</label>' +
    '      <input type="email" id="signupEmail" class="est-input" placeholder="email@example.com" />' +
    '      <label class="est-label mt-3" for="signupPassword">Password</label>' +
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
      '      <label class="est-label" for="profileFullName">Full Name</label>' +
      '      <input type="text" id="profileFullName" class="est-input" placeholder="Your name" />' +
      '    </div>' +
      '    <div class="col-md-6">' +
      '      <label class="est-label" for="profileEmail">Email</label>' +
      '      <input type="email" id="profileEmail" class="est-input" readonly />' +
      '    </div>' +
      '  </div>' +
      '  <div id="profilePasswordSection" class="mt-4">' +
      '    <h5 class="acct-subsection-title">Change Password</h5>' +
      '    <p class="scope-hint" id="profileGoogleNote" style="display:none;">You signed in with Google. Password is managed by Google.</p>' +
      '    <div class="row g-3" id="profilePasswordFields">' +
      '      <div class="col-md-6">' +
      '        <label class="est-label" for="profileNewPassword">New Password</label>' +
      '        <input type="password" id="profileNewPassword" class="est-input" placeholder="Min. 8 characters" />' +
      '      </div>' +
      '      <div class="col-md-6">' +
      '        <label class="est-label" for="profileConfirmPassword">Confirm New Password</label>' +
      '        <input type="password" id="profileConfirmPassword" class="est-input" placeholder="Confirm password" />' +
      '      </div>' +
      '    </div>' +
      '  </div>' +
      '  <button class="btn-modal-primary mt-4" onclick="saveProfile()">Save Profile</button>' +
      '  <p class="modal-footer-link" id="profileSaveStatus" role="status" aria-live="polite"></p>' +
      '  <p class="modal-footer-link" id="profileOwnerLink" hidden><a href="/lettering-orders.html">Jobs and vinyl</a></p>' +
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
      '      <p class="modal-sub">Upgrade to Pro for cloud saving, materials library, saved clients, Trello integration, and more.</p>' +
      '      <div class="plan-toggle-row">' +
      '        <button class="btn-plan-toggle active" data-plan="monthly" onclick="setUpgradePlan(\'monthly\')">Monthly — $5/mo</button>' +
      '        <button class="btn-plan-toggle" data-plan="annual" onclick="setUpgradePlan(\'annual\')">Annual — $39/yr</button>' +
      '      </div>' +
      '      <button class="btn-modal-primary mt-3" data-checkout onclick="launchStripeCheckout(this)">Upgrade to Pro</button>' +
      '    </div>' +
      '    <div id="subManageBlock" style="display:none;">' +
      '      <p class="modal-sub">You are on the <strong>Pro</strong> plan. Manage your billing and subscription below.</p>' +
      '      <button class="btn-modal-secondary" onclick="window.open(\'' + STRIPE_CONFIG.billingUrl + '\',\'_blank\')">Manage Subscription</button>' +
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
      '    <div class="col-md-6"><label class="est-label" for="bizName">Company Name</label><input type="text" id="bizName" class="est-input" placeholder="Your Business Name" /></div>' +
      '    <div class="col-md-6"><label class="est-label" for="bizTagline">Tagline</label><input type="text" id="bizTagline" class="est-input" placeholder="e.g. Marine Repair Specialists" /></div>' +
      '    <div class="col-md-6"><label class="est-label" for="bizPhone">Phone</label><input type="tel" id="bizPhone" class="est-input" placeholder="(555) 123-4567" /></div>' +
      '    <div class="col-md-6"><label class="est-label" for="bizEmail">Email</label><input type="email" id="bizEmail" class="est-input" placeholder="you@company.com" /></div>' +
      '    <div class="col-md-6"><label class="est-label" for="bizWebsite">Website</label><input type="url" id="bizWebsite" class="est-input" placeholder="https://yoursite.com" /></div>' +
      '    <div class="col-md-6"><label class="est-label" for="bizAddress">Address</label><input type="text" id="bizAddress" class="est-input" placeholder="123 Marina Blvd, Daytona Beach, FL" /></div>' +
      '    <div class="col-md-6"><label class="est-label" for="bizPrefix">Estimate # Prefix</label><input type="text" id="bizPrefix" class="est-input" placeholder="e.g. DMG or TE" maxlength="6" /><p class="scope-hint">Estimates will be numbered DMG-20260629-1234</p></div>' +
      '    <div class="col-md-6"><label class="est-label" for="bizLogoUrl">Logo URL <span class="scope-hint">(link to your logo image)</span></label><input type="url" id="bizLogoUrl" class="est-input" placeholder="https://yoursite.com/logo.png" /><p class="scope-hint">PNG, JPEG, GIF or WebP, up to 1 MB. Google Drive and Dropbox share links work if shared with "Anyone with the link".</p></div>' +
      '    <div class="col-md-12"><label class="est-label" for="bizCustomTerms">Custom Terms &amp; Conditions <span class="scope-hint">(replaces the standard terms on your printed estimates &mdash; leave blank to keep the default)</span></label><textarea id="bizCustomTerms" class="est-textarea" rows="8" placeholder="Paste your own Terms &amp; Conditions text here. Each clause on its own paragraph."></textarea></div>' +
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
      '      <label class="est-label" for="trelloApiKey">Trello API Key</label>' +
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
      '      <label class="est-label" for="trelloBoardSelect">Default Board &amp; List</label>' +
      '      <div class="trello-picker-row">' +
      '        <select id="trelloBoardSelect" class="est-input" onchange="trelloLoadLists()"><option value="">- Select a board -</option></select>' +
      '        <select id="trelloListSelect" aria-label="Default list" class="est-input" onchange="trelloSaveBoardList()"><option value="">- Select a list -</option></select>' +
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
      '    <div class="col-12 col-md-4"><input type="text" id="libNewName" aria-label="Item name (required)" class="est-input" placeholder="Item name (required)" /></div>' +
      '    <div class="col-6 col-md-2"><select id="libNewType" aria-label="Item type" class="est-input"><option value="material">Material</option><option value="paint">Paint</option><option value="other">Other</option></select></div>' +
      '    <div class="col-6 col-md-1"><input type="text" id="libNewUnit" aria-label="Unit" class="est-input" placeholder="Unit" value="each" /></div>' +
      '    <div class="col-6 col-md-2"><input type="number" id="libNewCost" aria-label="Cost $" class="est-input" placeholder="Cost $" min="0" step="0.01" /></div>' +
      '    <div class="col-6 col-md-1"><input type="number" id="libNewMarkup" aria-label="Markup %" class="est-input" placeholder="Markup %" value="40" min="0" step="1" /></div>' +
      '    <div class="col-12 col-md-3"><input type="url" id="libNewUrl" aria-label="Buy URL (optional)" class="est-input" placeholder="Buy URL (optional)" /></div>' +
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
      buildSavedClientsSection() +
      '</div>';
  }

  function buildSavedClientsSection() {
    return '' +
      '<div class="acct-clients d-none" id="acctClients">' +
      '  <h4 class="acct-section-title">Saved Clients <span class="pro-badge-inline">Pro</span></h4>' +
      '  <div class="row g-2 mb-2">' +
      '    <div class="col-12 col-md-8"><input type="text" id="clientsSearch" class="est-input" placeholder="Search clients" aria-label="Search clients" /></div>' +
      '    <div class="col-12 col-md-4"><button type="button" class="btn-modal-secondary w-100" id="clientsAddBtn">Add client</button></div>' +
      '  </div>' +
      '  <p class="lib-status" id="clientsStatus" role="status"></p>' +
      '  <div class="clients-list" id="clientsList"></div>' +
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
  // Awaits _sessionReady before showing the tier.
  window.openAccountModal = async function () {
    if (_sessionReady) await _sessionReady;
    populateAccountModal();
    if (typeof refreshSavedClientsAccount === 'function') refreshSavedClientsAccount();
    openModal('accountModal');
  };

  // ── Populate account modal with current user data ────────────────────────
  function populateAccountModal() {
    var user = (typeof getUser === 'function') ? getUser() : null;
    var profile = (typeof getProfile === 'function') ? getProfile() : null;
    var ownerLink = document.getElementById('profileOwnerLink');
    // the shop owner's account has the way to the jobs page
    if (ownerLink) ownerLink.hidden = !(user && user.app_metadata && user.app_metadata.role === 'owner');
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
    // Use sessionStorage as a fallback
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

    // Biz Info tab (only on estimator); loadBusinessInfo() returns the saved values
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

    // A new name: update the cached profile and publish the shared auth-change event.
    // A password-only save changes no name and publishes nothing.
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
    watchLoginModal();
  }

  // Closing the sign-in window by hand drops a held upgrade; its upgrade line lasts for one opening.
  function watchLoginModal() {
    var login = document.getElementById('loginModal');
    var note = document.getElementById('loginUpgradeNote');
    login.querySelector('.modal-close').addEventListener('click', forgetUpgrade);
    login.addEventListener('click', function (e) { if (e.target === login) forgetUpgrade(); });
    new MutationObserver(function () { if (login.style.display === 'none') note.style.display = 'none'; })
      .observe(login, { attributes: true, attributeFilter: ['style'] });
  }

  // ── Init ─────────────────────────────────────────────────────────────────
  // resolveSession() starts at script parse time; _doResolveSession() polls for _sb (bounded wait, ~10s).
  // inject() waits for DOMContentLoaded.
  if (!isEstimatorPage) {
    resolveSession();
  }

  function injectWhenReady() {
    inject();
    _windowsAdded();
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
// ── openHelpModal (three-state: guest / free / pro) ────────────────────────
// Shows different help content based on auth state:
//   - Not logged in → helpContentGuest (Sign Up / Log In)
//   - Logged in, Free tier → helpContentFree (Upgrade to Pro)
//   - Logged in, Pro tier → helpContentPro (full reference)
// Uses sessionStorage.chemcalc_user_tier as the primary source;
// falls back to getUser()/isPro().
function openHelpModal() {
  // Primary: sessionStorage
  var storedTier = sessionStorage.getItem('chemcalc_user_tier');
  // Secondary: internal cache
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

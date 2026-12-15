// global-auth.js
// Adds a site-wide login indicator to the nav on every page.
// Shows "Hi, [Name]" when logged in, or "Log In / Sign Up" when not.
// Reads the shared auth state published by global-account-modal.js.

(function () {
  'use strict';

  // ── 1. Inject the nav indicator element ──────────────────────────────────
  // Inserts a small pill into the nav.

  function injectIndicator() {
    var nav = document.getElementById('mainNav');
    if (!nav) return; // nav not found on this page — do nothing

    // Skip if the indicator already exists
    if (document.getElementById('navAuthIndicator')) return;

    var el = document.createElement('span');
    el.id = 'navAuthIndicator';
    el.className = 'nav-auth-indicator';
    el.innerHTML = ''; // empty until auth resolves
    nav.appendChild(el);
  }

  // ── 2. Update the indicator based on auth state ──────────────────────────
  function updateIndicator(user, profile) {
    var el = document.getElementById('navAuthIndicator');
    if (!el) return;

    if (user) {
      // Prefer full_name from profile, fall back to email prefix
      var displayName = (profile && profile.full_name)
        ? profile.full_name.split(' ')[0]   // first name only
        : user.email.split('@')[0];

      el.innerHTML =
        '<a href="#" class="nav-auth-name" onclick="openAccountModal(); return false;">Hi, ' + escHtml(displayName) + '</a>';
    } else {
      el.innerHTML =
        '<a href="#" class="nav-auth-login" onclick="openModal(\'loginModal\'); return false;">Log In / Sign Up</a>';
    }
  }

  // ── 3. Escape helper ─────────────────────────
  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ── 3b. Show the History link to Pro users ───────────────────────────────
  // Shows the nav History link for Pro users and hides it otherwise; does nothing when the link is absent.
  function updateHistoryLink(isPro) {
    var link = document.getElementById('navHistoryLink');
    if (link) link.classList.toggle('d-none', !isPro);
  }

  // ── 4. Apply a resolved (user, profile) pair sitewide ────────────────────
  // Shared by the initial getAuthState() read and every later
  // chemcalc:authchange event. autofillEmailFields is only called when there's
  // a real user.
  function applyAuthState(user, profile) {
    updateIndicator(user, profile);
    var isPro = !!(user && profile && (profile.tier === 'pro' || profile.subscription_status === 'active'));
    updateHistoryLink(isPro);
    if (user) {
      sessionStorage.setItem('chemcalc_user_tier', isPro ? 'pro' : 'free');
      autofillEmailFields(user.email);
    } else {
      sessionStorage.setItem('chemcalc_user_tier', 'guest');
    }
  }

  // ── 5. Init: read the shared auth state, then listen for changes ─────────
  // Reads global-account-modal.js's shared getAuthState() and listens for chemcalc:authchange.
  async function init() {
    injectIndicator();

    // Guard: _sb must be available (supabase-client.js loaded first)
    if (typeof _sb === 'undefined') {
      console.warn('global-auth.js: _sb not found. Load supabase-client.js first.');
      return;
    }

    var initialState = (typeof window.getAuthState === 'function') ? window.getAuthState() : { user: null, profile: null };
    applyAuthState(initialState.user, initialState.profile);

    // Live updates (login/logout without a page nav) arrive via this event
    window.addEventListener('chemcalc:authchange', function (e) {
      applyAuthState(e.detail.user, e.detail.profile);
    });
  }

  // ── 6. Autofill email fields for logged-in users ─────────────────────────
  // Fills any input with id="emailInput" with the logged-in user's email.
  function autofillEmailFields(email) {
    var fields = ['emailInput'];
    fields.forEach(function (id) {
      var el = document.getElementById(id);
      if (el && !el.value) {
        el.value = email;
      }
    });
  }

  // ── 7. Run on DOMContentLoaded ────────────────────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();

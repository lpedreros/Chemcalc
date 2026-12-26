/* ============================================================
   stripe-checkout.js — the estimator's return from Stripe Checkout
   global-account-modal.js holds the plan choice and starts checkout.
   ============================================================ */

/* ── Handle return from Stripe (success / cancelled) ──────── */
function handleStripeReturn() {
  const params = new URLSearchParams(window.location.search);
  const status = params.get('upgrade');
  if (!status) return;

  // Clean the URL
  const cleanUrl = window.location.pathname;
  window.history.replaceState({}, '', cleanUrl);

  if (status === 'success') {
    // Reload the profile to pick up the new tier
    setTimeout(async () => {
      if (typeof loadProfile === 'function') await loadProfile();
      if (typeof applyAuthUI === 'function') applyAuthUI();
      alert('Welcome to ChemCalc Pro! Your account has been upgraded.');
    }, 2000);
  } else if (status === 'cancelled') {
    // Silent — user cancelled, no action needed
  }
}

/* ── Init: run on page load ── */
document.addEventListener('DOMContentLoaded', handleStripeReturn);

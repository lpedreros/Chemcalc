/* ============================================================
   stripe-checkout.js — the estimator's ?upgrade= addresses: the return from
   Stripe Checkout, and the links that open the upgrade offer on a plan.
   global-account-modal.js holds the plan choice and starts checkout.
   ============================================================ */

/* Removes the upgrade parameter and an empty fragment. Other parameters and sign-in details stay. */
function cleanUpgradeAddress() {
  const url = new URL(window.location.href);
  url.searchParams.delete('upgrade');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

/* ── Handle ?upgrade= (success / cancelled / monthly / annual) ──────── */
function handleStripeReturn() {
  const params = new URLSearchParams(window.location.search);
  const status = params.get('upgrade');
  if (!status) return;

  if (status === 'monthly' || status === 'annual') {
    cleanUpgradeAddress();
    // Cleaned again once the sign-in state is known: reading sign-in details leaves an empty fragment.
    if (typeof window.offerUpgrade === 'function') window.offerUpgrade(status).then(cleanUpgradeAddress);
    return;
  }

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

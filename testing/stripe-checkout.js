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
    confirmUpgrade();
  } else if (status === 'cancelled') {
    // Silent — user cancelled, no action needed
  }
}

/* ── Back from a paid checkout ──────────────────────────────────────── */
const CONFIRM_EVERY_MS = 2000;
const CONFIRM_FOR_MS = 30000;

// Reads the profile until the account has Pro, then shows Pro on the page and welcomes. Says nothing when signed out.
async function confirmUpgrade() {
  if (typeof window.whenAccountReady !== 'function') return;
  await window.whenAccountReady();
  if (!getUser()) return;
  const end = Date.now() + CONFIRM_FOR_MS;
  while (!isPro() && Date.now() < end) {
    loadProfile();   // not waited for: a read that does not answer holds nothing up
    await new Promise(resolve => setTimeout(resolve, CONFIRM_EVERY_MS));
  }
  if (!isPro()) {
    alert('Thank you. Your payment is still being confirmed. Please reload this page in a few minutes.');
    return;
  }
  applyAuthUI();
  alert('Welcome to ChemCalc Pro! Your account has been upgraded.');
}

/* ── Init: run on page load ── */
document.addEventListener('DOMContentLoaded', handleStripeReturn);

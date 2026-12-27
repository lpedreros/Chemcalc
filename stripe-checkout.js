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
const LOAD_WAIT_MS = 8000;

// True when the server says the account has Pro. Reads the tier and subscription status only; the page's copy of the
// profile is left as it is.
async function serverSaysPro(userId) {
  try {
    const { data } = await _sb.from('profiles').select('tier, subscription_status').eq('id', userId).single();
    return data?.tier === 'pro' || data?.subscription_status === 'active';
  } catch (e) { return false; }
}

// Starts a read every 2 seconds, whether or not the one before has answered. True at the first read that says Pro,
// false when 30 seconds pass without one.
function waitForPro(userId) {
  return new Promise(resolve => {
    const finish = pro => { clearTimeout(limit); clearInterval(timer); resolve(pro); };
    const read = () => serverSaysPro(userId).then(pro => { if (pro) finish(true); });
    const limit = setTimeout(finish, CONFIRM_FOR_MS, false);
    const timer = setInterval(read, CONFIRM_EVERY_MS);
    read();
  });
}

// Waits for the account to have Pro, loads the profile, shows Pro on the page and welcomes. Says nothing when signed out.
async function confirmUpgrade() {
  if (typeof window.whenAccountReady !== 'function') return;
  await window.whenAccountReady();
  const user = getUser();
  if (!user) return;
  if (!isPro() && await waitForPro(user.id)) {
    // one load of the profile, given up after 8 seconds
    await Promise.race([loadProfile(), new Promise(resolve => setTimeout(resolve, LOAD_WAIT_MS))]).catch(() => {});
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

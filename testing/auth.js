/* ============================================================
   auth.js — ChemCalc Estimator Authentication
   Supabase email + Google OAuth, session management, profile
   ============================================================ */

// Supabase client _sb is now initialized globally in supabase-client.js
// Ensure supabase-client.js is loaded before auth.js

// Current session state
let currentUser    = null;
let currentProfile = null;

/* ── Initialise on page load ─────────────────────────────── */
let authInitDone = false;
async function authInit() {
  if (authInitDone) return;
  authInitDone = true;
  const { data: { session } } = await _sb.auth.getSession();
  if (session) {
    currentUser = session.user;
    await loadProfile();
  }
  applyAuthUI();

  // Listen for auth state changes (login / logout / token refresh)
  _sb.auth.onAuthStateChange(async (event, session) => {
    if (session) {
      currentUser = session.user;
      await loadProfile();
    } else {
      currentUser    = null;
      currentProfile = null;
    }
    applyAuthUI();
  });
}

/* ── Load profile from Supabase ──────────────────────────── */
// Every profiles column the browser may read. NOT select('*'): the database hides trello_api_key and trello_token from the
// browser (only the `trello` Edge Function reads them) and refuses any select that includes a hidden column. A new profiles
// column the page needs must be added here AND get its own GRANT SELECT (column) in the migration that adds it.
const PROFILE_COLUMNS = 'id, created_at, email, full_name, company_name, estimate_prefix, logo_url, tier, ' +
  'stripe_customer_id, stripe_subscription_id, subscription_status, ' +
  'trello_board_id, trello_board_name, trello_list_id, trello_list_name, ' +
  'biz_name, biz_tagline, biz_phone, biz_email, biz_website, biz_address, biz_prefix, biz_logo_url, ' +
  'biz_logo_copy_url, biz_logo_copy_source, biz_logo_copied_at, ' +
  'beta_tester, biz_custom_terms, trello_connected';
// The three logo-copy columns (written only by the logo-import function, readable here). A page that reaches a database without them
// (42703 column missing, 42501 no grant) must still read the profile, or every Pro user would look like a free user.
const PROFILE_LOGO_COPY_COLUMNS = ', biz_logo_copy_url, biz_logo_copy_source, biz_logo_copied_at';

async function loadProfile() {
  if (!currentUser) return;
  let { data, error } = await _sb
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', currentUser.id)
    .single();
  // TRANSITIONAL: until migration add_profiles_trello_connected is applied, that column does not exist (42703) and the whole
  // select fails, which would make every Pro user look like a free user. Retry without it. Delete this once the migration is live.
  // The same retry also drops the three logo-copy columns, and on 42501 (no grant) drops only those: ONE retry, then the answer is used.
  if (error && (error.code === '42703' || error.code === '42501')) {
    let retryColumns = PROFILE_COLUMNS.replace(PROFILE_LOGO_COPY_COLUMNS, '');
    if (error.code === '42703') retryColumns = retryColumns.replace(', trello_connected', '');
    ({ data, error } = await _sb
      .from('profiles')
      .select(retryColumns)
      .eq('id', currentUser.id)
      .single());
  }
  if (!error && data) currentProfile = data;
}

/* ── Apply UI based on auth state ────────────────────────── */
function applyAuthUI() {
  const tierLabel    = document.getElementById('tierLabel');
  const loginBtn     = document.getElementById('loginBtn');
  const logoutBtn    = document.getElementById('logoutBtn');
  const upgradeBtn   = document.querySelector('.btn-tier-upgrade');
  const manageSubBtn = document.getElementById('manageSubBtn');
  const manageSubCompedBtn = document.getElementById('manageSubCompedBtn');
  const tier         = currentProfile ? currentProfile.tier : 'free';
  const proActive    = isPro();
  const hasStripeCustomer = !!(currentProfile && currentProfile.stripe_customer_id);

  if (currentUser) {
    const name = currentProfile?.full_name || currentUser.email;
    const betaTester = currentProfile?.beta_tester === true;
    if (tierLabel) {
      const lockIcon = proActive ? '\uD83D\uDD13' : '\uD83D\uDD10';
      const tierText = proActive ? 'Pro' : 'Free';
      const badgeHTML = betaTester
        ? ' <span class="beta-crew-badge" title="Beta Crew Member"><img src="kite_icon_32.png" alt="kite" class="kite-icon"> Beta Crew</span>'
        : '';
      tierLabel.innerHTML = lockIcon + ' ' + tierText + ' \u2014 ' + name + badgeHTML;
      tierLabel.className = 'tier-label' + (proActive ? ' pro' : '');
    }
    if (loginBtn)  loginBtn.style.display  = 'none';
    if (logoutBtn) logoutBtn.style.display = 'inline-block';
    // Show Manage Subscription for Pro, Upgrade button for Free
    if (upgradeBtn)   upgradeBtn.style.display   = proActive ? 'none'         : 'inline-block';
    if (manageSubBtn) manageSubBtn.style.display = (proActive && hasStripeCustomer) ? 'inline-block' : 'none';
    if (manageSubCompedBtn) manageSubCompedBtn.style.display = (proActive && !hasStripeCustomer) ? 'inline-block' : 'none';
  } else {
    if (tierLabel) {
      tierLabel.textContent = '\uD83D\uDD10 Free Plan';
      tierLabel.className   = 'tier-label';
    }
    if (loginBtn)     loginBtn.style.display     = 'inline-block';
    if (logoutBtn)    logoutBtn.style.display    = 'none';
    if (upgradeBtn)   upgradeBtn.style.display   = 'inline-block';
    if (manageSubBtn) manageSubBtn.style.display = 'none';
    if (manageSubCompedBtn) manageSubCompedBtn.style.display = 'none';
  }

  // Tell estimate.js what tier we're on
  if (typeof setUserTier === 'function') setUserTier(proActive ? 'pro' : tier);
}

/* ── Email / Password login ──────────────────────────────── */
async function doLogin() {
  const email    = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errEl    = document.getElementById('loginError');
  if (errEl) errEl.textContent = '';

  if (!email || !password) {
    if (errEl) errEl.textContent = 'Please enter your email and password.';
    return;
  }

  const { error } = await _sb.auth.signInWithPassword({ email, password });
  if (error) {
    if (errEl) errEl.textContent = error.message;
  } else {
    closeModal('loginModal');
  }
}

/* ── Google OAuth login ──────────────────────────────────── */
async function doGoogleLogin() {
  const { error } = await _sb.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin + window.location.pathname + window.location.search,
      queryParams: {
        prompt: 'select_account'
      }
    }
  });
  if (error) alert('Google sign-in failed: ' + error.message);
}

/* ── Email sign-up ───────────────────────────────────────── */
async function doSignup() {
  const email    = document.getElementById('signupEmail').value.trim();
  const password = document.getElementById('signupPassword').value;
  const name     = document.getElementById('signupName').value.trim();
  const errEl    = document.getElementById('signupError');
  if (errEl) errEl.textContent = '';

  if (!email || !password || !name) {
    if (errEl) errEl.textContent = 'All fields are required.';
    return;
  }
  if (password.length < 8) {
    if (errEl) errEl.textContent = 'Password must be at least 8 characters.';
    return;
  }

  const { error } = await _sb.auth.signUp({
    email,
    password,
    options: { data: { full_name: name } }
  });

  if (error) {
    if (errEl) errEl.textContent = error.message;
  } else {
    closeModal('loginModal');
    alert('Account created! Check your email to confirm your address, then log in.');
  }
}

/* ── Logout ──────────────────────────────────────────────── */
async function doLogout() {
  // supabase-js 2.119.0 and later keeps the session when the server does not confirm a sign-out. Log Out must still sign this device out.
  const { error } = await _sb.auth.signOut();
  if (error) await _sb.auth.signOut({ scope: 'local' });
}

/* ── Save estimate to Supabase ───────────────────────────── */
/* Saves an estimate. With no existingId it inserts a new row. With an existingId it updates that row instead (never
   touching user_id, status or the Trello link); if no row matched (deleted elsewhere) it inserts a new one, and a real
   update error is returned as is so it can never turn into a duplicate. Returns { data: row, error } either way. */
/* Hourly rate: a typed 0 is a real rate; only a blank or non-numeric value falls back to 100. */
function hourlyRateOrDefault(v) {
  var n = parseFloat(v);
  return isNaN(n) ? 100 : n;
}

async function saveEstimateToSupabase(payload, existingId) {
  if (!currentUser) return { error: { message: 'Not logged in.' } };

  var matTotal  = (payload.materials || []).reduce(function(s, r) { return s + ((r.qty || 1) * (r.cost || 0) * (1 + (r.markup || 0) / 100)); }, 0);
  var paintTotal = (payload.paint || []).reduce(function(s, r) { return s + ((r.qty || 1) * (r.cost || 0) * (1 + (r.markup || 0) / 100)); }, 0);
  // Labor is hours x hourly rate over every row of every task, summed per task like calcTaskTotal() in estimate.js.
  // A blank or non-numeric rate bills at 100; a rate of 0 stays 0 (hourlyRateOrDefault, the same fallback the page uses).
  var laborRate  = hourlyRateOrDefault(payload.hourlyRate);
  var laborTotal = (payload.tasks || []).reduce(function(s, t) {
    var taskTotal = 0;
    (t.rows || []).forEach(function(r) { taskTotal += (parseFloat(r.hours) || 0) * laborRate; });
    return s + taskTotal;
  }, 0);

  const row = {
    user_id:         currentUser.id,
    company_name:    currentProfile?.company_name || 'ChemCalc',
    estimate_number: payload.estimateNumber,
    estimate_name:   payload.estimateName || '',
    valid_until:     payload.estimateValidUntil || null,
    customer_first:  payload.clientFirst  || '',
    customer_last:   payload.clientLast   || '',
    customer_phone:  payload.clientPhone  || '',
    customer_email:  payload.clientEmail  || '',
    boat_name:       payload.boatName     || '',
    boat_make:       payload.boatMake     || '',
    boat_model:      payload.boatModel    || '',
    hin:             payload.boatHIN      || '',
    materials_total: matTotal,
    paint_total:     paintTotal,
    labor_total:     laborTotal,
    grand_total:     parseFloat(payload.grandTotal) || 0,
    hourly_rate:     parseFloat(payload.hourlyRate) || 0,
    estimate_data:   payload,
    status:          'draft',
    notes:           payload.scopeNotes || ''
  };

  if (existingId) {
    var updateRow = Object.assign({}, row);
    delete updateRow.user_id;
    delete updateRow.status;
    var upd = await _sb.from('estimates').update(updateRow).eq('id', existingId).eq('user_id', currentUser.id).select();
    if (upd.error) return { data: null, error: upd.error };
    if (upd.data && upd.data.length) return { data: upd.data[0], error: null };
    // no row matched (deleted in another tab, or not this user's): fall through to a normal insert
  }
  return await _sb.from('estimates').insert(row).select().single();
}

/* ── Client name for lists: the company when filled, else First + Last ── */
function estimateClientName(company, first, last) {
  var c = String(company == null ? '' : company).trim();
  if (c) return c;
  return [first, last]
    .map(function (v) { return String(v == null ? '' : v).trim(); })
    .filter(Boolean)
    .join(' ');
}

/* ── Estimate title and file name: Client - Boat Name - Make - Boat # - HIN - Estimate # ── */
function estimateTitle(d) {
  d = d || {};
  var clean = function (v) { return String(v == null ? '' : v).trim(); };
  return [
    estimateClientName(d.clientCompany, d.clientFirst, d.clientLast),
    clean(d.boatName),
    clean(d.boatMake) || clean(d.boatModel),
    clean(d.boatNumber),
    clean(d.boatHIN),
    clean(d.estimateNumber)
  ].filter(Boolean).join(' - ') || 'Estimate';
}

function estimateFileName(d, suffix) {
  var clean = function (text) {
    return String(text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9 ._()&,'+-]/g, ' ')
      .replace(/ {2,}/g, ' ')
      .replace(/^[ .]+|[ .]+$/g, '');
  };
  var base = clean(estimateTitle(d));
  if (base.length > 100) {
    // a long title is shortened before " - <estimate number>", so the file name still ends with the number
    var number = clean(String((d && d.estimateNumber) == null ? '' : d.estimateNumber).trim());
    var tail = number ? ' - ' + number : '';
    if (tail && tail.length <= 90 && base.slice(-tail.length) === tail) {
      base = base.slice(0, 100 - tail.length).replace(/^[ .]+|[ .]+$/g, '') + tail;
    }
  }
  base = base.slice(0, 100).replace(/^[ .]+|[ .]+$/g, '');
  if (!base) base = 'Estimate';
  var tag = String(suffix == null ? '' : suffix).trim();
  return base + (tag ? ' (' + tag + ')' : '') + '.pdf';
}

/* ── History row: Client - Make Model ── */
function estimateHistoryLine(company, first, last, make, model) {
  var clean = function (v) { return String(v == null ? '' : v).trim(); };
  var boat = [clean(make), clean(model)].filter(Boolean).join(' ');
  return [estimateClientName(company, first, last), boat].filter(Boolean).join(' - ');
}

/* ── Load saved estimates from Supabase ──────────────────── */
async function loadEstimatesFromSupabase() {
  if (!currentUser) return [];
  const listColumns = 'id, estimate_number, estimate_name, customer_first, customer_last, boat_make, boat_model, grand_total, created_at, updated_at, status';
  const query = (columns) => _sb
    .from('estimates')
    .select(columns)
    .eq('user_id', currentUser.id)
    .order('created_at', { ascending: false });
  // client_company is read from the saved estimate JSON; if that select is rejected, fall back to the plain list.
  let res = await query(listColumns + ', client_company:estimate_data->>clientCompany');
  if (res.error) {
    console.warn('loadEstimatesFromSupabase: select with client_company failed, retrying without it:', res.error.message || res.error);
    res = await query(listColumns);
  }
  if (res.error) return [];
  return res.data || [];
}

/* ── Load a single estimate by ID ────────────────────────── */
async function loadEstimateById(id) {
  if (!currentUser) return null;
  const { data, error } = await _sb
    .from('estimates')
    .select('estimate_data')
    .eq('id', id)
    .eq('user_id', currentUser.id)
    .single();
  if (error || !data) return null;
  return data.estimate_data;
}

/* ── Delete a saved estimate ─────────────────────────────── */
async function deleteEstimateById(id) {
  if (!currentUser) return;
  await _sb.from('estimates').delete().eq('id', id).eq('user_id', currentUser.id);
}

/* ── Get current profile (for estimate.js to read) ──────── */
function getProfile()    { return currentProfile; }
function getUser()       { return currentUser; }
function isLoggedIn()    { return !!currentUser; }
function isPro()         { return currentProfile?.tier === 'pro' || currentProfile?.subscription_status === 'active'; }
function isBetaTester()  { return currentProfile?.beta_tester === true; }

/* ── Auto-init: run authInit on every page that loads auth.js ── */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', authInit);
} else {
  authInit();
}

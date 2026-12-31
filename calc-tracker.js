// calc-tracker.js
// Shared analytics module for all ChemCalc calculator pages.
//
// WHAT IT DOES:
//   - Logs one row to the `calculator_events` Supabase table once an
//     answer settles (13s debounced), or right away for Print/Email Me.
//   - Attaches user_id if the visitor is logged in.
//   - Attaches a session_id (random, per browser session, no login needed).
//   - Attaches approximate country + city via IP geolocation (one call per session).
//   - Exposes markEmailCaptured() to set the email_captured flag.
//
// DEPENDENCIES:
//   - Uses the _sb Supabase client.
// ============================================================

// ── Session ID ──────────────────────────────────────────────
// One random ID per browser session, stored in sessionStorage.
function getSessionId() {
  let sid = sessionStorage.getItem('cc_session_id');
  if (!sid) {
    sid = 'sess_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem('cc_session_id', sid);
  }
  return sid;
}

// ── IP Geolocation ───────────────────────────────────────────
// Fetches country + city once per session, then caches in sessionStorage.
// Uses the ipapi.co free tier (1,000 requests/day).
// If the call fails, the location is null.
async function getLocation() {
  const cached = sessionStorage.getItem('cc_location');
  if (cached) {
    try { return JSON.parse(cached); } catch(e) { /* fall through */ }
  }
  try {
    const res = await fetch('https://ipapi.co/json/', { cache: 'no-store' });
    if (!res.ok) throw new Error('geo fetch failed');
    const data = await res.json();
    const loc = { country: data.country_name || null, city: data.city || null };
    sessionStorage.setItem('cc_location', JSON.stringify(loc));
    return loc;
  } catch (e) {
    console.warn('[calc-tracker] Geolocation unavailable:', e.message);
    return { country: null, city: null };
  }
}

// ── Shared unit vocabulary ───────────────────────────────────
// Constants for the unit strings stored in the analytics data.
window.CC_UNITS = Object.freeze({
  ML:'ml', L:'l', FLOZ:'floz', QT:'qt', GAL:'gal', CCS:'ccs',
  G:'g', KG:'kg', OZ:'oz', LB:'lb',
  MM:'mm', CM:'cm', M:'m', IN:'in', FT:'ft',
  M2:'m2', FT2:'ft2', CM2:'cm2', IN2:'in2',
  C:'c', F:'f',
  PCT:'pct', DROPS:'drops', MIN:'min', USD:'usd', RATIO:'ratio', COUNT:'count'
});

// ── Debounce timer ──────────────────────────────────────────
// Logs only after the inputs have been unchanged for 13 seconds.
let _logTimer = null;

// Content signature of the last row this page inserted; a row with the
// same content is not inserted again. Resets on page navigation.
let _lastLoggedSignature = null;

// ── Main log function ────────────────────────────────────────
// Called by each calculator script after every calculation.
// DEBOUNCED by default: waits 13 seconds of inactivity before actually
// inserting. Pass immediate=true (Print/Email Me call sites) to skip the
// wait and log the current state right away.
//
// @param {string} calculator   - Identifier: 'awlgrip' | 'alexseal' | 'mekp' | 'clothcalc' | 'epifanes'
// @param {object} inputs       - Plain object of all input values at time of calculation
// @param {object} results      - Plain object of all output values shown to the user
// @param {boolean} [immediate] - Skip the debounce and insert right away (default false)
//
// Fire-and-forget: errors are caught and logged to the console.
function logCalculation(calculator, inputs, results, immediate = false) {
  // Cancels any pending queued log.
  if (_logTimer) clearTimeout(_logTimer);

  // Inserts the row; used by both the debounced and immediate paths.
  async function doInsert() {
    try {
      if (typeof _sb === 'undefined' || !_sb) {
        console.warn('[calc-tracker] Supabase client (_sb) not available. Skipping log.');
        return;
      }

      const sessionId = getSessionId();
      const location  = await getLocation();

      // Get logged-in user ID if available (null for anonymous)
      let userId = null;
      try {
        const { data: { user } } = await _sb.auth.getUser();
        userId = user ? user.id : null;
      } catch (e) { /* anonymous */ }

      const signature = calculator + '|' + JSON.stringify(inputs) + '|' + JSON.stringify(results);
      if (signature === _lastLoggedSignature) {
        return;
      }

      const { error } = await _sb
        .from('calculator_events')
        .insert({
          calculator:     calculator,
          inputs:         inputs,
          results:        results,
          user_id:        userId,
          session_id:     sessionId,
          country:        location.country,
          city:           location.city,
          email_captured: false
        });

      if (error) {
        console.warn('[calc-tracker] Insert failed:', error.message);
      } else {
        _lastLoggedSignature = signature;
      }

    } catch (err) {
      // Tracking errors are logged to the console only
      console.warn('[calc-tracker] Unexpected error:', err.message);
    }
  }

  if (immediate) {
    _logTimer = null;
    return doInsert();
  }

  _logTimer = setTimeout(doInsert, 13000); // 13-second debounce
}

// ── Cancel a queued log ──────────────────────────────────────
// Drops the row still waiting out its 13 seconds, for a page that has stopped showing that answer.
function cancelCalculation() {
  if (_logTimer) clearTimeout(_logTimer);
  _logTimer = null;
}

// ── Mark email captured ──────────────────────────────────────
// Updates the most recent event row for this session to flip email_captured = true.
async function markEmailCaptured() {
  try {
    if (typeof _sb === 'undefined' || !_sb) return;

    const sessionId = getSessionId();

    // Calls the mark_email_captured() RPC to update the session's event row.
    const { data, error } = await _sb.rpc('mark_email_captured', { p_session_id: sessionId });

    if (error) {
      console.warn('[calc-tracker] markEmailCaptured failed:', error.message);
    } else if (data === 0) {
      console.warn('[calc-tracker] markEmailCaptured: no matching row found for session', sessionId);
    }
  } catch (err) {
    console.warn('[calc-tracker] markEmailCaptured unexpected error:', err.message);
  }
}

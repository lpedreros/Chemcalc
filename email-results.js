// email-results.js
// Handles the "Email me these results" functionality across all calculators.
//
// The send-results function emails the SIGNED-IN visitor's own confirmed address only, and the box has no address field.
// Signed out, the box offers a Log In / Sign Up button; signed in, it shows the account address and the Email Me button.
// The request carries no address; supabase-js sends the visitor's access token with it.

async function sendResultsEmail(calculatorName, resultElementIds, recapBuilderName) {
    const btn = document.getElementById('btnEmailResults');
    const msg = document.getElementById('emailResultsMsg');

    if (!btn || !msg) return;

    // Not signed in: ask the visitor to log in.
    const auth = (typeof window.getAuthState === 'function') ? window.getAuthState() : null;
    if (!auth || !auth.user) {
        if (typeof window.openModal === 'function') window.openModal('loginModal');
        return;
    }

    // Optional recap of the inputs, prepended ahead of the computed results.
    // recapBuilderName is the name of a global function that the calling page
    // supplies. It is looked up and called here, at send time, and reads the
    // inputs as they are at that moment. Without it there is no recap.
    let recapHtml = '';
    if (recapBuilderName && typeof window[recapBuilderName] === 'function') {
        try {
            const recapPairs = window[recapBuilderName]() || [];
            recapPairs.forEach(pair => {
                if (pair && pair.label && pair.value) {
                    recapHtml += `<p style="margin-bottom: 6px; font-size: 14px; color: #555555;"><strong>${pair.label}:</strong> ${pair.value}</p>`;
                }
            });
        } catch (err) {
            console.error('Recap builder (' + recapBuilderName + ') failed:', err);
        }
    }

    // Gather results HTML
    let resultsHtml = '';
    resultElementIds.forEach(id => {
        const el = document.getElementById(id);
        if (el && el.style.display !== 'none') {
            resultsHtml += `<p style="margin-bottom: 10px; font-size: 16px;">${el.innerHTML}</p>`;
        }
    });

    if (!resultsHtml) {
        msg.textContent = "No results to send yet. Please calculate first.";
        msg.style.color = "#e74c3c";
        msg.style.display = "block";
        return;
    }

    // UI Loading state
    const originalBtnText = btn.innerHTML;
    btn.innerHTML = "Sending...";
    btn.disabled = true;
    msg.style.display = "none";

    try {
        if (typeof _sb === 'undefined' || !_sb) {
            throw new Error("Supabase client not loaded.");
        }

        const optInEl = document.getElementById('marketingOptIn');
        const marketingOptIn = optInEl ? optInEl.checked : false;

        const { data, error } = await _sb.functions.invoke('send-results', {
            body: {
                calculatorName: calculatorName,
                resultsHtml: recapHtml + resultsHtml,
                sourceUrl: window.location.href,
                // The tracker's identifier ("awlgrip"/"alexseal"/"clothcalc"/
                // "epifanes"/"mekp", the first argument of logCalculation() in
                // calc-tracker.js). calculatorName above is the display name.
                // null when window._ccLastCalc is missing.
                calculatorId: window._ccLastCalc && window._ccLastCalc.calculator ? window._ccLastCalc.calculator : null,
                marketingOptIn: marketingOptIn
            }
        });

        if (error) throw error;

        msg.textContent = "Results sent! Check your inbox.";
        msg.style.color = "#2ecc71";
        msg.style.display = "block";

        // Logs this settled answer at once (skipping the debounce) and waits
        // for it: mark_email_captured() flips the most recent row for this
        // session, and that is then the row of this send.
        //
        // The tracker's identifier is in window._ccLastCalc.calculator (e.g.
        // 'mekp'), set by the calculator script beside its logCalculation()
        // call. calculatorName is the display name (e.g. "MEKP Catalyst").
        if (window._ccLastCalc && typeof logCalculation === 'function') {
          await logCalculation(window._ccLastCalc.calculator, window._ccLastCalc.inputs, window._ccLastCalc.results, true);

          // Marks only after that row is written. Without _ccLastCalc there is
          // no row for this send, and nothing is marked.
          if (typeof markEmailCaptured === 'function') {
            await markEmailCaptured();
          }
        }

    } catch (err) {
        console.error("Error sending email:", err);
        if (err && err.context && err.context.status === 401) {
            // No valid session: the function only emails a signed-in visitor.
            msg.textContent = "Please log in to email your results.";
            if (typeof window.openModal === 'function') window.openModal('loginModal');
        } else {
            msg.textContent = "Failed to send. Please try again.";
        }
        msg.style.color = "#e74c3c";
        msg.style.display = "block";
    } finally {
        btn.innerHTML = originalBtnText;
        btn.disabled = false;
    }
}

// Helper to inject the UI into a container. recapBuilderName is optional:
// the name of a global function (defined on the calling page) that
// returns an array of {label, value} pairs assembled from that page's
// own inputs -- see sendResultsEmail() above for how and when it is
// called.
//
// The box is drawn from the visitor's sign-in state (window.getAuthState()) and drawn again on every 'chemcalc:authchange';
// logging in or out on the page switches it without a reload.
function escapeEmailBoxHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function injectEmailCaptureUI(containerId, calculatorName, resultElementIdsArray, recapBuilderName) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const recapArg = recapBuilderName ? `, '${recapBuilderName}'` : '';
    const boxStyle = 'background-color: #f8f9fa; border-radius: 5px; border: 1px solid #e9ecef;';

    function signedInUser() {
        const st = (typeof window.getAuthState === 'function') ? window.getAuthState() : null;
        return st && st.user && st.user.email ? st.user : null;
    }

    function boxHtml() {
        const user = signedInUser();
        if (!user) {
            return `
        <div class="email-capture-box mt-4 p-3" style="${boxStyle}">
            <h3 style="margin-bottom: 10px; color: #2c3e50;">Save Your Results</h3>
            <p style="font-size: 0.85rem; color: #5f6b6c; margin-bottom: 10px;">Log in or sign up (it's free) to email these results to yourself.</p>
            <button type="button" class="btn btn-primary" id="btnEmailLogin" onclick="openModal('loginModal')">Log In / Sign Up</button>
        </div>
    `;
        }
        return `
        <div class="email-capture-box mt-4 p-3" style="${boxStyle}">
            <h3 style="margin-bottom: 10px; color: #2c3e50;">Save Your Results</h3>
            <p style="font-size: 0.85rem; color: #5f6b6c; margin-bottom: 10px;">We'll email these results to ${escapeEmailBoxHtml(user.email)}.</p>
            <div class="mb-2">
                <button class="btn btn-primary" id="btnEmailResults" onclick="sendResultsEmail('${calculatorName}', ${JSON.stringify(resultElementIdsArray).replace(/"/g, "'")}${recapArg})">Email Me</button>
            </div>
            <div class="form-check mb-2">
                <input type="checkbox" class="form-check-input" id="marketingOptIn">
                <label class="form-check-label" for="marketingOptIn" style="font-size: 0.8rem; color:#5f6b6c;">Also send me occasional marine repair tips (unsubscribe anytime)</label>
            </div>
            <div id="emailResultsMsg" style="display:none; font-size: 0.85rem; margin-top: 5px;"></div>
        </div>
    `;
    }

    function render() {
        const existing = container.querySelector(':scope > .email-capture-box');
        if (existing) existing.outerHTML = boxHtml();
        else container.insertAdjacentHTML('beforeend', boxHtml());
    }

    render();
    if (!container.dataset.emailCaptureBound) {
        container.dataset.emailCaptureBound = '1';
        window.addEventListener('chemcalc:authchange', render);
    }
}

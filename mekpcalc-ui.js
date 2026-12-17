// mekpcalc-ui.js
//
// MEKP Calculator page-scoped presentation logic plus two small compatibility shims (the
// temperature-unit and measurement-system toggles), all built on top of calculateMEKP()'s
// output. Nothing here performs MEKP math.
//
//   1. Temperature-unit toggle shim — a two-button toggle drives a hidden <input id="tempUnit">
//      whose value is "fahrenheit" or "celsius".
//   1b. Measurement-system toggle shim — same pattern, for the hidden unitSystem select
//      ("imperial" | "metric").
//   2. Ambient-temperature advisory — reads the temp field + unit,
//      renders one of six fixed messages. Presentation only.
//   3. Results panel — hero cc value, drops sub-line, comparison grid,
//      status pill, and on/off-recommendation color coding on the
//      catalyst numbers themselves — all parsed from the
//      #mekpRecommended / #mekpPercentage / #mekpCcs / #mekpDrops
//      strings calculateMEKP() writes.
//   4. Slider fill gradient — a CSS custom property set from the
//      slider's own value/min/max.
//   5. Duratec-locked message — shown only while the checkbox is
//      checked.
//   6. Slider auto-sync — snaps #customPercentage to the recommended %
//      whenever ambientTemp/tempUnit changes (skipped while Duratec is
//      checked), overriding any value the user had set manually.
//   7. Default pre-fill — 32oz / 72°F on load, fed through the same
//      input/change events a real user typing would fire.
//
// Loads after mekscript.js; every read below happens after calculateMEKP() has run for that event.
(function () {
  'use strict';

  function textOf(id) {
    var el = document.getElementById(id);
    return el ? el.textContent.trim() : '';
  }
  function setText(id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = value;
  }
  function afterLastColon(str, fallback) {
    if (!str) return fallback;
    var idx = str.lastIndexOf(':');
    if (idx === -1) return fallback;
    var tail = str.slice(idx + 1).trim();
    return tail || fallback;
  }
  function extract(str, pattern, fallback) {
    var m = str && str.match(pattern);
    return m ? m[1] : fallback;
  }

  // Temperature conversions (.toFixed(1) rounding), used to convert #ambientTemp's number whenever either toggle changes the unit it is read in.
  function celsiusToFahrenheit(celsius) {
    return window.CC_CONVERT.cToF(celsius);
  }
  function fahrenheitToCelsius(fahrenheit) {
    return window.CC_CONVERT.fToC(fahrenheit);
  }

  // ---------- 1. Temperature-unit toggle ----------
  function initTempUnitToggle() {
    var hidden = document.getElementById('tempUnit');
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll('.mp-unit-btn[data-unit]')
    );
    if (!hidden || !buttons.length) return;

    function setUnit(unit) {
      // Converts the number in #ambientTemp to the new unit before the hidden value and change event fire.
      if (unit !== hidden.value) {
        var tempInput = document.getElementById('ambientTemp');
        var currentTempValue = tempInput ? parseFloat(tempInput.value) : NaN;
        if (tempInput && !isNaN(currentTempValue)) {
          tempInput.value = (unit === 'fahrenheit')
            ? celsiusToFahrenheit(currentTempValue).toFixed(1)
            : fahrenheitToCelsius(currentTempValue).toFixed(1);
        }
      }

      hidden.value = unit;
      buttons.forEach(function (btn) {
        var active = btn.getAttribute('data-unit') === unit;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      // The change event re-runs calculateMEKP() via mekscript.js's listener on this element.
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        setUnit(btn.getAttribute('data-unit'));
      });
    });
  }

  // ---------- 1b. Measurement-system toggle ----------
  // A two-button toggle drives the hidden <select id="unitSystem"> ("imperial" | "metric"), which updateVolumeUnits()/calculateMEKP() read.
  function initUnitSystemToggle() {
    var hidden = document.getElementById('unitSystem');
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll('.mp-unit-btn[data-system]')
    );
    if (!hidden || !buttons.length) return;

    function setSystem(system) {
      // Also sets the temperature-unit toggle to match the measurement system (imperial<->fahrenheit, metric<->celsius):
      // its hidden value and button states are updated directly, without dispatching its own "change" event.
      var pairedUnit = (system === 'metric') ? 'celsius' : 'fahrenheit';
      var tempUnitHidden = document.getElementById('tempUnit');
      if (tempUnitHidden && tempUnitHidden.value !== pairedUnit) {
        var tempInput = document.getElementById('ambientTemp');
        var currentTempValue = tempInput ? parseFloat(tempInput.value) : NaN;
        if (tempInput && !isNaN(currentTempValue)) {
          tempInput.value = (pairedUnit === 'fahrenheit')
            ? celsiusToFahrenheit(currentTempValue).toFixed(1)
            : fahrenheitToCelsius(currentTempValue).toFixed(1);
        }
        tempUnitHidden.value = pairedUnit;
        var tempButtons = document.querySelectorAll('.mp-unit-btn[data-unit]');
        tempButtons.forEach(function (btn) {
          var active = btn.getAttribute('data-unit') === pairedUnit;
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      }

      hidden.value = system;
      buttons.forEach(function (btn) {
        var active = btn.getAttribute('data-system') === system;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      // The change event re-runs updateVolumeUnits() (which itself calls calculateMEKP()).
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        setSystem(btn.getAttribute('data-system'));
      });
    });
  }

  // ---------- 2. Ambient-temperature advisory ----------
  // Breakpoints are 60 / 65 / 75 / 85 / 95°F. Input is converted to °F first when the toggle is set to Celsius.
  function computeAdvisory(rawTemp, unit) {
    if (rawTemp === '' || rawTemp === null || isNaN(rawTemp)) return null;
    var f = unit === 'celsius' ? (rawTemp * 9) / 5 + 32 : rawTemp;
    // The range leads with the unit the user picked: Celsius first with Fahrenheit in brackets, Fahrenheit unchanged.
    var range = function (fahrenheitText, celsiusText) { return unit === 'celsius' ? celsiusText : fahrenheitText; };
    if (f < 60) return { band: 'extreme-cold', text: range('Below 60°F', 'Below 15.6°C (60°F)') + " — the cure doesn't slow, it stops; warm the shop or walk away." };
    if (f < 65) return { band: 'cool', text: range('60–65°F', '15.6–18.3°C (60–65°F)') + " — the resin's in no rush, and it shows; expect a longer, unhurried cure." };
    if (f < 75) return { band: 'ideal', text: range('65–75°F', '18.3–23.9°C (65–75°F)') + " — the resin behaves exactly as promised, which is rarer than you'd think." };
    if (f < 85) return { band: 'warm', text: range('75–85°F', '23.9–29.4°C (75–85°F)') + " — the clock speeds up here; mix only what you can use before it notices." };
    if (f < 95) return { band: 'hot', text: range('85–95°F', '29.4–35°C (85–95°F)') + " — this resin is already halfway to setting before you've finished stirring; mix small, move fast." };
    return { band: 'extreme-hot', text: range('95°F and above', '35°C (95°F) and above') + " — the catalyzed resin can kick in the can before you've used a drop; don't mix here." };
  }

  function updateTempAdvisory() {
    var tempInput = document.getElementById('ambientTemp');
    var tempUnitEl = document.getElementById('tempUnit');
    var adviceEl = document.getElementById('tempAdvice');
    if (!tempInput || !tempUnitEl || !adviceEl) return;

    var raw = tempInput.value === '' ? NaN : parseFloat(tempInput.value);
    var advisory = computeAdvisory(raw, tempUnitEl.value);

    if (advisory) {
      adviceEl.textContent = advisory.text;
      adviceEl.setAttribute('data-band', advisory.band);
      adviceEl.style.display = 'block';
    } else {
      adviceEl.textContent = '';
      adviceEl.removeAttribute('data-band');
      adviceEl.style.display = 'none';
    }
  }

  // ---------- 3. Results panel ----------
  // On/off-recommendation coloring targets: the status pill (text + class) plus the numeric values themselves (class only),
  // both read off one comparison below.
  var COLOR_CODED_IDS = ['mekpHeroValue', 'mekpHeroDrops', 'mekpCompareUsed'];

  function updateResultsPanel() {
    var ccsText = textOf('mekpCcs');
    var dropsText = textOf('mekpDrops');
    var recommendedText = textOf('mekpRecommended');
    var usedText = textOf('mekpPercentage');

    var ccValue = extract(ccsText, /:\s*([\d.]+)\s*cc/i, null);
    var dropsValue = extract(dropsText, /:\s*([\d.]+)\s*drops/i, null);
    var recommendedTail = afterLastColon(recommendedText, '—');
    var usedMatch = usedText.match(/Using\s+([\d.]+)%/i);
    var usedPct = usedMatch ? parseFloat(usedMatch[1]) : null;

    setText('mekpHeroValue', ccValue !== null ? ccValue : '—');
    setText('mekpHeroDrops', dropsValue !== null ? dropsValue : '—');
    setText('mekpCompareRecommended', recommendedTail || '—');
    setText('mekpCompareUsed', usedPct !== null ? usedPct.toFixed(2) + '%' : '—');

    var pill = document.getElementById('mekpStatusPill');
    var duratecChk = document.getElementById('usingDuratec');

    var recommendedNum = parseFloat(recommendedTail);
    var isDuratec = !!(duratecChk && duratecChk.checked);
    var isOn = !isDuratec && !isNaN(recommendedNum) && usedPct !== null && Math.abs(recommendedNum - usedPct) < 0.05;
    var isOff = !isDuratec && !isOn;

    // Duratec-locked keeps its own neutral/locked treatment on these values; neither class is added in that state.
    COLOR_CODED_IDS.forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.classList.remove('is-on', 'is-off');
      if (isOn) el.classList.add('is-on');
      else if (isOff) el.classList.add('is-off');
    });

    if (!pill) return;
    pill.classList.remove('is-on', 'is-off', 'is-locked');

    if (isDuratec) {
      pill.textContent = 'Duratec locked';
      pill.classList.add('is-locked');
    } else if (isOn) {
      pill.textContent = 'On recommendation';
      pill.classList.add('is-on');
    } else {
      pill.textContent = 'Off recommendation';
      pill.classList.add('is-off');
    }
  }

  // ---------- 4. Slider fill gradient ----------
  function updateSliderGradient() {
    var slider = document.getElementById('customPercentage');
    if (!slider) return;
    var min = parseFloat(slider.min) || 0;
    var max = parseFloat(slider.max) || 100;
    var val = parseFloat(slider.value);
    if (isNaN(val)) val = min;
    var pct = ((val - min) / (max - min)) * 100;
    slider.style.setProperty('--slider-fill', pct + '%');
  }

  // ---------- 5. Duratec-locked message ----------
  function updateDuratecLockedMessage() {
    var chk = document.getElementById('usingDuratec');
    var msg = document.getElementById('duratecHelp');
    if (!chk || !msg) return;
    msg.style.display = chk.checked ? 'flex' : 'none';
  }

  // ---------- 5b. Screen-reader announcement of the amount ----------
  // #mekpAnnounce is a visually
  // hidden polite live region: once inputs have settled (600 ms), it is given "Add <cc> cc of MEKP
  // catalyst, about <drops> drops." read from the rendered hero values, and only when that text changed.
  // The text at page load is the baseline, so nothing is announced on load.
  var announceTimer = null;
  var lastAnnounced = null;

  function announcementText() {
    var cc = textOf('mekpHeroValue');
    var drops = textOf('mekpHeroDrops');
    if (!/^[\d.]+$/.test(cc) || !/^[\d.]+$/.test(drops)) return null;
    return 'Add ' + cc + ' cc of MEKP catalyst, about ' + drops + ' drops.';
  }

  function scheduleAnnouncement() {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(function () {
      var region = document.getElementById('mekpAnnounce');
      var text = announcementText();
      if (!region || text === null || text === lastAnnounced) return;
      lastAnnounced = text;
      region.textContent = text;
    }, 600);
  }

  function renderAll() {
    updateTempAdvisory();
    updateResultsPanel();
    updateSliderGradient();
    updateDuratecLockedMessage();
    scheduleAnnouncement();
  }

  // ---------- 6. Slider auto-sync to recommended % ----------
  // On every ambientTemp/tempUnit change, snap the custom-percentage slider to the freshly computed recommended value,
  // parsed from #mekpRecommended the same way updateResultsPanel() parses it for the status pill.
  // Skipped while Duratec is checked. Always overrides a value the user set manually on the slider.
  function syncSliderToRecommended() {
    var duratecChk = document.getElementById('usingDuratec');
    if (duratecChk && duratecChk.checked) return;

    var slider = document.getElementById('customPercentage');
    if (!slider) return;

    var recommendedTail = afterLastColon(textOf('mekpRecommended'), null);
    var recommendedNum = recommendedTail ? parseFloat(recommendedTail) : NaN;
    if (isNaN(recommendedNum)) return;

    // Skip the no-op case: only move the slider and fire its events when the value differs from the recommended one.
    if (Math.abs(parseFloat(slider.value) - recommendedNum) < 0.01) return;

    slider.value = recommendedNum;
    // Dispatches the same events applyDefaults() uses; they run calculateMEKP() via mekscript.js's listener on this element.
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ---------- 7. Default pre-fill on load ----------
  function applyDefaults() {
    var resinVolumeInput = document.getElementById('resinVolume');
    var ambientTempInput = document.getElementById('ambientTemp');

    var changed = false;
    if (resinVolumeInput && resinVolumeInput.value === '') {
      resinVolumeInput.value = '32';
      changed = true;
    }
    if (ambientTempInput && ambientTempInput.value === '') {
      ambientTempInput.value = '72';
      changed = true;
    }
    if (!changed) return;

    // Dispatches the same events a real user typing and tabbing away would fire; they run calculateMEKP().
    [resinVolumeInput, ambientTempInput].forEach(function (el) {
      if (!el) return;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initTempUnitToggle();
    initUnitSystemToggle();

    // Re-renders after every input that calculateMEKP() listens on.
    [
      'unitSystem',
      'resinVolume',
      'volumeUnit',
      'ambientTemp',
      'tempUnit',
      'usingDuratec',
      'customPercentage'
    ].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', renderAll);
      el.addEventListener('change', renderAll);
    });

    // Slider auto-sync: only on temperature-driving inputs.
    ['ambientTemp', 'tempUnit'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', syncSliderToRecommended);
      el.addEventListener('change', syncSliderToRecommended);
    });

    applyDefaults();
    renderAll();
    clearTimeout(announceTimer);          // the load-time render is the baseline, not an announcement
    lastAnnounced = announcementText();
  });
})();

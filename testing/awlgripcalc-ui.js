// awlgripcalc-ui.js
//
// Awlgrip Coatings Calculator page presentation logic. No Awlgrip math is done here.
//
//   1. Measurement System toggle -- two buttons set the hidden unitSystem
//      select ("imperial" | "metric").
//   2. Coating Amount (input method) toggle -- two buttons check one of the
//      inputMethod radios ("areaVolume" | "lengthWidth").
//   3. Application Method toggle -- two buttons set the hidden methodType
//      select ("spray" | "roll"); the Roll button is disabled while the roll
//      option is disabled.
//   4. Reducer-percentage slider fill gradient -- a CSS custom property set
//      from the slider's value, min and max.
//   5. Accelerator type toggle -- two buttons set the hidden acceleratorType
//      select ("x98" | "x138"); the X-98 button is disabled for Awlgrip
//      Topcoat roll/brush.
(function () {
  'use strict';

  // ---------- 1. Measurement System toggle ----------
  function initUnitSystemToggle() {
    var hidden = document.getElementById('unitSystem');
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll('.mp-unit-btn[data-system]')
    );
    if (!hidden || !buttons.length) return;

    function setSystem(system) {
      hidden.value = system;
      buttons.forEach(function (btn) {
        var active = btn.getAttribute('data-system') === system;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        setSystem(btn.getAttribute('data-system'));
      });
    });
  }

  // ---------- 2. Coating Amount (input method) toggle ----------
  function initInputMethodToggle() {
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll('.mp-unit-btn[data-input]')
    );
    if (!buttons.length) return;

    function setMethod(methodValue) {
      var radio = document.querySelector(
        'input[name="inputMethod"][value="' + methodValue + '"]'
      );
      if (!radio) return;
      radio.checked = true;
      buttons.forEach(function (btn) {
        var active = btn.getAttribute('data-input') === methodValue;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        setMethod(btn.getAttribute('data-input'));
      });
    });
  }

  // ---------- 3. Application Method toggle ----------
  // syncAppMethodButtons() sets each button's pressed state from the hidden select
  // and disables Roll while the roll option is disabled.
  function syncAppMethodButtons() {
    var hidden = document.getElementById('methodType');
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll('.mp-unit-btn[data-appmethod]')
    );
    if (!hidden || !buttons.length) return;

    var rollOption = hidden.querySelector('option[value="roll"]');
    var rollDisabled = !!(rollOption && rollOption.disabled);

    buttons.forEach(function (btn) {
      var value = btn.getAttribute('data-appmethod');
      btn.setAttribute('aria-pressed', value === hidden.value ? 'true' : 'false');
      if (value === 'roll') btn.disabled = rollDisabled;
    });
  }

  function initAppMethodToggle() {
    var hidden = document.getElementById('methodType');
    var paintSelect = document.getElementById('paintType');
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll('.mp-unit-btn[data-appmethod]')
    );
    if (!hidden || !buttons.length) return;

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var value = btn.getAttribute('data-appmethod');
        if (btn.disabled || hidden.value === value) return;
        hidden.value = value;
        syncAppMethodButtons();
        hidden.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });

    // Re-syncs the buttons after a change to the method or product line select.
    hidden.addEventListener('change', syncAppMethodButtons);
    if (paintSelect) paintSelect.addEventListener('change', syncAppMethodButtons);
  }

  // ---------- 4b. Accelerator type toggle ----------
  // Sets the hidden acceleratorType select ("x98" | "x138").
  // syncAcceleratorButtons() sets the pressed states and disables the X-98 button
  // for Awlgrip Topcoat with roll.
  function initAcceleratorTypeToggle() {
    var hidden = document.getElementById('acceleratorType');
    var buttons = Array.prototype.slice.call(
      document.querySelectorAll('.mp-unit-btn[data-accelerator]')
    );
    if (!hidden || !buttons.length) return;
    var paintSelect = document.getElementById('paintType');
    var methodSelect = document.getElementById('methodType');

    function syncAcceleratorButtons() {
      var x98Blocked = !!(paintSelect && methodSelect && paintSelect.value === 'awlgrip' && methodSelect.value === 'roll');
      buttons.forEach(function (btn) {
        var type = btn.getAttribute('data-accelerator');
        btn.setAttribute('aria-pressed', type === hidden.value ? 'true' : 'false');
        if (type === 'x98') btn.disabled = x98Blocked;
      });
    }

    function setAcceleratorType(type) {
      hidden.value = type;
      syncAcceleratorButtons();
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.disabled || btn.getAttribute('aria-pressed') === 'true') return;
        setAcceleratorType(btn.getAttribute('data-accelerator'));
      });
    });

    // Re-syncs the buttons after a change to the method or product line select.
    if (methodSelect) methodSelect.addEventListener('change', syncAcceleratorButtons);
    if (paintSelect) paintSelect.addEventListener('change', syncAcceleratorButtons);
    syncAcceleratorButtons();
  }

  // ---------- 4. Reducer-percentage slider fill gradient ----------
  function updateReducerSliderGradient() {
    var slider = document.getElementById('reducerPercent');
    if (!slider) return;
    var min = parseFloat(slider.min) || 0;
    var max = parseFloat(slider.max) || 100;
    var val = parseFloat(slider.value);
    if (isNaN(val)) val = min;
    var pct = ((val - min) / (max - min)) * 100;
    slider.style.setProperty('--slider-fill', pct + '%');
  }

  document.addEventListener('DOMContentLoaded', function () {
    initUnitSystemToggle();
    initInputMethodToggle();
    initAppMethodToggle();
    syncAppMethodButtons();
    initAcceleratorTypeToggle();

    var reducerSlider = document.getElementById('reducerPercent');
    if (reducerSlider) {
      reducerSlider.addEventListener('input', updateReducerSliderGradient);
      updateReducerSliderGradient();
    }
  });
})();

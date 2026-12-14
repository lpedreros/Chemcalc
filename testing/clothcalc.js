// clothcalc.js - v12.7.8 (Fixes small value display: avoids zeros, adds dual imperial/metric display for tiny amounts)

document.addEventListener("DOMContentLoaded", () => {

  const form = document.getElementById("resin-calculator-form");
  const layersContainer = document.getElementById("layers-container");
  const addLayerBtn = document.getElementById("add-layer-btn");
  const resultsSection = document.getElementById("results");
  const resultsContent = document.getElementById("results-content");
  const affiliateLinksList = document.getElementById("affiliateLinksList");
  const affiliateLinksContainer = document.getElementById("affiliateLinksContainer");

  // Input Elements
  const lengthInput = document.getElementById("length");
  const widthInput = document.getElementById("width");
  const unitsSelect = document.getElementById("units");
  const resinTypeSelect = document.getElementById("resin-type");

  // affiliate_links.js's Supabase fetch is async and can resolve after this
  // page's own init has already called displayAffiliateLinks() against a
  // still-empty affiliateLinksData -- re-render once the fetch actually
  // completes. Call displayAffiliateLinks(resinType) directly (not the
  // full calculateResin()) -- calculateResin() also fires a
  // logCalculation() analytics call, which must not run a second time as
  // a side effect of this listener. Derive resinType the same way
  // calculateResin() does (resinTypeSelect.value).
  window.addEventListener('affiliateLinksReady', () => {
    displayAffiliateLinks(resinTypeSelect.value);
  }, { once: true });
  const epoxyRatioContainer = document.getElementById("epoxy-ratio-container");
  const epoxyMixRatioSelect = document.getElementById("epoxy-mix-ratio");
  const temperatureInput = document.getElementById("temperature");
  const tempUnitToggle = document.getElementById("temp-unit-toggle");
  const tempUnitLabel = document.getElementById("temp-unit-label");
  const resinCostInput = document.getElementById("resin-cost");
  const resinCostUnitSelect = document.getElementById("resin-cost-unit");
  const resultSystemSelect = document.getElementById("result-system");
  const resultVolumeUnitSelect = document.getElementById("result-volume-unit");

  // Result Elements
  const totalAreaEl = document.getElementById("total-area");
  const resinVolumeEl = document.getElementById("resin-volume");
  const resinWeightEl = document.getElementById("resin-weight");
  const resinWeightLabelEl = document.getElementById("resin-weight-label");
  const hardenerAmountEl = document.getElementById("hardener-amount");
  const hardenerLabelEl = document.getElementById("hardener-label");
  const workingTimeEl = document.getElementById("working-time");
  const estimatedCostEl = document.getElementById("estimated-cost");
  const costHintEl = document.getElementById("cost-hint");
  const mekpResultsContainer = document.getElementById("mekp-results-container");
  const mekpPercentageEl = document.getElementById("mekp-percentage");
  const mekpCcsEl = document.getElementById("mekp-ccs");
  const mekpDropsEl = document.getElementById("mekp-drops");
  const clothResinRatioEl = document.getElementById("cloth-resin-ratio");

  // sr-only, full-labeled-sentence mirrors for email-results.js's
  // injectEmailCaptureUI (see clothcalc.html) -- the visible spans above
  // hold bare values next to a separate .mp-compare-label element,
  // which injectEmailCaptureUI can't see.
  const clothEmailVolumeEl = document.getElementById("clothEmailVolume");
  const clothEmailWeightEl = document.getElementById("clothEmailWeight");
  const clothEmailHardenerEl = document.getElementById("clothEmailHardener");
  const clothEmailCostEl = document.getElementById("clothEmailCost");
  const clothEmailRatioEl = document.getElementById("clothEmailRatio");
  const clothEmailWorkingTimeEl = document.getElementById("clothEmailWorkingTime");
  const clothEmailMekpEl = document.getElementById("clothEmailMekp");

  // Print Summary Elements
  const printTimestampEl = document.getElementById("print-timestamp");
  const printSystemEl = document.getElementById("print-system");
  const printDimensionsEl = document.getElementById("print-dimensions");
  const printResinEl = document.getElementById("print-resin");
  const printTempEl = document.getElementById("print-temp");
  const printLayersEl = document.getElementById("print-layers");

  let layerCount = 1;
  // The page decides the starting units. They are read from its own pressed buttons (or the selected option), never
  // assumed here, so this script and the HTML cannot disagree -- for example while one is uploaded and the other is not.
  const pressedUnit = (attr) => {
    const btn = document.querySelector(`.mp-unit-btn[${attr}][aria-pressed="true"]`);
    return btn ? btn.getAttribute(attr) : null;
  };
  const startTempUnit = pressedUnit("data-tempunit");
  let isFahrenheit = startTempUnit ? startTempUnit === "fahrenheit" : !!(tempUnitToggle && tempUnitToggle.checked);
  let currentResultUnitSystem = pressedUnit("data-system") || (resultSystemSelect ? resultSystemSelect.value : "imperial");
  let lastCalculatedResults = null;

  const materialData = {
    "csm_0.75": { ratio: 3.0, density: 1.5, system: 'imperial', name: 'CSM (0.75 oz/sq ft)', weight: 0.75, unit: 'oz/sq ft', type: 'fiberglass' },
    "csm_1.5": { ratio: 3.0, density: 1.5, system: 'imperial', name: 'CSM (1.5 oz/sq ft)', weight: 1.5, unit: 'oz/sq ft', type: 'fiberglass' },
    "csm_2.0": { ratio: 3.0, density: 1.5, system: 'imperial', name: 'CSM (2.0 oz/sq ft)', weight: 2.0, unit: 'oz/sq ft', type: 'fiberglass' },
    wr_18: { ratio: 2.5, density: 1.8, system: 'imperial', name: 'Woven Roving (18 oz/sq yd)', weight: 18, unit: 'oz/sq yd', type: 'fiberglass' },
    wr_24: { ratio: 2.5, density: 1.8, system: 'imperial', name: 'Woven Roving (24 oz/sq yd)', weight: 24, unit: 'oz/sq yd', type: 'fiberglass' },
    combo_1708: { ratio: 1.8, density: 1.6, system: 'imperial', name: 'Combination Mat (1708)', weight: 24, unit: 'oz/sq yd', type: 'fiberglass' },
    combo_1808: { ratio: 1.8, density: 1.6, system: 'imperial', name: 'Combination Mat (1808)', weight: 25, unit: 'oz/sq yd', type: 'fiberglass' },
    cloth_4: { ratio: 1.4, density: 1.9, system: 'imperial', name: 'Cloth (4 oz/sq yd)', weight: 4, unit: 'oz/sq yd', type: 'fiberglass' },
    cloth_6: { ratio: 1.4, density: 1.9, system: 'imperial', name: 'Cloth (6 oz/sq yd)', weight: 6, unit: 'oz/sq yd', type: 'fiberglass' },
    cloth_10: { ratio: 1.4, density: 1.9, system: 'imperial', name: 'Cloth (10 oz/sq yd)', weight: 10, unit: 'oz/sq yd', type: 'fiberglass' },
    "carbon_5.7": { ratio: 1.5, density: 1.7, system: 'imperial', name: 'Carbon Fiber (5.7 oz)', weight: 5.7, unit: 'oz/sq yd', type: 'carbon' },
    "carbon_11": { ratio: 1.5, density: 1.7, system: 'imperial', name: 'Carbon Fiber (11 oz)', weight: 11, unit: 'oz/sq yd', type: 'carbon' },
    "kevlar_5": { ratio: 1.5, density: 1.44, system: 'imperial', name: 'Kevlar (5 oz)', weight: 5, unit: 'oz/sq yd', type: 'kevlar' },
    "csm_225gsm": { ratio: 3.0, density: 1.5, system: 'metric', name: 'CSM (225 gsm)', weight: 225, unit: 'gsm', type: 'fiberglass' },
    "csm_450gsm": { ratio: 3.0, density: 1.5, system: 'metric', name: 'CSM (450 gsm)', weight: 450, unit: 'gsm', type: 'fiberglass' },
    "csm_600gsm": { ratio: 3.0, density: 1.5, system: 'metric', name: 'CSM (600 gsm)', weight: 600, unit: 'gsm', type: 'fiberglass' },
    "wr_600gsm": { ratio: 2.5, density: 1.8, system: 'metric', name: 'Woven Roving (600 gsm)', weight: 600, unit: 'gsm', type: 'fiberglass' },
    "wr_800gsm": { ratio: 2.5, density: 1.8, system: 'metric', name: 'Woven Roving (800 gsm)', weight: 800, unit: 'gsm', type: 'fiberglass' },
    "combo_800gsm": { ratio: 1.8, density: 1.6, system: 'metric', name: 'Combination Mat (800 gsm)', weight: 800, unit: 'gsm', type: 'fiberglass' },
    "combo_850gsm": { ratio: 1.8, density: 1.6, system: 'metric', name: 'Combination Mat (850 gsm)', weight: 850, unit: 'gsm', type: 'fiberglass' },
    "cloth_135gsm": { ratio: 1.4, density: 1.9, system: 'metric', name: 'Cloth (135 gsm)', weight: 135, unit: 'gsm', type: 'fiberglass' },
    "cloth_200gsm": { ratio: 1.4, density: 1.9, system: 'metric', name: 'Cloth (200 gsm)', weight: 200, unit: 'gsm', type: 'fiberglass' },
    "cloth_340gsm": { ratio: 1.4, density: 1.9, system: 'metric', name: 'Cloth (340 gsm)', weight: 340, unit: 'gsm', type: 'fiberglass' },
    "carbon_200gsm": { ratio: 1.5, density: 1.7, system: 'metric', name: 'Carbon Fiber (200 gsm)', weight: 200, unit: 'gsm', type: 'carbon' },
    "carbon_370gsm": { ratio: 1.5, density: 1.7, system: 'metric', name: 'Carbon Fiber (370 gsm)', weight: 370, unit: 'gsm', type: 'carbon' },
    "kevlar_170gsm": { ratio: 1.5, density: 1.44, system: 'metric', name: 'Kevlar (170 gsm)', weight: 170, unit: 'gsm', type: 'kevlar' }
  };

  const resinData = {
    polyester: { density: 1.1, baseWorkingTime: 30, tempSensitivityFactor: 0.07 },
    vinylester: { density: 1.1, baseWorkingTime: 30, tempSensitivityFactor: 0.07 },
    epoxy: { density: 1.15, baseWorkingTime: 45, tempSensitivityFactor: 0.04 },
  };

  const unitsToSqMeters = { in: 0.00064516, ft: 0.092903, cm: 0.0001, m: 1 };
  const ozSqFtToKgSqM = 0.30515;
  const ozSqYdToKgSqM = 0.033906;
  const gsmToKgSqM = 0.001;
  const kgToLb = window.CC_CONVERT.KG_TO_LB;
  const lbToOz = window.CC_CONVERT.LB_TO_OZ;
  const literToGallon = 0.264172;
  const literToQuart = 1.05669;
  const literToFlOz = 33.814;
  const gallonToQuart = 4;
  const quartToFlOz = 32;
  const sqMeterToSqFeet = 10.7639;
  const mlToFlOz = 0.033814;
  const mlPerDrop = 0.05;
  const mekpDensity = 1.1;
  const approxEpoxyHardenerDensity = 1.0;

  // Constants for small value display
  const MIN_DISPLAY_ML = 0.01;
  const MIN_DISPLAY_G = 0.01;
  const FL_OZ_DUAL_THRESHOLD = 0.5;
  const OZ_DUAL_THRESHOLD = 0.5;
  const LITER_DUAL_THRESHOLD_ML = 0.01; // For metric: if < 0.01 L, show mL
  const KG_DUAL_THRESHOLD_G = 0.01;   // For metric: if < 0.01 kg, show g

  /**
   * Formats a volume value (in Liters) for display based on the selected unit and system.
   * Handles small values by showing dual units (e.g., fl oz and mL) or a "< min" notation.
   * @param {number} valueLiters - The volume value in Liters.
   * @param {string} displayUnit - The target display unit (e.g., "floz", "l", "ml").
   * @param {string} system - The measurement system ("imperial" or "metric").
   * @returns {string} The formatted volume string for display.
   */
  // Returns the primary text and the optional mL part (secondary) apart, so the screen can put the mL on its own line.
  // Imperial volumes always carry their mL (secondary); metric is unchanged.
  function volumeParts(valueLiters, displayUnit, system) {
    let primaryDisplay = "";
    let secondaryDisplay = "";

    if (system === "imperial") {
        if (displayUnit === "floz") {
            const valueFlOz = valueLiters * literToFlOz;
            if (valueFlOz < MIN_DISPLAY_ML * mlToFlOz && valueFlOz !==0) { // if even fl oz is less than min mL equivalent
                primaryDisplay = `< ${MIN_DISPLAY_ML.toFixed(2)} mL`;
            } else if (valueFlOz < FL_OZ_DUAL_THRESHOLD && valueFlOz !== 0) {
                const valueMl = valueLiters * 1000;
                primaryDisplay = `${valueFlOz.toFixed(2)} fl oz`;
                secondaryDisplay = `(${valueMl.toFixed(2)} mL)`;
            } else {
                primaryDisplay = `${valueFlOz.toFixed(2)} fl oz`;
            }
        } else if (displayUnit === "qt") {
            const valueQt = valueLiters * literToQuart;
            const valueFlOz = valueLiters * literToFlOz;
            if (valueFlOz < MIN_DISPLAY_ML * mlToFlOz && valueFlOz !== 0) {
                 primaryDisplay = `< ${MIN_DISPLAY_ML.toFixed(2)} mL`;
            } else if (valueFlOz < FL_OZ_DUAL_THRESHOLD && valueFlOz !== 0) { // Show as fl oz with mL if small enough
                const valueMl = valueLiters * 1000;
                primaryDisplay = `${valueFlOz.toFixed(2)} fl oz`;
                secondaryDisplay = `(${valueMl.toFixed(2)} mL)`;
            } else {
                primaryDisplay = `${valueQt.toFixed(3)} qt`;
            }
        } else if (displayUnit === "gal") {
            const valueGal = valueLiters * literToGallon;
            const valueFlOz = valueLiters * literToFlOz;
            if (valueFlOz < MIN_DISPLAY_ML * mlToFlOz && valueFlOz !== 0) {
                primaryDisplay = `< ${MIN_DISPLAY_ML.toFixed(2)} mL`;
            } else if (valueFlOz < FL_OZ_DUAL_THRESHOLD && valueFlOz !== 0) { // Show as fl oz with mL if small enough
                const valueMl = valueLiters * 1000;
                primaryDisplay = `${valueFlOz.toFixed(2)} fl oz`;
                secondaryDisplay = `(${valueMl.toFixed(2)} mL)`;
            } else {
                primaryDisplay = `${valueGal.toFixed(3)} gal`;
            }
        }
        // every imperial volume (not the "< 0.01 mL" text, not zero) also shows its mL -- same valueLiters * 1000, same toFixed(2) as the small-amount case above
        if (secondaryDisplay === "" && primaryDisplay !== "" && primaryDisplay.charAt(0) !== "<" && valueLiters !== 0) {
            secondaryDisplay = `(${(valueLiters * 1000).toFixed(2)} mL)`;
        }
    } else { // Metric system
        if (displayUnit === "l") {
            const valueMl = valueLiters * 1000;
            if (valueMl < MIN_DISPLAY_ML && valueMl !== 0) {
                primaryDisplay = `< ${MIN_DISPLAY_ML.toFixed(2)} mL`;
            } else if (valueLiters < LITER_DUAL_THRESHOLD_ML && valueLiters !== 0) { // LITER_DUAL_THRESHOLD_ML is 0.01 L
                primaryDisplay = `${valueLiters.toFixed(3)} L`;
                secondaryDisplay = `(${valueMl.toFixed(2)} mL)`;
            } else {
                primaryDisplay = `${valueLiters.toFixed(3)} L`;
            }
        } else if (displayUnit === "ml") {
            const valueMl = valueLiters * 1000;
            if (valueMl < MIN_DISPLAY_ML && valueMl !== 0) {
                primaryDisplay = `< ${MIN_DISPLAY_ML.toFixed(2)} mL`;
            } else {
                primaryDisplay = `${valueMl.toFixed(2)} mL`;
            }
        }
    }
    return { primary: primaryDisplay, secondary: secondaryDisplay };
  }

  // One-line text (email mirrors, print recap): "x unit (y mL)".
  function formatDisplayVolume(valueLiters, displayUnit, system) {
    const parts = volumeParts(valueLiters, displayUnit, system);
    return `${parts.primary} ${parts.secondary}`.trim();
  }

  // On screen: imperial puts the mL on its own line, in a child span that starts with a space so the element's textContent still reads the
  // one-line text. Metric and anything without an mL part is plain text exactly as before.
  function setVolumeText(el, valueLiters, displayUnit, system) {
    const parts = volumeParts(valueLiters, displayUnit, system);
    if (system === "imperial" && parts.secondary) {
      el.textContent = parts.primary;
      const sub = document.createElement("span");
      sub.className = "mp-compare-value-sub";
      sub.textContent = " " + parts.secondary;
      el.appendChild(sub);
    } else {
      el.textContent = `${parts.primary} ${parts.secondary}`.trim();
    }
  }

  /**
   * Formats a weight value (in Kilograms) for display based on the selected unit and system.
   * Handles small values by showing dual units (e.g., oz and g) or a "< min" notation.
   * @param {number} valueKg - The weight value in Kilograms.
   * @param {string} displayUnit - The target display unit (e.g., "oz", "lbs", "kg", "g").
   * @param {string} system - The measurement system ("imperial" or "metric").
   * @returns {string} The formatted weight string for display.
   */
  function formatDisplayWeight(valueKg, displayUnit, system) {
    let primaryDisplay = "";
    let secondaryDisplay = "";

    if (system === "imperial") {
        if (displayUnit === "oz") {
            const valueOz = valueKg * kgToLb * lbToOz;
            if (valueOz < MIN_DISPLAY_G / (1000 * kgToLb * lbToOz) && valueOz !== 0) { // if even oz is less than min g equivalent
                primaryDisplay = `< ${MIN_DISPLAY_G.toFixed(2)} g`;
            } else if (valueOz < OZ_DUAL_THRESHOLD && valueOz !== 0) {
                const valueG = valueKg * 1000;
                primaryDisplay = `${valueOz.toFixed(2)} oz`;
                secondaryDisplay = `(${valueG.toFixed(2)} g)`;
            } else {
                primaryDisplay = `${valueOz.toFixed(2)} oz`;
            }
        } else if (displayUnit === "lbs") {
            const valueLbs = valueKg * kgToLb;
            const valueOz = valueKg * kgToLb * lbToOz;
            if (valueOz < MIN_DISPLAY_G / (1000 * kgToLb * lbToOz) && valueOz !== 0) {
                primaryDisplay = `< ${MIN_DISPLAY_G.toFixed(2)} g`;
            } else if (valueOz < OZ_DUAL_THRESHOLD && valueOz !== 0) { // Show as oz with g if small enough
                const valueG = valueKg * 1000;
                primaryDisplay = `${valueOz.toFixed(2)} oz`;
                secondaryDisplay = `(${valueG.toFixed(2)} g)`;
            } else {
                primaryDisplay = `${valueLbs.toFixed(3)} lbs`;
            }
        }
    } else { // Metric system
        if (displayUnit === "kg") {
            const valueG = valueKg * 1000;
            if (valueG < MIN_DISPLAY_G && valueG !== 0) {
                primaryDisplay = `< ${MIN_DISPLAY_G.toFixed(2)} g`;
            } else if (valueKg < KG_DUAL_THRESHOLD_G && valueKg !== 0) { // KG_DUAL_THRESHOLD_G is 0.01 kg
                primaryDisplay = `${valueKg.toFixed(3)} kg`;
                secondaryDisplay = `(${valueG.toFixed(2)} g)`;
            } else {
                primaryDisplay = `${valueKg.toFixed(3)} kg`;
            }
        } else if (displayUnit === "g") {
            const valueG = valueKg * 1000;
            if (valueG < MIN_DISPLAY_G && valueG !== 0) {
                primaryDisplay = `< ${MIN_DISPLAY_G.toFixed(2)} g`;
            } else {
                primaryDisplay = `${valueG.toFixed(2)} g`;
            }
        }
    }
    return `${primaryDisplay} ${secondaryDisplay}`.trim();
  }

  function celsiusToFahrenheit(celsius) {
    return window.CC_CONVERT.cToF(celsius);
  }

  function fahrenheitToCelsius(fahrenheit) {
    return window.CC_CONVERT.fToC(fahrenheit);
  }

  function updateInputOptions() {
    if (!resultSystemSelect || !unitsSelect || !resinCostUnitSelect) return;
    const system = resultSystemSelect.value;
    const currentDimUnit = unitsSelect.value;
    let firstVisibleDimUnit = null;
    let currentDimUnitVisible = false;
    for (let i = 0; i < unitsSelect.options.length; i++) {
      const option = unitsSelect.options[i];
      const isMetricUnit = option.value === 'cm' || option.value === 'm';
      const isVisible = (system === 'metric' && isMetricUnit) || (system === 'imperial' && !isMetricUnit);
      option.style.display = isVisible ? '' : 'none';
      if (isVisible) {
        if (firstVisibleDimUnit === null) firstVisibleDimUnit = option.value;
        if (option.value === currentDimUnit) currentDimUnitVisible = true;
      }
    }
    if (!currentDimUnitVisible && firstVisibleDimUnit) {
      unitsSelect.value = firstVisibleDimUnit;
    }

    const currentCostUnit = resinCostUnitSelect.value;
    let firstVisibleCostUnit = null;
    let currentCostUnitVisible = false;
    for (let i = 0; i < resinCostUnitSelect.options.length; i++) {
      const option = resinCostUnitSelect.options[i];
      const isMetricUnit = option.value === 'liter' || option.value === 'kg';
      const isVisible = (system === 'metric' && isMetricUnit) || (system === 'imperial' && !isMetricUnit);
      option.style.display = isVisible ? '' : 'none';
      if (isVisible) {
        if (firstVisibleCostUnit === null) firstVisibleCostUnit = option.value;
        if (option.value === currentCostUnit) currentCostUnitVisible = true;
      }
    }
    if (!currentCostUnitVisible && firstVisibleCostUnit) {
      resinCostUnitSelect.value = firstVisibleCostUnit;
    }
    updateMaterialOptions();
  }

  function updateMaterialOptions() {
    if (!resultSystemSelect || !layersContainer) return;
    const targetSystem = resultSystemSelect.value;
    const materialSelects = layersContainer.querySelectorAll('.material-type');
    materialSelects.forEach(select => {
      let firstVisibleOptionValue = null;
      let currentSelectionVisible = false;
      const currentSelectedValue = select.value;
      for (let i = 0; i < select.options.length; i++) {
        const option = select.options[i];
        const optionValue = option.value;
        const materialInfo = materialData[optionValue];
        let isVisible = false;
        if (materialInfo && materialInfo.system === targetSystem) {
            isVisible = true;
        }
        option.style.display = isVisible ? '' : 'none';
        if (isVisible) {
          if (firstVisibleOptionValue === null) {
            firstVisibleOptionValue = optionValue;
          }
          if (optionValue === currentSelectedValue) {
            currentSelectionVisible = true;
          }
        }
      }
      if (!currentSelectionVisible && firstVisibleOptionValue) {
        select.value = firstVisibleOptionValue;
      }
      if (firstVisibleOptionValue === null) {
          console.error("No material options available for the selected system!");
      }
    });
  }

  function populateResultUnitOptions() {
      if (!resultSystemSelect || !resultVolumeUnitSelect) return;
      const system = resultSystemSelect.value;
      resultVolumeUnitSelect.innerHTML = "";
      if (system === "imperial") {
          resultVolumeUnitSelect.innerHTML = `
              <option value=\"gal\">Gallons (US)</option>
              <option value=\"qt\">Quarts (US)</option>
              <option value=\"floz\">Fluid Ounces (US)</option>
          `;
      } else {
          resultVolumeUnitSelect.innerHTML = `
              <option value=\"l\">Liters</option>
              <option value=\"ml\">Milliliters (mL/cc)</option>
          `;
      }
  }

  function handleResultSystemChange() {
      currentResultUnitSystem = resultSystemSelect.value;
      populateResultUnitOptions();
      updateInputOptions();
      calculateResin();
  }

  function setupInitialUnitsAndInputs() {
      // Keep the hidden controls and the temperature label on the same units read above.
      if (tempUnitToggle) tempUnitToggle.checked = isFahrenheit;
      if (tempUnitLabel) tempUnitLabel.textContent = isFahrenheit ? "°F" : "°C";
      if (!resultSystemSelect) return;
      resultSystemSelect.value = currentResultUnitSystem;
      populateResultUnitOptions();
      updateInputOptions();
  }

  function toggleEpoxyRatioVisibility() {
      if (!resinTypeSelect || !epoxyRatioContainer) return;
      if (resinTypeSelect.value === "epoxy") {
          epoxyRatioContainer.style.display = "block";
      } else {
          epoxyRatioContainer.style.display = "none";
      }
  }

  function handleTempUnitToggle() {
      isFahrenheit = tempUnitToggle.checked;
      const currentTempValue = parseFloat(temperatureInput.value);
      if (!isNaN(currentTempValue)) {
          if (isFahrenheit) {
            tempUnitLabel.textContent = "°F";
            temperatureInput.value = celsiusToFahrenheit(currentTempValue).toFixed(1);
          } else {
            tempUnitLabel.textContent = "°C";
            temperatureInput.value = fahrenheitToCelsius(currentTempValue).toFixed(1);
          }
      } else {
           temperatureInput.value = isFahrenheit ? "68" : "20";
           tempUnitLabel.textContent = isFahrenheit ? "°F" : "°C";
      }
      calculateResin();
  }

  function handleAddLayer() {
      layerCount++;
      const firstLayer = layersContainer.querySelector(".layer");
      if (!firstLayer) return;
      const newLayer = firstLayer.cloneNode(true);
      newLayer.querySelector(".layer-title").textContent = `Layer ${layersContainer.children.length + 1}`;
      newLayer.querySelectorAll("[id]").forEach((el) => {
        const oldId = el.id;
        if (oldId) {
            const baseId = oldId.replace(/-\d+$/, '');
            el.id = `${baseId}-${layerCount}`;
        }
      });
      newLayer.querySelectorAll("[for]").forEach((el) => {
        const oldFor = el.htmlFor;
        if (oldFor) {
            const baseFor = oldFor.replace(/-\d+$/, '');
            el.htmlFor = `${baseFor}-${layerCount}`;
        }
      });
      newLayer.querySelectorAll("[name]").forEach((el) => {
          const oldName = el.name;
          if(oldName) {
              const baseName = oldName.replace(/-\d+$/, '');
              el.name = `${baseName}-${layerCount}`;
          }
      });
      const newMaterialSelect = newLayer.querySelector('.material-type');
      if (newMaterialSelect) {
          updateMaterialOptions();
      }
      const removeBtn = newLayer.querySelector('.remove-layer-btn');
      if (removeBtn) {
          removeBtn.style.display = 'inline-block';
      }
      layersContainer.appendChild(newLayer);
      updateRemoveButtonVisibility();
      calculateResin();
  }

  function handleRemoveLayer(event) {
      const layerToRemove = event.target.closest('.layer');
      if (layerToRemove && layersContainer.children.length > 1) {
          layerToRemove.remove();
          renumberLayers();
          updateRemoveButtonVisibility();
          calculateResin();
      }
  }

  function renumberLayers() {
      const layers = layersContainer.querySelectorAll('.layer');
      layers.forEach((layer, index) => {
          layer.querySelector('.layer-title').textContent = `Layer ${index + 1}`;
      });
  }

  function updateRemoveButtonVisibility() {
      const layers = layersContainer.querySelectorAll('.layer');
      layers.forEach((layer, index) => {
          const removeBtn = layer.querySelector('.remove-layer-btn');
          if (removeBtn) {
              removeBtn.style.display = layers.length > 1 ? 'inline-block' : 'none';
          }
      });
  }

  function displayAffiliateLinks(resinType) {
    if (!affiliateLinksList || !affiliateLinksContainer || typeof affiliateLinksData === "undefined") {
      console.error("Affiliate links container or data not found.");
      if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
      return;
    }

    affiliateLinksList.innerHTML = "";
    // Curated selection (material-selection.js): job.keys branches by
    // resinType and is the explicit list this calculator actually needs --
    // no more identityTags/isResinJob tag-sweep (that matched too broadly).
    // identityTags:[] and isResinJob:false mean selectMaterialKeys' tag
    // sweep now only ever contributes universal-tagged rows, same as
    // Awlgrip. cleanupKeys (same for all 3 resin types) are the chemistry-
    // specific post-work solvents; universal-tagged rows already cover
    // general pre-work cleanup.
    const CLOTHCALC_KEYS_BY_RESIN = {
      polyester: [
        'polyester_resin_1gallon_kit_with_mekp',
        'mekp_catalyst_8oz_236cc',
        'duratec_resin_and_gel_coat_additive_for_tackfree_curingmy_favorite',
        'fiberglass_cloth_1708_biaxial_50_in_x_10_yards',
        'fiberglass_cloth_csm_chopped_strand_matt_50_in_x_10_yards',
        'chip_brushes_1inch_24pack',
        'chip_brushes_2inch_36pack',
        'electric_scissors_for_cutting_fiberglass_cloth',
        'dupont_tyvek_400_ty122s_disposable_protective_coverall_hood_and_boots_1pack',
        'dupont_tyvek_400_ty122s_disposable_protective_coverall_hood_and_boots_25pack',
        'poly_resin_roller_covers_9inch_6pack',
        'roller_tray_with_liners_and_roller_frame_9inch_10pack',
        'peel_ply_30_inch_x_15_yards',
        'peel_ply_40_inch_x_400_inch'
      ],
      vinylester: [
        'fgci_vinylester_resin_1gallon_kit_with_4oz_mekp',
        'fgci_vinylester_resin_1quart_kit_with_1oz_mekp',
        'mekp_catalyst_8oz_236cc',
        'duratec_resin_and_gel_coat_additive_for_tackfree_curingmy_favorite',
        'fiberglass_cloth_1708_biaxial_50_in_x_10_yards',
        'fiberglass_cloth_csm_chopped_strand_matt_50_in_x_10_yards',
        'chip_brushes_1inch_24pack',
        'chip_brushes_2inch_36pack',
        'electric_scissors_for_cutting_fiberglass_cloth',
        'dupont_tyvek_400_ty122s_disposable_protective_coverall_hood_and_boots_1pack',
        'dupont_tyvek_400_ty122s_disposable_protective_coverall_hood_and_boots_25pack',
        'poly_resin_roller_covers_9inch_6pack',
        'roller_tray_with_liners_and_roller_frame_9inch_10pack',
        'peel_ply_30_inch_x_15_yards',
        'peel_ply_40_inch_x_400_inch'
      ],
      epoxy: [
        'epoxy_resin_base_1gallon',
        'epoxy_resin_hardener_fast_1quart',
        'epoxy_resin_hardener_slow_1_quart',
        'fiberglass_cloth_1708_biaxial_50_in_x_10_yards',
        'fiberglass_cloth_csm_chopped_strand_matt_50_in_x_10_yards',
        'chip_brushes_1inch_24pack',
        'chip_brushes_2inch_36pack',
        'electric_scissors_for_cutting_fiberglass_cloth',
        'dupont_tyvek_400_ty122s_disposable_protective_coverall_hood_and_boots_1pack',
        'dupont_tyvek_400_ty122s_disposable_protective_coverall_hood_and_boots_25pack',
        'poly_resin_roller_covers_9inch_6pack',
        'roller_tray_with_liners_and_roller_frame_9inch_10pack',
        'peel_ply_30_inch_x_15_yards',
        'peel_ply_40_inch_x_400_inch'
      ]
    };
    // role:'base' -- the catalyst/hardener quantity this calculator's math
    // actually computes (mekpCcs for polyester/vinylester, set in
    // calculateResin()). Epoxy has no base item:
    // resinVolumeLiters/hardenerVolumeLiters
    // are computed, but the hardener has two alternative product choices
    // (fast/slow cure) the code never picks between -- same "multiple
    // competing SKUs, none uniquely the computed one" situation as the
    // resin-kit links above (CLOTHCALC_KEYS_BY_RESIN), so
    // epoxy_resin_base_1gallon and both hardener
    // keys stay role:'suggestion' (they land in the Materials & Supplies
    // fallback section, not a bucket, since they carry only the 'epoxy'
    // chemistry-identity tag).
    const CLOTHCALC_BASE_KEYS_BY_RESIN = {
      polyester: ['mekp_catalyst_8oz_236cc'],
      vinylester: ['mekp_catalyst_8oz_236cc'],
      epoxy: []
    };
    // ClothCalc only calculates saturation volumes -- it never has fairing
    // compound in its selection. Excluded explicitly rather than relying
    // on it just happening to be empty.
    const CLOTHCALC_ALLOWED_BUCKETS = ['PPE', 'Prep & Masking', 'Mixing', 'Application', 'Finishing'];
    const job = {
      isResinJob: false,
      identityTags: [],
      keys: CLOTHCALC_KEYS_BY_RESIN[resinType] || [],
      cleanupKeys: ['denatured_alcohol_1gallon', 'denatured_alcohol_5gallon', 'acetone_5gallon'],
      respiratorKey: '3m_full_face_respirator_medium_model_6800_filter_kit_linked_below'
    };
    const linksToShowKeys = selectMaterialKeys(getCandidateRows(), job);

    // The whole Related Products block shows only when at least one real link renders (and returns when the data arrives later).
    let hasDisplayedLinks = false;
    if (linksToShowKeys.size > 0) {
      hasDisplayedLinks = renderGroupedMaterialLinks(
        affiliateLinksList,
        Array.from(linksToShowKeys),
        CLOTHCALC_BASE_KEYS_BY_RESIN[resinType] || [],
        CLOTHCALC_ALLOWED_BUCKETS
      );
    }
    if (!hasDisplayedLinks) affiliateLinksList.innerHTML = "";
    if (affiliateLinksContainer) affiliateLinksContainer.style.display = hasDisplayedLinks ? "block" : "none";
  }

  // Epoxy-only hardener product advisory (fast-cure vs. slow-cure, by
  // temperature) -- separate from computeClothAdvisory()'s general
  // cure-temperature warning below. Non-blocking informational text,
  // does not touch the resin-volume math or mix-ratio dropdown.
  function computeEpoxyHardenerAdvisory(rawTemp, isFahrenheitFlag) {
    if (rawTemp === '' || rawTemp === null || isNaN(rawTemp)) return null;
    var f = isFahrenheitFlag ? rawTemp : celsiusToFahrenheit(rawTemp);
    var tempLine;
    if (f < 60) {
      tempLine = "Under 60°F: a fast-cure hardener is the better call — slow-cure may struggle to kick off in the cold.";
    } else if (f <= 80) {
      tempLine = "60–80°F: either fast- or slow-cure hardener works fine here.";
    } else {
      tempLine = "Above 80°F: a slow-cure hardener buys you working time before the pot kicks.";
    }
    return tempLine + " Need a clear, natural-wood finish? Consider System Three's 207 Special Clear instead of picking by temperature alone. Mixing a large batch? Consider splitting it into smaller pours to manage heat buildup.";
  }

  function updateEpoxyHardenerAdvisory() {
    var el = document.getElementById('epoxy-hardener-advisory');
    if (!el || !temperatureInput || !resinTypeSelect) return;
    if (resinTypeSelect.value !== 'epoxy') {
      el.textContent = '';
      el.style.display = 'none';
      return;
    }
    var raw = temperatureInput.value === '' ? NaN : parseFloat(temperatureInput.value);
    var advisory = computeEpoxyHardenerAdvisory(raw, isFahrenheit);
    if (advisory) {
      el.textContent = advisory;
      el.style.display = 'block';
    } else {
      el.textContent = '';
      el.style.display = 'none';
    }
  }

  // Ambient-temperature advisory, resin-dependent. Polyester/vinylester shares MEKP's
  // breakpoints/copy verbatim (mekpcalc-ui.js's computeAdvisory) — single source of
  // truth in spec, duplicated here only because this is a separate vanilla file with
  // no shared module system. Epoxy has its own breakpoints/copy. Copy is Editor-approved
  // final text — do not edit wording.
  function computeClothAdvisory(rawTemp, isFahrenheitFlag, resinType) {
    if (rawTemp === '' || rawTemp === null || isNaN(rawTemp)) return null;
    var f = isFahrenheitFlag ? rawTemp : celsiusToFahrenheit(rawTemp);
    // The range leads with the unit the user picked: Celsius first with Fahrenheit in brackets, Fahrenheit unchanged.
    var range = function (fahrenheitText, celsiusText) { return isFahrenheitFlag ? fahrenheitText : celsiusText; };

    if (resinType === 'epoxy') {
      if (f < 55) return { band: 'extreme-cold', text: range('Below 55°F', 'Below 12.8°C (55°F)') + " — this epoxy isn't curing, it's hibernating, and it won't wake without added heat, so warm the shop or don't start." };
      if (f < 60) return { band: 'cool', text: range('55–60°F', '12.8–15.6°C (55–60°F)') + " — cure is possible, just reluctant; give it the time it's clearly asking for." };
      if (f < 70) return { band: 'ideal', text: range('60–70°F', '15.6–21.1°C (60–70°F)') + " — everything behaves, the resin included; enjoy the calm while it lasts." };
      if (f < 80) return { band: 'warm', text: range('70–80°F', '21.1–26.7°C (70–80°F)') + " — the reaction quickens, and so should you; pot life is shorter than it looks." };
      if (f < 90) return { band: 'hot', text: range('80–90°F', '26.7–32.2°C (80–90°F)') + " — pot life is vanishing fast, and a rushed cure turns brittle; keep batches small." };
      return { band: 'extreme-hot', text: range('90°F and above', '32.2°C (90°F) and above') + " — enough curing resin in one pot can run away with its own heat; don't mix a batch here." };
    }

    // Polyester / vinylester — identical to MEKP calculator's bands.
    if (f < 60) return { band: 'extreme-cold', text: range('Below 60°F', 'Below 15.6°C (60°F)') + " — the cure doesn't slow, it stops; warm the shop or walk away." };
    if (f < 65) return { band: 'cool', text: range('60–65°F', '15.6–18.3°C (60–65°F)') + " — the resin's in no rush, and it shows; expect a longer, unhurried cure." };
    if (f < 75) return { band: 'ideal', text: range('65–75°F', '18.3–23.9°C (65–75°F)') + " — the resin behaves exactly as promised, which is rarer than you'd think." };
    if (f < 85) return { band: 'warm', text: range('75–85°F', '23.9–29.4°C (75–85°F)') + " — the clock speeds up here; mix only what you can use before it notices." };
    if (f < 95) return { band: 'hot', text: range('85–95°F', '29.4–35°C (85–95°F)') + " — this resin is already halfway to setting before you've finished stirring; mix small, move fast." };
    return { band: 'extreme-hot', text: range('95°F and above', '35°C (95°F) and above') + " — the catalyzed resin can kick in the can before you've used a drop; don't mix here." };
  }

  function updateClothTempAdvisory() {
    var adviceEl = document.getElementById('cloth-temp-advisory');
    if (!adviceEl || !temperatureInput || !resinTypeSelect) return;
    var raw = temperatureInput.value === '' ? NaN : parseFloat(temperatureInput.value);
    var advisory = computeClothAdvisory(raw, isFahrenheit, resinTypeSelect.value);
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

  // Dashed-placeholder print letterhead for calculateResin()'s early-
  // return paths (blank/invalid length, blank/invalid width, zero valid
  // layers, and the defensive !resinInfo case -- unreachable via the
  // real <select>, but the same gap in kind, so fixed alongside the
  // other three rather than left as a known miss). Without this, the
  // letterhead kept showing the PRIOR successful calculation's real
  // numbers after inputs were cleared/invalidated, and Print would
  // generate a QR over that stale printout with no warning (Sentinel's
  // post-437c891 QA). Mirrors MEKP's own empty-state render() call --
  // same label strings and disclaimer text as this file's own success-
  // path render() call below, not retyped from memory.
  function renderEmptyPrintLetterhead() {
    if (typeof ChemCalcPrintLetterhead === 'undefined') return;
    ChemCalcPrintLetterhead.render({
      docTitle: 'Fiberglass Cloth Saturation Calculator — Mix Results',
      pageSlug: 'clothcalc',
      recap: [
        { label: 'Dimensions', value: '—' },
        { label: 'Resin Type', value: '—' },
        { label: 'Temperature', value: '—' }
      ],
      primary: { label: 'Total resin needed', value: '—', unit: null, sub: null },
      compare: [
        { label: resinWeightLabelEl ? resinWeightLabelEl.textContent : 'Resin Weight', value: '—' },
        { label: 'Working Time', value: '—' },
        { label: 'Estimated Cost', value: '—' }
      ],
      advisory: '',
      disclaimer: 'Reference only — always confirm cure characteristics against your resin manufacturer’s technical data sheet. Recalculate before every batch; temperature and layer schedule both change resin demand.'
    });
  }

  function calculateResin() {
    updateClothTempAdvisory();
    updateEpoxyHardenerAdvisory();
    const lengthVal = lengthInput.value;
    const widthVal = widthInput.value;
    const length = parseFloat(lengthVal);
    const width = parseFloat(widthVal);
    const units = unitsSelect.value;
    const resinType = resinTypeSelect.value;
    const epoxyMixRatio = epoxyMixRatioSelect.value;
    const temp = parseFloat(temperatureInput.value);
    const resinCost = parseFloat(resinCostInput.value) || 0;
    const resinCostUnit = resinCostUnitSelect.value;
    const resultUnit = resultVolumeUnitSelect.value;

    if (isNaN(length) || isNaN(width) || length <= 0 || width <= 0) {
      resultsSection.style.display = "none";
      if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
      lastCalculatedResults = null;
      renderEmptyPrintLetterhead();
      return;
    }

    const areaSqMeters = length * width * (unitsToSqMeters[units] || 0);
    if (areaSqMeters <= 0) {
        resultsSection.style.display = "none";
        if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
        lastCalculatedResults = null;
        renderEmptyPrintLetterhead();
        return;
    }

    let totalResinKg = 0;
    let totalClothWeightKg = 0;
    const layers = layersContainer.querySelectorAll(".layer");
    let avgClothResinRatio = 0;
    let validLayers = 0;

    layers.forEach((layer) => {
      const materialSelect = layer.querySelector(".material-type");
      const material = materialSelect.value;
      const materialInfo = materialData[material];
      if (!materialInfo) return;

      let clothWeightKgPerSqM;
      if (materialInfo.unit === "oz/sq ft") {
        clothWeightKgPerSqM = materialInfo.weight * ozSqFtToKgSqM;
      } else if (materialInfo.unit === "oz/sq yd") {
        clothWeightKgPerSqM = materialInfo.weight * ozSqYdToKgSqM;
      } else if (materialInfo.unit === "gsm") {
        clothWeightKgPerSqM = materialInfo.weight * gsmToKgSqM;
      } else {
        return; 
      }
      totalClothWeightKg += clothWeightKgPerSqM * areaSqMeters;

      totalResinKg += clothWeightKgPerSqM * materialInfo.ratio * areaSqMeters;
      avgClothResinRatio += materialInfo.ratio;
      validLayers++;
    });

    if (validLayers > 0) {
        avgClothResinRatio /= validLayers;
    } else {
        resultsSection.style.display = "none";
        if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
        lastCalculatedResults = null;
        renderEmptyPrintLetterhead();
        return;
    }

    const resinInfo = resinData[resinType];
    if (!resinInfo) {
        resultsSection.style.display = "none";
        if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
        lastCalculatedResults = null;
        renderEmptyPrintLetterhead();
        return;
    }

    const resinVolumeLiters = totalResinKg / resinInfo.density;
    let hardenerVolumeLiters = 0;
    let hardenerWeightKg = 0;
    let mekpPercentage = 0;
    let mekpCcs = 0;
    let mekpDrops = 0;

    if (resinType === "epoxy") {
      const isWeightRatio = /w$/i.test(epoxyMixRatio.trim());
      const ratioParts = epoxyMixRatio.replace(/[^0-9:]/g, '').split(":").map(Number);
      if (ratioParts.length === 2 && ratioParts[0] > 0 && ratioParts[1] > 0) {
        if (isWeightRatio) {
          const resinWeightKgForRatio = resinVolumeLiters * resinInfo.density;
          hardenerWeightKg = resinWeightKgForRatio * (ratioParts[1] / ratioParts[0]);
          hardenerVolumeLiters = hardenerWeightKg / approxEpoxyHardenerDensity;
        } else {
          hardenerVolumeLiters = resinVolumeLiters * (ratioParts[1] / ratioParts[0]);
          hardenerWeightKg = hardenerVolumeLiters * approxEpoxyHardenerDensity;
        }
      }
      mekpResultsContainer.style.display = "none";
    } else { // Polyester or Vinylester
      const tempC = isFahrenheit ? fahrenheitToCelsius(temp) : temp;
      // MEKP-% now shares the standalone MEKP calculator's curve (mekp-
      // curve.js) instead of a separately-authored one -- single source
      // of truth. NaN falls back to the coldest/most-cautious tier
      // (3.0%) rather than the old code's undocumented fallthrough to
      // 0.8% -- deliberate.
      const recommendedNum = getRecommendedMekpPercent(tempC);
      mekpPercentage = recommendedNum === null ? 3.0 : recommendedNum;

      mekpCcs = (resinVolumeLiters * 1000 * (mekpPercentage / 100) * resinInfo.density) / mekpDensity;
      mekpDrops = mekpCcs / mlPerDrop;
      mekpResultsContainer.style.display = "block";
    }

    let workingTime = resinInfo.baseWorkingTime;
    const tempCForWorkingTime = isFahrenheit ? fahrenheitToCelsius(temp) : temp;
    workingTime *= Math.pow(2, -(tempCForWorkingTime - 20) / 10); // Simplified Arrhenius approx.
    workingTime = Math.max(5, Math.min(120, workingTime)); // Cap working time

    let estimatedCost = 0;
    if (resinCost > 0) {
      let costPerLiter = 0;
      if (resinCostUnit === "gal") costPerLiter = resinCost * literToGallon;
      else if (resinCostUnit === "liter") costPerLiter = resinCost;
      else if (resinCostUnit === "kg") costPerLiter = resinCost * resinInfo.density;
      // $/lb -> $/kg is also a MULTIPLY by kgToLb (kg is the heavier unit,
      // so it costs more per unit): $10/lb * 2.20462 lb/kg = $22.05/kg,
      // not $10/lb / 2.20462. The ticket's literal text for this branch
      // still had it backwards even after the gal/kg fixes -- verified by
      // cross-checking against equivalent gal/liter/kg prices, which only
      // agree with * kgToLb, not / kgToLb.
      else if (resinCostUnit === "lb") costPerLiter = (resinCost * kgToLb) * resinInfo.density;
      estimatedCost = (resinVolumeLiters + hardenerVolumeLiters) * costPerLiter;
    }
    if (costHintEl) {
      costHintEl.textContent = (resinType === "epoxy")
        ? "Estimated cost includes hardener, priced at your entered resin cost per unit."
        : "Estimated cost covers resin only — MEKP catalyst isn't included.";
      costHintEl.style.display = (resinCost > 0) ? "block" : "none";
    }

    resultsSection.style.display = "block";
    totalAreaEl.textContent = `${areaSqMeters.toFixed(2)} m² / ${(areaSqMeters * sqMeterToSqFeet).toFixed(2)} ft²`;
    clothResinRatioEl.textContent = `Average Cloth to Resin Ratio: 1:${avgClothResinRatio.toFixed(2)} by weight`;

    const selectedSystem = resultSystemSelect.value;
    // resultUnit is already defined as: const resultUnit = resultVolumeUnitSelect.value;

    let weightDisplayUnit;
    if (selectedSystem === "imperial") {
        weightDisplayUnit = (resultUnit === "gal" || resultUnit === "qt") ? "lbs" : "oz";
    } else { // metric
        weightDisplayUnit = (resultUnit === "l") ? "kg" : "g";
    }

    // "Total Resin Needed" hero -- epoxy shows the COMBINED resin+hardener
    // volume. Round 2 left this as base-resin-only for both types, which
    // read as broken once the Hardener/Catalyst box below also showed
    // that same base-resin number next to itself (Leo, 2026-09-1X) --
    // the hero has to actually BE the sum the split box decomposes.
    // Poly/Vinylester: unchanged, base resin only.
    const heroVolumeLiters = (resinType === "epoxy") ? (resinVolumeLiters + hardenerVolumeLiters) : resinVolumeLiters;
    setVolumeText(resinVolumeEl, heroVolumeLiters, resultUnit, selectedSystem);
    clothEmailVolumeEl.textContent = "Total resin needed: " + formatDisplayVolume(heroVolumeLiters, resultUnit, selectedSystem);

    // Resin Weight box -- same combined-vs-base-only split as the hero,
    // and the same label distinction ("Total Resin Weight" for epoxy vs.
    // plain "Resin Weight" -- no "Base" qualifier needed for
    // Poly/Vinylester since nothing sits next to it to disambiguate from,
    // now that the Hardener/Catalyst box is hidden entirely for those types).
    const totalResinWeightKg = (resinType === "epoxy") ? (totalResinKg + hardenerWeightKg) : totalResinKg;
    if (resinWeightLabelEl) resinWeightLabelEl.textContent = (resinType === "epoxy") ? "Total Resin Weight" : "Resin Weight";
    resinWeightEl.textContent = formatDisplayWeight(totalResinWeightKg, weightDisplayUnit, selectedSystem);
    clothEmailWeightEl.textContent = (resinWeightLabelEl ? resinWeightLabelEl.textContent : "Resin Weight") + ": " + resinWeightEl.textContent;

    // Hardener/Catalyst box -- epoxy only. Poly/Vinylester's own MEKP-%
    // detail block below already covers that case under MEKP's own
    // "Catalyst" terminology; this box duplicated it under a generic
    // label. Reverted to hidden entirely (not just its value blanked)
    // for Poly/Vinylester -- matches this box's pre-Round-2 behavior,
    // and sidesteps any stale-value-on-resin-type-switch failure mode
    // regardless of root cause.
    const hardenerBoxEl = hardenerAmountEl.closest('.mp-compare-box');
    if (resinType === "epoxy") {
      if (hardenerBoxEl) hardenerBoxEl.style.display = "";
      // Same key already used to derive ratioParts above -- e.g.
      // "3:1v" -> "3:1", "100:45w" -> "100:45".
      const ratioLabel = epoxyMixRatio.replace(/[^0-9:]/g, '');
      if (hardenerLabelEl) hardenerLabelEl.textContent = `Resin : Hardener (${ratioLabel})`;
      const resinVolDisplay = formatDisplayVolume(resinVolumeLiters, resultUnit, selectedSystem);
      const hardenerVolDisplay = formatDisplayVolume(hardenerVolumeLiters, resultUnit, selectedSystem);
      const resinWeightDisplay = formatDisplayWeight(totalResinKg, weightDisplayUnit, selectedSystem);
      const hardenerWeightDisplay = formatDisplayWeight(hardenerWeightKg, weightDisplayUnit, selectedSystem);
      const resinParts = volumeParts(resinVolumeLiters, resultUnit, selectedSystem);
      const hardenerParts = volumeParts(hardenerVolumeLiters, resultUnit, selectedSystem);
      const hardenerLabelText = hardenerLabelEl ? hardenerLabelEl.textContent : "Resin : Hardener";
      if (selectedSystem === "imperial" && resinParts.secondary && hardenerParts.secondary) {
        // Imperial: volumes, then the weights line (as before), then one more line with the two mL amounts.
        const mlOf = (secondary) => secondary.replace(/^\(/, "").replace(/\)$/, "");   // "(11.83 mL)" -> "11.83 mL"
        const mlLine = `(${mlOf(resinParts.secondary)} : ${mlOf(hardenerParts.secondary)})`;
        hardenerAmountEl.textContent = `${resinParts.primary} : ${hardenerParts.primary}`;
        const weightSub = document.createElement("span");
        weightSub.className = "mp-compare-value-sub";
        weightSub.textContent = `(${resinWeightDisplay} : ${hardenerWeightDisplay})`;
        hardenerAmountEl.appendChild(weightSub);
        const mlSub = document.createElement("span");
        mlSub.className = "mp-compare-value-sub";
        mlSub.textContent = mlLine;
        hardenerAmountEl.appendChild(mlSub);
        clothEmailHardenerEl.textContent = `${hardenerLabelText}: ${resinParts.primary} : ${hardenerParts.primary} (${resinWeightDisplay} : ${hardenerWeightDisplay}) ${mlLine}`;
      } else {
        hardenerAmountEl.innerHTML = `${resinVolDisplay} : ${hardenerVolDisplay}<span class="mp-compare-value-sub">(${resinWeightDisplay} : ${hardenerWeightDisplay})</span>`;
        clothEmailHardenerEl.textContent = `${hardenerLabelText}: ${resinVolDisplay} : ${hardenerVolDisplay} (${resinWeightDisplay} : ${hardenerWeightDisplay})`;
      }
      clothEmailHardenerEl.style.display = "block";
    } else {
      if (hardenerBoxEl) hardenerBoxEl.style.display = "none";
      clothEmailHardenerEl.style.display = "none";
    }

    // Estimated Cost normally spans both grid columns (.mp-compare-box-wide
    // -- its value can run long), but when Hardener/Catalyst is hidden
    // (Poly/Vinylester) that leaves Working Time alone on its own row
    // with an empty gap next to it instead of the two sharing a row.
    // Only stay wide when Hardener/Catalyst is genuinely occupying its
    // usual grid cell.
    const estimatedCostBoxEl = estimatedCostEl.closest('.mp-compare-box');
    if (estimatedCostBoxEl) {
      estimatedCostBoxEl.classList.toggle('mp-compare-box-wide', resinType === "epoxy");
    }

    mekpPercentageEl.textContent = `${mekpPercentage.toFixed(1)}%`;
    mekpCcsEl.textContent = `${mekpCcs.toFixed(1)} mL`;
    mekpDropsEl.textContent = `${mekpDrops.toFixed(0)} drops`;
    workingTimeEl.textContent = `~${workingTime.toFixed(0)} minutes`;
    // No resin cost entered: show the page's empty value, not "$0.00", which reads as a real cost.
    estimatedCostEl.textContent = resinCost > 0 ? `$${estimatedCost.toFixed(2)}` : "—";
    clothEmailCostEl.textContent = "Estimated Cost: " + estimatedCostEl.textContent;

    lastCalculatedResults = {
        length, width, units,
        resinType, epoxyMixRatio,
        temp, isFahrenheit,
        layers: Array.from(layers).map(l => l.querySelector(".material-type").value),
        totalAreaSqM: areaSqMeters,
        resinVolumeLiters,
        hardenerVolumeLiters,
        mekpPercentage, mekpCcs, mekpDrops,
        workingTime,
        estimatedCost,
        resultUnit,
        avgClothResinRatio
    };

    displayAffiliateLinks(resinType);

    // ── Analytics: log this calculation (fire-and-forget) ──
    // Guard: only log when user has entered real dimensions (function already returns early for <= 0)
    if (typeof logCalculation === 'function' && length > 0 && width > 0) {
      const CC = window.CC_UNITS;
      const dimUnitMap = { in: CC.IN, ft: CC.FT, cm: CC.CM, m: CC.M };
      const resultVolUnitMap = { gal: CC.GAL, qt: CC.QT, floz: CC.FLOZ, l: CC.L, ml: CC.ML };
      const dimUnit = dimUnitMap[units];
      // tempCForWorkingTime (computed above, used in the working-time
      // formula) is already temp converted to Celsius regardless of
      // resinType -- reused here as temperature's canonical base rather
      // than re-deriving the same conversion a second time.
      const _ccInputs = {
        length:        { value: length, unit: dimUnit },
        width:         { value: width, unit: dimUnit },
        resinType:     resinType,
        epoxyMixRatio: (resinType === 'epoxy') ? epoxyMixRatio : null,
        temperature:   { value: temp, unit: (isFahrenheit ? CC.F : CC.C), base: tempCForWorkingTime, baseUnit: CC.C },
        layers:        Array.from(layers).map(l => l.querySelector('.material-type').value),
        resultSystem:  selectedSystem,
        resultUnit:    resultVolUnitMap[resultUnit]
      };
      const _ccResults = {
        // heroVolumeLiters/totalResinWeightKg are the COMBINED (resin +
        // hardener) numbers for epoxy -- the ones actually shown in the
        // hero/weight boxes (see the comments above where they're
        // computed). resinVolumeLiters/totalResinKg (base-resin-only)
        // are logged separately below, under the "hardener" field, since
        // that's the box that actually displays the base-vs-hardener
        // split for epoxy.
        resinVolume:   { value: heroVolumeLiters, unit: CC.L },
        resinWeight:   { value: totalResinWeightKg, unit: CC.KG },
        hardener:      (resinType === 'epoxy') ? {
          resinVolume:    { value: resinVolumeLiters, unit: CC.L },
          hardenerVolume: { value: hardenerVolumeLiters, unit: CC.L },
          resinWeight:    { value: totalResinKg, unit: CC.KG },
          hardenerWeight: { value: hardenerWeightKg, unit: CC.KG }
        } : null,
        mekpVolume:    (resinType !== 'epoxy') ? { value: mekpCcs, unit: CC.ML } : null,
        workingTime:   { value: workingTime, unit: CC.MIN },
        estimatedCost: { value: estimatedCost, unit: CC.USD }
      };
      logCalculation('clothcalc', _ccInputs, _ccResults);
      // Cached for Print/Email Me to log this settled answer immediately
      // (see calc-tracker.js's logCalculation immediate=true path).
      window._ccLastCalc = { calculator: 'clothcalc', inputs: _ccInputs, results: _ccResults };
    }

    // The email copy carries what the screen and the printed sheet show: the ratio, the working time and, for polyester and
    // vinylester, the catalyst. (The cost basis and the estimates note are listed for it by their own ids.)
    clothEmailRatioEl.textContent = clothResinRatioEl.textContent;
    clothEmailWorkingTimeEl.textContent = "Working Time: " + workingTimeEl.textContent;
    const mekpShown = resinType !== 'epoxy' && !!(mekpPercentageEl.textContent || mekpCcsEl.textContent || mekpDropsEl.textContent);
    clothEmailMekpEl.textContent = mekpShown ? 'MEKP Catalyst: ' + mekpPercentageEl.textContent + ' • ' + mekpCcsEl.textContent + ' • ' + mekpDropsEl.textContent : '';
    clothEmailMekpEl.style.display = mekpShown ? "block" : "none";

    if (typeof ChemCalcPrintLetterhead !== 'undefined') {
      function selectedOptionText(select) {
        if (!select || select.selectedIndex < 0) return '';
        const opt = select.options[select.selectedIndex];
        return opt ? opt.text : '';
      }
      let resinText = selectedOptionText(resinTypeSelect);
      if (resinType === 'epoxy' && epoxyMixRatioSelect) {
        const ratioText = selectedOptionText(epoxyMixRatioSelect);
        if (ratioText) resinText += ' (' + ratioText + ')';
      }
      const dimText = (lengthVal && widthVal)
        ? (lengthVal.trim() + ' x ' + widthVal.trim() + ' ' + selectedOptionText(unitsSelect))
        : '—';
      const tempText = temperatureInput.value
        ? (temperatureInput.value.trim() + (tempUnitLabel ? tempUnitLabel.textContent : ''))
        : '—';
      const catalystText = (resinType === 'epoxy')
        ? clothEmailHardenerEl.textContent
        : ((mekpPercentageEl.textContent || mekpCcsEl.textContent || mekpDropsEl.textContent)
            ? ('MEKP Catalyst: ' + mekpPercentageEl.textContent + ' • ' + mekpCcsEl.textContent + ' • ' + mekpDropsEl.textContent)
            : '');

      const costNote = (costHintEl && costHintEl.style.display !== 'none') ? costHintEl.textContent : '';

      // The estimates note under the on-screen results (#cloth-estimates-note) is read from the page so the printed sheet carries the same words.
      const estimatesNoteEl = document.getElementById('cloth-estimates-note');
      const estimatesNote = estimatesNoteEl ? estimatesNoteEl.textContent.trim() : '';

      ChemCalcPrintLetterhead.render({
        docTitle: 'Fiberglass Cloth Saturation Calculator — Mix Results',
        pageSlug: 'clothcalc',
        recap: [
          { label: 'Dimensions', value: dimText },
          { label: 'Resin Type', value: resinText || '—' },
          { label: 'Temperature', value: tempText }
        ],
        primary: { label: 'Total resin needed', value: resinVolumeEl.textContent || '—', unit: null, sub: clothResinRatioEl.textContent },
        compare: [
          { label: resinWeightLabelEl ? resinWeightLabelEl.textContent : 'Resin Weight', value: resinWeightEl.textContent || '—' },
          { label: 'Working Time', value: workingTimeEl.textContent || '—' },
          { label: 'Estimated Cost', value: estimatedCostEl.textContent || '—' }
        ],
        advisory: catalystText,
        disclaimer: 'Reference only — always confirm cure characteristics against your resin manufacturer’s technical data sheet. Recalculate before every batch; temperature and layer schedule both change resin demand.' + (costNote ? ' ' + costNote : '') + (estimatesNote ? ' ' + estimatesNote : '')
      });
    }
  }

  function setupEventListeners() {
    if (form) form.addEventListener("submit", (e) => e.preventDefault());
    if (addLayerBtn) addLayerBtn.addEventListener("click", handleAddLayer);
    if (layersContainer) layersContainer.addEventListener("click", (event) => {
      if (event.target.classList.contains("remove-layer-btn")) {
        handleRemoveLayer(event);
      }
    });
    // Delegated so it covers layers added later by handleAddLayer() too.
    // Without this, picking a material for an existing layer never
    // recalculates -- the results panel silently keeps showing whatever
    // was last computed (e.g. that layer's just-cloned default material
    // from handleAddLayer(), not the material actually selected).
    if (layersContainer) layersContainer.addEventListener("change", (event) => {
      if (event.target.classList.contains("material-type")) {
        calculateResin();
      }
    });

    const inputs = [lengthInput, widthInput, unitsSelect, resinTypeSelect, epoxyMixRatioSelect, temperatureInput, resinCostInput, resinCostUnitSelect, resultVolumeUnitSelect];
    inputs.forEach(input => {
      if (input) input.addEventListener("change", calculateResin);
    });
    if (lengthInput) lengthInput.addEventListener("input", calculateResin);
    if (widthInput) widthInput.addEventListener("input", calculateResin);
    if (temperatureInput) temperatureInput.addEventListener("input", calculateResin);
    if (resinCostInput) resinCostInput.addEventListener("input", calculateResin);

    if (tempUnitToggle) tempUnitToggle.addEventListener("change", handleTempUnitToggle);
    if (resinTypeSelect) resinTypeSelect.addEventListener("change", () => {
        toggleEpoxyRatioVisibility();
        calculateResin();
    });
    if (resultSystemSelect) resultSystemSelect.addEventListener("change", handleResultSystemChange);
  }

  // Wires the visible °F/°C segmented-pill toggle (.mp-unit-btn) to the
  // real hidden <input id="temp-unit-toggle"> that setupEventListeners()
  // already listens on -- mirrors mekpcalc-ui.js's initTempUnitToggle()
  // pattern exactly. No calculation logic here; handleTempUnitToggle()
  // (unchanged) does all the real work once the "change" event fires.
  function initTempUnitToggle() {
    const hidden = document.getElementById('temp-unit-toggle');
    const buttons = Array.from(document.querySelectorAll('.mp-unit-btn[data-tempunit]'));
    if (!hidden || !buttons.length) return;

    function setTempUnit(unit) {
      hidden.checked = (unit === 'fahrenheit');
      buttons.forEach((btn) => {
        const active = btn.getAttribute('data-tempunit') === unit;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      // clothcalc.js's own "change" listener on #temp-unit-toggle
      // (registered in setupEventListeners()) re-runs handleTempUnitToggle().
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        setTempUnit(btn.getAttribute('data-tempunit'));
      });
    });
  }

  // Wires the visible Metric/Imperial segmented-pill toggle (.mp-unit-btn)
  // to the real hidden <select id="result-system"> that setupEventListeners()
  // already listens on -- mirrors initTempUnitToggle() above exactly.
  //
  // Also keeps the temperature-unit toggle paired with the measurement
  // system (metric<->celsius, imperial<->fahrenheit), same fix as
  // mekpcalc-ui.js's setSystem(). If the temp toggle doesn't already
  // match, convert #temperature's value with the existing
  // celsiusToFahrenheit/fahrenheitToCelsius functions and update the temp
  // toggle's hidden checkbox + button states + label directly, WITHOUT
  // dispatching #temp-unit-toggle's own "change" event -- that would run
  // calculateResin() a second time (once here, once via #result-system's
  // own change below), including a second logCalculation() analytics
  // call. handleResultSystemChange() (unchanged) does the real work once
  // this function's single "change" event on #result-system fires.
  function initResultSystemToggle() {
    const hidden = document.getElementById('result-system');
    const buttons = Array.from(document.querySelectorAll('.mp-unit-btn[data-system]'));
    if (!hidden || !buttons.length) return;

    function setSystem(system) {
      const wantsFahrenheit = (system === 'imperial');
      if (tempUnitToggle && tempUnitToggle.checked !== wantsFahrenheit) {
        const currentTempValue = parseFloat(temperatureInput.value);
        if (!isNaN(currentTempValue)) {
          temperatureInput.value = wantsFahrenheit
            ? celsiusToFahrenheit(currentTempValue).toFixed(1)
            : fahrenheitToCelsius(currentTempValue).toFixed(1);
        }
        tempUnitToggle.checked = wantsFahrenheit;
        isFahrenheit = wantsFahrenheit;
        if (tempUnitLabel) tempUnitLabel.textContent = wantsFahrenheit ? '°F' : '°C';
        const tempButtons = document.querySelectorAll('.mp-unit-btn[data-tempunit]');
        tempButtons.forEach((btn) => {
          const active = btn.getAttribute('data-tempunit') === (wantsFahrenheit ? 'fahrenheit' : 'celsius');
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      }

      hidden.value = system;
      buttons.forEach((btn) => {
        const active = btn.getAttribute('data-system') === system;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      // clothcalc.js's own "change" listener on #result-system
      // (registered in setupEventListeners()) re-runs handleResultSystemChange().
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        setSystem(btn.getAttribute('data-system'));
      });
    });
  }

  function initializeCalculator() {
    setupInitialUnitsAndInputs();
    toggleEpoxyRatioVisibility();
    updateRemoveButtonVisibility();
    setupEventListeners();
    initTempUnitToggle();
    initResultSystemToggle();
    calculateResin();
  }

  initializeCalculator();

  const printButton = document.getElementById("printButton");

  // #printQrCode is not looked up here: print-letterhead.js's render()
  // rebuilds it fresh inside #printLetterhead on every calculateResin()
  // run (the empty-state letterhead included, so it already exists by the
  // time this setup code runs), and that innerHTML rebuild would detach
  // any reference captured here the moment the next calculation runs.
  // The click handler below (already guarded on lastCalculatedResults)
  // does its own fresh lookup instead.
  if (printButton && typeof QRCode !== "undefined") {
    printButton.addEventListener("click", (event) => {
      event.preventDefault();
      if (window._ccLastCalc && typeof logCalculation === 'function') {
        logCalculation(window._ccLastCalc.calculator, window._ccLastCalc.inputs, window._ccLastCalc.results, true);
      }
      if (!lastCalculatedResults) {
          alert("Please perform a calculation first.");
          return;
      }
      if (printTimestampEl) printTimestampEl.textContent = new Date().toLocaleString();
      if (printSystemEl) printSystemEl.textContent = resultSystemSelect.options[resultSystemSelect.selectedIndex].text;
      if (printDimensionsEl) printDimensionsEl.textContent = `${lastCalculatedResults.length} x ${lastCalculatedResults.width} ${unitsSelect.options[unitsSelect.selectedIndex].text}`;
      if (printResinEl) printResinEl.textContent = resinTypeSelect.options[resinTypeSelect.selectedIndex].text + (lastCalculatedResults.resinType === 'epoxy' ? ` (${lastCalculatedResults.epoxyMixRatio})` : '');
      if (printTempEl) printTempEl.textContent = `${lastCalculatedResults.temp}°${lastCalculatedResults.isFahrenheit ? 'F' : 'C'}`;
      
      if (printLayersEl) {
          printLayersEl.innerHTML = "";
          lastCalculatedResults.layers.forEach((layerKey, index) => {
              const materialName = materialData[layerKey] ? materialData[layerKey].name : 'Unknown Material';
              const li = document.createElement("li");
              li.textContent = `Layer ${index + 1}: ${materialName}`;
              printLayersEl.appendChild(li);
          });
      }
      
      const pageUrl = window.location.href;
      const freshQrContainer = document.getElementById("printQrCode");
      if (!freshQrContainer) { console.error("QR code container not found at print time."); return; }
      freshQrContainer.innerHTML = "";
      new QRCode(freshQrContainer, {
        text: pageUrl,
        width: 100,
        height: 100,
        colorDark : "#000000",
        colorLight : "#ffffff",
        correctLevel : QRCode.CorrectLevel.H
      });
      setTimeout(() => {
          window.print();
      }, 250);
    });
  } else {
      if (!printButton) console.error("Print button not found");
      if (typeof QRCode === "undefined") console.error("QRCode library not loaded");
  }
});


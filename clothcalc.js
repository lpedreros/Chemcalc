// clothcalc.js - small values show a dual imperial/metric display instead of zero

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

  // Re-renders the affiliate links for the selected resin type once the affiliate links data has loaded.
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
  const missingEl = document.getElementById("cloth-missing");
  const matTipEl = document.getElementById("cloth-mat-tip");
  const areaCountInput = document.getElementById("area-count");
  const surfaceSelect = document.getElementById("surface");
  const sidesGroup = document.getElementById("sides-group");
  const sidesButtons = Array.from(document.querySelectorAll('.mp-unit-btn[data-sides]'));
  const countedEl = document.getElementById("cloth-counted");
  const splitEl = document.getElementById("cloth-split");
  const splitBoardEl = document.getElementById("split-board");
  const splitClothEl = document.getElementById("split-cloth");
  const clothEmailCountedEl = document.getElementById("clothEmailCounted");
  const clothEmailBoardEl = document.getElementById("clothEmailBoard");
  const clothEmailClothEl = document.getElementById("clothEmailCloth");

  // The tip on telling which mat is in hand, for each unit system.
  const MAT_TIPS = {
    imperial: "Not sure which mat you have? Cut a 12 x 12 inch square and weigh it. Chopped strand mat is named for that weight: 3/4 oz, 1.5 oz or 2 oz.",
    metric: "Not sure which mat you have? Cut a 10 x 10 cm square and weigh it. 450 gsm mat weighs 4.5 grams."
  };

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

  // sr-only, full-labeled-sentence mirrors of the visible result values, for the email copy.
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
  // The starting units are read from the page's own pressed buttons (or the selected option).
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

  // What the laminate goes on, and the resin a bare surface takes in by weight for each side, in kg per m².
  // Coosa or foam board: Gurit, Structural Core Processing Guide, page 12: 100 to 300 g/m² before hand layup; the high end is used.
  // Bare plywood with polyester or vinylester: Fibre Glast, Fundamentals of Composites: "about 3 ounces of resin for each square foot of surface".
  // Bare plywood with epoxy: West System coating table: 2.87 lb for 90 sq ft of porous surface, 156 g/m².
  const foamSoak = 0.3;
  const plywoodSoak = 3 * ozSqFtToKgSqM;
  const surfaceData = {
    cured: { name: "cured fiberglass, gelcoat or a mold", soaks: null },
    foam: { name: "Coosa or foam board", soaks: { polyester: foamSoak, vinylester: foamSoak, epoxy: foamSoak } },
    plywood: { name: "bare plywood", soaks: { polyester: plywoodSoak, vinylester: plywoodSoak, epoxy: 0.156 } }
  };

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
        // every imperial volume (not the "< 0.01 mL" text, not zero) also shows its mL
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

  // On screen: imperial puts the mL on its own line, in a child span that starts with a space. Metric and anything without an mL part is plain text.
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

  // The same mat or cloth in the other unit system: the two lists run in the same order, one to one. No pick stays no pick.
  function sameMaterialIn(key, system) {
    const info = materialData[key];
    if (!info || info.system === system) return key;
    const listOf = (name) => Object.keys(materialData).filter((k) => materialData[k].system === name);
    return listOf(system)[listOf(info.system).indexOf(key)] || "";
  }

  function updateMaterialOptions() {
    if (!resultSystemSelect || !layersContainer) return;
    const targetSystem = resultSystemSelect.value;
    layersContainer.querySelectorAll('.material-type').forEach(select => {
      const picked = sameMaterialIn(select.value, targetSystem);
      Array.from(select.options).forEach(option => {
        const materialInfo = materialData[option.value];
        const isVisible = !option.value || (materialInfo && materialInfo.system === targetSystem);
        option.style.display = isVisible ? '' : 'none';
      });
      select.value = picked;
    });
    if (matTipEl) matTipEl.textContent = MAT_TIPS[targetSystem] || MAT_TIPS.imperial;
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

  // The temperature toggle, read and set the way a unit menu is.
  const tempUnit = {
      get value() { return tempUnitToggle && tempUnitToggle.checked ? "F" : "C"; },
      set value(unit) {
          const fahrenheit = unit === "F";
          if (!tempUnitToggle || tempUnitToggle.checked === fahrenheit) return;
          tempUnitToggle.checked = fahrenheit;
          isFahrenheit = fahrenheit;
          if (tempUnitLabel) tempUnitLabel.textContent = fahrenheit ? '°F' : '°C';
          document.querySelectorAll('.mp-unit-btn[data-tempunit]').forEach((btn) => {
              const active = btn.getAttribute('data-tempunit') === (fahrenheit ? 'fahrenheit' : 'celsius');
              btn.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
      }
  };
  const inTemp = (convert) => (text) => isNaN(parseFloat(text)) ? text : convert(parseFloat(text)).toFixed(1);

  // What a change of system rewrites. The length factors are the square roots of this page's area factors.
  const inToCm = Math.sqrt(unitsToSqMeters.in / unitsToSqMeters.cm);
  const ftToM = Math.sqrt(unitsToSqMeters.ft / unitsToSqMeters.m);
  const sides = {
      metric: { in: ['cm', inToCm], ft: ['m', ftToM] },
      imperial: { cm: ['in', 1 / inToCm], m: ['ft', 1 / ftToM] }
  };
  const keepJob = window.CC_KEEP_JOB([
      { input: lengthInput, unit: unitsSelect, to: sides },
      { input: widthInput, unit: unitsSelect, to: sides },
      { input: resinCostInput, unit: resinCostUnitSelect, to: {
          metric: { gal: ['liter', literToGallon], lb: ['kg', kgToLb] },
          imperial: { liter: ['gal', 1 / literToGallon], kg: ['lb', 1 / kgToLb] } } },
      { unit: resultVolumeUnitSelect, to: {
          metric: { gal: ['l'], qt: ['ml'], floz: ['ml'] },
          imperial: { l: ['gal'], ml: ['floz'] } } },
      { input: temperatureInput, unit: tempUnit, to: {
          metric: { F: ['C', inTemp(fahrenheitToCelsius)] },
          imperial: { C: ['F', inTemp(celsiusToFahrenheit)] } } }
  ]);

  function handleResultSystemChange() {
      currentResultUnitSystem = resultSystemSelect.value;
      keepJob(currentResultUnitSystem, () => {
          populateResultUnitOptions();
          updateInputOptions();
      });
      calculateResin();
  }

  function setupInitialUnitsAndInputs() {
      // Sets the hidden controls and the temperature label to the units read above.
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
          newMaterialSelect.value = "";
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

    // Curated selection: job.keys branches by resinType; cleanupKeys (same for all 3 resin types) are the chemistry-specific post-work solvents.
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
    // Base keys: the catalyst product this calculator computes for polyester and vinylester; epoxy has none.
    const CLOTHCALC_BASE_KEYS_BY_RESIN = {
      polyester: ['mekp_catalyst_8oz_236cc'],
      vinylester: ['mekp_catalyst_8oz_236cc'],
      epoxy: []
    };
    // Material buckets shown; fairing compound is not part of this calculator's selection.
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

  // Epoxy-only hardener product advisory (fast-cure vs. slow-cure, by temperature). Informational text only.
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

  // Ambient-temperature advisory, resin-dependent: polyester/vinylester and epoxy each have their own breakpoints and copy.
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

    // Polyester / vinylester bands.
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

  // The number of boards or spots: a whole number from 1, or null for anything else in the field.
  function areaCount() {
    const raw = areaCountInput.value.trim();
    return /^\d+$/.test(raw) && Number(raw) >= 1 ? Number(raw) : null;
  }

  // The number of board sides pressed in the toggle.
  function soakedSides() {
    const pressed = sidesButtons.find((b) => b.getAttribute('aria-pressed') === 'true');
    return pressed ? Number(pressed.getAttribute('data-sides')) : 1;
  }

  // The line naming what is still to be picked or entered before there is an answer, or "" when nothing is.
  function missingLine(layerKeys, surface, count) {
    const picks = [];
    const unpicked = layerKeys.map((key, i) => (materialData[key] ? 0 : i + 1)).filter(Boolean);
    if (unpicked.length === 1) {
      picks.push(`the mat for Layer ${unpicked[0]}`);
    } else if (unpicked.length) {
      picks.push(`the mat for Layers ${unpicked.slice(0, -1).join(", ")} and ${unpicked[unpicked.length - 1]},`);
    }
    if (!surfaceData[surface]) picks.push("what you’re laying it on");
    const asks = [];
    if (picks.length) asks.push(`pick ${picks.join(" and ").replace(/,$/, "")}`);
    if (count === null) asks.push("enter how many boards or spots as a whole number");
    if (!asks.length) return "";
    const line = asks.join(", and ");
    return `${line.charAt(0).toUpperCase()}${line.slice(1)} to see your answer.`;
  }

  // Names what was entered: the boards or spots and their size, the layers in order, what they go on, and the pieces in all.
  function countedSentence(count, size, layerKeys, surface, sides) {
    const runs = [];
    layerKeys.forEach((key) => {
      const last = runs[runs.length - 1];
      if (last && last.key === key) last.n += 1;
      else runs.push({ key: key, n: 1 });
    });
    const layerText = runs.map((run) => `${run.n} ${run.n === 1 ? "layer" : "layers"} of ${materialData[run.key].name}`).join(", then ");
    const soaked = surfaceData[surface].soaks ? `, ${sides === 2 ? "both sides" : "one side"} soaked` : "";
    const pieces = count * layerKeys.length;
    return `For ${count} ${count === 1 ? "board or spot" : "boards or spots"} of ${size}: ${layerText} on ${surfaceData[surface].name}${soaked}.` +
      ` That is ${pieces} ${pieces === 1 ? "piece" : "pieces"} this size in all.`;
  }

  // One part of the total in its box, with its own catalyst or hardener under it. Returns the same as one line of text.
  function setSplitPart(el, name, liters, extra, resultUnit, system) {
    setVolumeText(el, liters, resultUnit, system);
    const sub = document.createElement("span");
    sub.className = "mp-compare-value-sub";
    sub.textContent = extra;
    el.appendChild(sub);
    return `${name}: ${formatDisplayVolume(liters, resultUnit, system)}, ${extra}`;
  }

  // Shows that line where the answer goes, and leaves no amount on screen, in print, in the email or in the queued log.
  function showMissing(line) {
    missingEl.textContent = line;
    resultsSection.classList.add("is-waiting");
    resultsSection.style.display = "block";
    if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
    lastCalculatedResults = null;
    window._ccLastCalc = null;
    if (typeof cancelCalculation === 'function') cancelCalculation();
    renderEmptyPrintLetterhead(line);
  }

  // Dashed-placeholder print letterhead for the paths with no answer (blank/invalid length or width, something not picked, missing resin info).
  function renderEmptyPrintLetterhead(line) {
    if (typeof ChemCalcPrintLetterhead === 'undefined') return;
    ChemCalcPrintLetterhead.render({
      docTitle: 'Fiberglass Cloth Saturation Calculator — Mix Results',
      pageSlug: 'clothcalc',
      recap: [
        { label: 'Dimensions', value: '—' },
        { label: 'Resin Type', value: '—' },
        { label: 'Temperature', value: '—' }
      ],
      primary: { label: 'Total resin needed', value: '—', unit: null, sub: line || null },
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
    // The sides are asked only for a surface that soaks.
    sidesGroup.style.display = (surfaceData[surfaceSelect.value] && surfaceData[surfaceSelect.value].soaks) ? "" : "none";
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

    const oneAreaSqMeters = length * width * (unitsToSqMeters[units] || 0);
    if (oneAreaSqMeters <= 0) {
        resultsSection.style.display = "none";
        if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
        lastCalculatedResults = null;
        renderEmptyPrintLetterhead();
        return;
    }

    let totalResinKg = 0;
    let totalClothWeightKg = 0;
    const layers = layersContainer.querySelectorAll(".layer");

    const count = areaCount();
    const surface = surfaceSelect.value;
    const missing = missingLine(Array.from(layers).map(l => l.querySelector(".material-type").value), surface, count);
    if (missing) {
      showMissing(missing);
      return;
    }

    // Everything from here on is for all the boards or spots together.
    const areaSqMeters = oneAreaSqMeters * count;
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

    // The cloth ratios and the board soak figures give the weight of resin for polyester and vinylester, and the weight of the
    // mix, resin and hardener together, for epoxy. resinShare is the resin's part of that weight at the picked mix ratio.
    let resinShare = 1;
    if (resinType === "epoxy") {
      const isWeightRatio = /w$/i.test(epoxyMixRatio.trim());
      const ratioParts = epoxyMixRatio.replace(/[^0-9:]/g, '').split(":").map(Number);
      if (ratioParts.length === 2 && ratioParts[0] > 0 && ratioParts[1] > 0) {
        const resinByWeight = isWeightRatio ? ratioParts[0] : ratioParts[0] * resinInfo.density;
        const hardenerByWeight = isWeightRatio ? ratioParts[1] : ratioParts[1] * approxEpoxyHardenerDensity;
        resinShare = resinByWeight / (resinByWeight + hardenerByWeight);
      }
    }

    // What the bare board takes in joins what the cloth takes, on the same area for each soaked side.
    const soaks = surfaceData[surface].soaks;
    const sides = soaks ? soakedSides() : 0;
    const clothMixKg = totalResinKg;
    const boardMixKg = soaks ? soaks[resinType] * areaSqMeters * sides : 0;
    const mixKg = clothMixKg + boardMixKg;
    const clothResinKg = clothMixKg * resinShare;
    const boardResinKg = boardMixKg * resinShare;
    totalResinKg = mixKg * resinShare;

    const resinVolumeLiters = totalResinKg / resinInfo.density;
    const hardenerWeightKg = mixKg - totalResinKg;
    const hardenerVolumeLiters = hardenerWeightKg / approxEpoxyHardenerDensity;
    let mekpPercentage = 0;
    let mekpCcs = 0;
    let mekpDrops = 0;

    if (resinType === "epoxy") {
      mekpResultsContainer.style.display = "none";
    } else { // Polyester or Vinylester
      const tempC = isFahrenheit ? fahrenheitToCelsius(temp) : temp;
      // MEKP-% comes from the standalone MEKP calculator's curve (mekp-curve.js); NaN falls back to the coldest tier (3.0%).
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
      // $/lb -> $/kg multiplies by kgToLb ($10/lb * 2.20462 lb/kg = $22.05/kg).
      else if (resinCostUnit === "lb") costPerLiter = (resinCost * kgToLb) * resinInfo.density;
      estimatedCost = (resinVolumeLiters + hardenerVolumeLiters) * costPerLiter;
    }
    if (costHintEl) {
      costHintEl.textContent = (resinType === "epoxy")
        ? "Estimated cost includes hardener, priced at your entered resin cost per unit."
        : "Estimated cost covers resin only — MEKP catalyst isn't included.";
      costHintEl.style.display = (resinCost > 0) ? "block" : "none";
    }

    resultsSection.classList.remove("is-waiting");
    resultsSection.style.display = "block";
    totalAreaEl.textContent = `${areaSqMeters.toFixed(2)} m² / ${(areaSqMeters * sqMeterToSqFeet).toFixed(2)} ft²`;
    clothResinRatioEl.textContent = `Average Cloth to Resin Ratio: 1:${avgClothResinRatio.toFixed(2)} by weight` +
      (resinType === "epoxy" ? ", resin and hardener together" : "");

    const selectedSystem = resultSystemSelect.value;

    let weightDisplayUnit;
    if (selectedSystem === "imperial") {
        weightDisplayUnit = (resultUnit === "gal" || resultUnit === "qt") ? "lbs" : "oz";
    } else { // metric
        weightDisplayUnit = (resultUnit === "l") ? "kg" : "g";
    }

    // "Total Resin Needed" hero: epoxy shows the combined resin+hardener volume; polyester/vinylester show base resin only.
    const heroVolumeLiters = (resinType === "epoxy") ? (resinVolumeLiters + hardenerVolumeLiters) : resinVolumeLiters;
    // The two parts of that total, each with its own share of the hardener.
    const heroPerResin = resinVolumeLiters > 0 ? heroVolumeLiters / resinVolumeLiters : 1;
    const boardHeroLiters = (boardResinKg / resinInfo.density) * heroPerResin;
    const clothHeroLiters = (clothResinKg / resinInfo.density) * heroPerResin;
    setVolumeText(resinVolumeEl, heroVolumeLiters, resultUnit, selectedSystem);
    clothEmailVolumeEl.textContent = "Total resin needed: " + formatDisplayVolume(heroVolumeLiters, resultUnit, selectedSystem);

    // Right under the total: what was counted and, where a board soaks, the two pots that make up the total.
    const sentence = countedSentence(count, `${lengthVal.trim()} x ${widthVal.trim()} ${units}`,
      Array.from(layers).map(l => l.querySelector(".material-type").value), surface, sides);
    countedEl.textContent = sentence;
    clothEmailCountedEl.textContent = sentence;

    // Under each pot: its MEKP, or for epoxy its resin and hardener.
    const potExtra = (resinKg, potLiters) => {
      const resinLiters = resinKg / resinInfo.density;
      if (resinType !== "epoxy") return `MEKP ${(resinLiters * 1000 * (mekpPercentage / 100) * resinInfo.density / mekpDensity).toFixed(1)} mL`;
      return `resin ${volumeParts(resinLiters, resultUnit, selectedSystem).primary} : hardener ${volumeParts(potLiters - resinLiters, resultUnit, selectedSystem).primary}`;
    };
    const splitLines = soaks ? [
      setSplitPart(splitBoardEl, "Board soak", boardHeroLiters, potExtra(boardResinKg, boardHeroLiters), resultUnit, selectedSystem),
      setSplitPart(splitClothEl, "Mat and cloth", clothHeroLiters, potExtra(clothResinKg, clothHeroLiters), resultUnit, selectedSystem)
    ] : [];
    splitEl.style.display = soaks ? "" : "none";
    [clothEmailBoardEl, clothEmailClothEl].forEach((el, i) => {
      el.textContent = splitLines[i] || "";
      el.style.display = soaks ? "block" : "none";
    });

    // Resin Weight box: epoxy shows the combined weight labelled "Total Resin Weight"; polyester/vinylester show the base resin weight labelled "Resin Weight".
    const totalResinWeightKg = (resinType === "epoxy") ? (totalResinKg + hardenerWeightKg) : totalResinKg;
    if (resinWeightLabelEl) resinWeightLabelEl.textContent = (resinType === "epoxy") ? "Total Resin Weight" : "Resin Weight";
    resinWeightEl.textContent = formatDisplayWeight(totalResinWeightKg, weightDisplayUnit, selectedSystem);
    clothEmailWeightEl.textContent = (resinWeightLabelEl ? resinWeightLabelEl.textContent : "Resin Weight") + ": " + resinWeightEl.textContent;

    // Hardener/Catalyst box: shown for epoxy only, hidden entirely for polyester/vinylester.
    const hardenerBoxEl = hardenerAmountEl.closest('.mp-compare-box');
    if (resinType === "epoxy") {
      if (hardenerBoxEl) hardenerBoxEl.style.display = "";
      // Ratio label from the mix-ratio key, e.g. "3:1v" -> "3:1", "100:45w" -> "100:45".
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
        // Imperial: volumes, then the weights line, then one more line with the two mL amounts.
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

    // Estimated Cost spans both grid columns (.mp-compare-box-wide) only when Hardener/Catalyst is shown (epoxy).
    const estimatedCostBoxEl = estimatedCostEl.closest('.mp-compare-box');
    if (estimatedCostBoxEl) {
      estimatedCostBoxEl.classList.toggle('mp-compare-box-wide', resinType === "epoxy");
    }

    mekpPercentageEl.textContent = `${mekpPercentage.toFixed(1)}%`;
    mekpCcsEl.textContent = `${mekpCcs.toFixed(1)} mL`;
    mekpDropsEl.textContent = `${mekpDrops.toFixed(0)} drops`;
    workingTimeEl.textContent = `~${workingTime.toFixed(0)} minutes`;
    // No resin cost entered: show the page's empty value instead of "$0.00".
    estimatedCostEl.textContent = resinCost > 0 ? `$${estimatedCost.toFixed(2)}` : "—";
    clothEmailCostEl.textContent = "Estimated Cost: " + estimatedCostEl.textContent;

    lastCalculatedResults = {
        length, width, units,
        resinType, epoxyMixRatio,
        temp, isFahrenheit,
        layers: Array.from(layers).map(l => l.querySelector(".material-type").value),
        areas: count,
        surface,
        sides,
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
    // Only logs when real dimensions are entered.
    if (typeof logCalculation === 'function' && length > 0 && width > 0) {
      const CC = window.CC_UNITS;
      const dimUnitMap = { in: CC.IN, ft: CC.FT, cm: CC.CM, m: CC.M };
      const resultVolUnitMap = { gal: CC.GAL, qt: CC.QT, floz: CC.FLOZ, l: CC.L, ml: CC.ML };
      const dimUnit = dimUnitMap[units];
      // Temperature in Celsius (computed above for the working-time formula), whatever the resin type.
      const _ccInputs = {
        length:        { value: length, unit: dimUnit },
        width:         { value: width, unit: dimUnit },
        resinType:     resinType,
        epoxyMixRatio: (resinType === 'epoxy') ? epoxyMixRatio : null,
        temperature:   { value: temp, unit: (isFahrenheit ? CC.F : CC.C), base: tempCForWorkingTime, baseUnit: CC.C },
        layers:        Array.from(layers).map(l => l.querySelector('.material-type').value),
        areas:         count,
        surface:       surface,
        sides:         soaks ? sides : null,
        resultSystem:  selectedSystem,
        resultUnit:    resultVolUnitMap[resultUnit]
      };
      const _ccResults = {
        // Epoxy: the combined (resin + hardener) amounts shown in the hero/weight boxes; the base-resin-only amounts are logged under the "hardener" field.
        resinVolume:   { value: heroVolumeLiters, unit: CC.L },
        resinWeight:   { value: totalResinWeightKg, unit: CC.KG },
        // The two parts of resinVolume; boardSoak is null where nothing soaks in.
        boardSoak:     soaks ? { value: boardHeroLiters, unit: CC.L } : null,
        matAndCloth:   { value: clothHeroLiters, unit: CC.L },
        hardener:     (resinType === 'epoxy') ? {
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
      // Cached for Print/Email Me.
      window._ccLastCalc = { calculator: 'clothcalc', inputs: _ccInputs, results: _ccResults };
    }

    // The email copy carries what the screen and the printed sheet show: the ratio, the working time and, for polyester and
    // vinylester, the catalyst.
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
        primary: { label: 'Total resin needed', value: resinVolumeEl.textContent || '—', unit: null, lines: [sentence].concat(splitLines), sub: clothResinRatioEl.textContent },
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
    // Delegated: a change of any layer's material recalculates, for layers added later too.
    if (layersContainer) layersContainer.addEventListener("change", (event) => {
      if (event.target.classList.contains("material-type")) {
        calculateResin();
      }
    });

    const inputs = [lengthInput, widthInput, unitsSelect, resinTypeSelect, epoxyMixRatioSelect, temperatureInput, resinCostInput, resinCostUnitSelect, resultVolumeUnitSelect, areaCountInput, surfaceSelect];
    inputs.forEach(input => {
      if (input) input.addEventListener("change", calculateResin);
    });
    areaCountInput.addEventListener("input", calculateResin);
    sidesButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        sidesButtons.forEach((b) => b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'));
        calculateResin();
      });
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

  // Wires the visible °F/°C segmented-pill toggle (.mp-unit-btn) to the hidden <input id="temp-unit-toggle"> and dispatches its "change" event.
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
      // The hidden toggle's "change" event re-runs handleTempUnitToggle().
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.getAttribute('aria-pressed') === 'true') return;
        setTempUnit(btn.getAttribute('data-tempunit'));
      });
    });
  }

  // Wires the visible Metric/Imperial segmented-pill toggle (.mp-unit-btn) to the hidden <select id="result-system">.
  function initResultSystemToggle() {
    const hidden = document.getElementById('result-system');
    const buttons = Array.from(document.querySelectorAll('.mp-unit-btn[data-system]'));
    if (!hidden || !buttons.length) return;

    function setSystem(system) {
      hidden.value = system;
      buttons.forEach((btn) => {
        const active = btn.getAttribute('data-system') === system;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      // The hidden select's "change" event re-runs handleResultSystemChange().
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

  // #printQrCode is not looked up here; the click handler below looks it up fresh.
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


/* epifanesScript.js */

document.addEventListener("DOMContentLoaded", () => {
  const totalVolumeInput = document.getElementById("totalVolume");
  const volumeUnitSelect = document.getElementById("volumeUnit");
  const productSelect = document.getElementById("epifanesProduct");
  const methodSelect = document.getElementById("epifanesMethod");
  const methodButtons = Array.prototype.slice.call(document.querySelectorAll('.mp-unit-btn[data-method]'));
  // Area-mode controls (input mode toggle, area box + unit, waste slider)
  const inputModeSelect = document.getElementById("epifanesInputMode");
  const inputModeButtons = Array.prototype.slice.call(document.querySelectorAll('.mp-unit-btn[data-input-mode]'));
  const volumeRowEl = document.getElementById("epifanesVolumeRow");
  const areaRowEl = document.getElementById("epifanesAreaRow");
  const areaInput = document.getElementById("epifanesArea");
  const areaUnitSelect = document.getElementById("epifanesAreaUnit");
  const wasteRowEl = document.getElementById("epifanesWasteRow");
  const wasteSlider = document.getElementById("epifanesWaste");
  const wasteValueEl = document.getElementById("epifanesWasteValue");
  const resultTotalBoxEl = document.getElementById("resultTotalBox");
  const resultTotalDisplay = document.getElementById("resultTotal");
  const coverageNoteEl = document.getElementById("epifanesCoverageNote");
  const emailAreaEl = document.getElementById("epifanesEmailArea");
  const emailWasteEl = document.getElementById("epifanesEmailWaste");
  const emailTotalEl = document.getElementById("epifanesEmailTotal");
  const emailCoverageEl = document.getElementById("epifanesEmailCoverage");
  const resultBaseLabelEl = document.getElementById("resultBaseLabel");
  const resultBaseDisplay = document.getElementById("resultBase");
  const resultHardenerLabelEl = document.getElementById("resultHardenerLabel");
  const resultHardenerDisplay = document.getElementById("resultHardener");
  const resultThinnerLabelEl = document.getElementById("resultThinnerLabel");
  const resultThinnerDisplay = document.getElementById("resultThinner");
  const emailBaseEl = document.getElementById("epifanesEmailBase");
  const emailHardenerEl = document.getElementById("epifanesEmailHardener");
  const emailThinnerEl = document.getElementById("epifanesEmailThinner");
  const noteSpeedcoatEl = document.getElementById("epifanesNoteSpeedcoat");
  const noteSprayGuidanceEl = document.getElementById("epifanesNoteSprayGuidance");
  const affiliateLinksList = document.getElementById("affiliateLinksList");
  const affiliateLinksContainer = document.getElementById("affiliateLinksContainer");

  // Check if essential elements exist. Thinner label/value, the sr-only
  // email mirrors, the two product/method notes and the method toggle
  // buttons are checked where they are used.
  if (!totalVolumeInput || !volumeUnitSelect || !productSelect || !methodSelect ||
      !resultBaseLabelEl || !resultBaseDisplay || !resultHardenerLabelEl || !resultHardenerDisplay ||
      !inputModeSelect || !areaInput || !areaUnitSelect || !wasteSlider || !wasteValueEl ||
      !volumeRowEl || !areaRowEl || !wasteRowEl || !resultTotalBoxEl || !resultTotalDisplay || !coverageNoteEl ||
      !affiliateLinksList || !affiliateLinksContainer) {
    console.error("One or more essential DOM elements for the Epifanes calculator are missing. Functionality may be impaired.");
    if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
    return;
  }

  // Re-renders the affiliate links once affiliate_links.js's Supabase fetch
  // completes.
  window.addEventListener('affiliateLinksReady', () => {
    displayAffiliateLinks();
  }, { once: true });

  const toCcs = {
    ccs: 1,
    ounces: 29.5735,
    liters: 1000,
    quarts: 946.353,
    gallons: 3785.41,
  };

  const fromCcs = {
    ccs: 1,
    ounces: 1 / 29.5735,
    liters: 1 / 1000,
    quarts: 1 / 946.353,
    gallons: 1 / 3785.41,
  };

  // Human-readable unit labels for display/email only. The toCcs/fromCcs
  // keys are the lookup keys and analytics unit codes; "ounces" is fluid
  // ounces (fl oz).
  const unitLabels = {
    ccs: "mL (cc)",
    ounces: "fl oz",
    liters: "Liters",
    quarts: "Quarts",
    gallons: "Gallons"
  };

  // Weight units (the typed amount only). The split is 2 parts A : 1 part B by weight, so no density
  // is used. toG is for the analytics base figure; the pound and ounce factors are the site's shared ones.
  const KG_TO_LB = window.CC_CONVERT.KG_TO_LB;
  const LB_TO_OZ = window.CC_CONVERT.LB_TO_OZ;
  const weightUnits = {
    grams:     { label: "g",     digits: 1, toG: 1,                            code: "G" },
    kilograms: { label: "kg",    digits: 3, toG: 1000,                         code: "KG" },
    ozwt:      { label: "oz wt", digits: 2, toG: 1000 / (KG_TO_LB * LB_TO_OZ), code: "OZ" },
    pounds:    { label: "lb",    digits: 3, toG: 1000 / KG_TO_LB,              code: "LB" }
  };
  // Area mode uses volume units; this is the volume unit each weight unit falls back to.
  const volumeForWeight = { grams: "ccs", kilograms: "liters", ozwt: "ounces", pounds: "quarts" };
  let unitBeforeArea = null;
  const scaleBoxEl = document.getElementById("epifanesScaleBox");
  const scaleNoteEl = document.getElementById("epifanesScaleNote");
  const emailScaleEl = document.getElementById("epifanesEmailScale");
  const kitNoteEl = document.getElementById("epifanesKitNote");
  const amountLabelEl = document.querySelector('label[for="totalVolume"]');
  let lastScaleText = "";

  function syncUnitChoices(isArea) {
    Array.prototype.forEach.call(volumeUnitSelect.options, (o) => { if (weightUnits[o.value]) o.disabled = isArea; });
    if (isArea && weightUnits[volumeUnitSelect.value]) {
      unitBeforeArea = volumeUnitSelect.value;
      volumeUnitSelect.value = volumeForWeight[unitBeforeArea];
    } else if (!isArea && unitBeforeArea) {
      volumeUnitSelect.value = unitBeforeArea;
      unitBeforeArea = null;
    }
  }

  // "On a scale" line for a volume result: the same A and B as weights, from the densities below. Grams for metric volume
  // units, ounces by weight for US ones.
  function scaleLine(productType, baseCcs, hardenerCcs, unit) {
    const d = componentDensities[productType];
    if (!d) return "";
    const metric = unit === "ccs" || unit === "liters";
    const show = (grams) => {
      const value = metric ? grams : grams / 1000 * KG_TO_LB * LB_TO_OZ;
      const digits = metric ? 1 : 2;
      return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + (metric ? " g" : " oz wt");
    };
    const text = "On a scale: A " + show(baseCcs * d.A) + ", B " + show(hardenerCcs * d.B);
    return colourProducts.indexOf(productType) === -1 ? text + "."
      : text + " (approximate: colour changes the weight (1.10–1.30 g/cm³)). Weighing is recommended for colour products.";
  }

  function setScale(text) {
    lastScaleText = text;
    if (scaleNoteEl) scaleNoteEl.textContent = text;
    if (scaleBoxEl) scaleBoxEl.style.display = text ? "" : "none";
    if (emailScaleEl) { emailScaleEl.textContent = text; emailScaleEl.style.display = text ? "" : "none"; }
  }

  // Component densities in g/cm3 at 20 C (68 F), used to turn the mix
  // ratio (2 parts A : 1 part B BY WEIGHT) into a volume split.
  const componentDensities = {
    en009: { A: 1.07,  B: 1.05165 },
    en010: { A: 1.07,  B: 1.05165 },
    en012: { A: 1.042, B: 1.05 },
    en013: { A: 1.042, B: 1.05 },
    en105: { A: 1.05,  B: 1.05165 },
    en110: { A: 1.25,  B: 1.05 }
  };
  let warnedMissingDensity = false;
  // Coverage-note sentences of the last area-mode result; the print recap
  // joins them with a space, like the email mirror.
  let lastCoverageParts = [];

  // ── Area mode: coverage and coats per product ──────────────────────
  // perLiter / perKg: theoretical coverage in ft2 per liter or per kg of
  // mixed A + B before thinning; perKg is converted to per liter with the
  // mixed density (kg per liter = g/cm3) = 3 / (2 / densityA + 1 / densityB).
  // coats: number of coats. mil: dry film thickness the coverage is quoted
  // at. totalMil, where present, is the total dry film thickness; the amount
  // is then scaled by totalMil / mil instead of using coats. No real-world
  // loss is built in.
  const coverageData = {
    en009: { perKg: 130,     coats: 3, mil: 1 },
    en010: { perLiter: 150,  coats: 2, mil: 1.5 },
    en012: { perLiter: 160,  coats: 3, mil: 1.5 },
    en013: { perLiter: 160,  coats: 3, mil: 1.5 },
    en105: { perLiter: 150,  coats: 3, mil: 1.5, totalMil: 4 },
    en110: { perKg: 130,     coats: 3, mil: 1,   totalMil: 3.5 }
  };

  // ft2 per m2.
  const areaToFt2 = { ft2: 1, m2: 10.7639 };
  const areaUnitLabels = { ft2: "ft²", m2: "m²" };

  // Mixed density of A + B in kg per liter, for a 2:1 mix BY WEIGHT.
  function mixedDensity(productType) {
    const d = componentDensities[productType];
    return d ? 3 / (2 / d.A + 1 / d.B) : null;
  }

  // Coverage in ft2 per liter of mixed product, or null if the product is unknown.
  function coveragePerLiter(productType) {
    const c = coverageData[productType];
    if (!c) return null;
    if (c.perLiter) return c.perLiter;
    const dens = mixedDensity(productType);
    return dens ? c.perKg * dens : null;
  }

  // Standard line supports Brush/Roll and Spray; PU Speedcoat is
  // spray-only. Colour products (both lines) get
  // the "(colour)" result label instead of "(clear)".
  const speedcoatProducts = ['en012', 'en013', 'en110'];
  const colourProducts = ['en105', 'en110'];

  function selectedOptionText(select) {
    if (!select || select.selectedIndex < 0) return '';
    const opt = select.options[select.selectedIndex];
    return opt ? opt.text : '';
  }

  function renderPrintLetterhead(productType, methodType, baseLabel, hardenerLabel) {
    if (typeof ChemCalcPrintLetterhead === 'undefined') return;
    const isArea = inputModeSelect.value === 'area';
    const v = (totalVolumeInput.value || '').trim();
    const amountText = v ? (v + ' ' + selectedOptionText(volumeUnitSelect)) : '—';
    const av = (areaInput.value || '').trim();
    const areaText = av ? (av + ' ' + (areaUnitLabels[areaUnitSelect.value] || '')) : '—';
    // Area mode swaps the Amount row for Area + Waste rows and adds the
    // Total Mixed Volume row and the coverage note.
    const recap = [
      { label: 'Product', value: selectedOptionText(productSelect) || '—' },
      { label: 'Method', value: selectedOptionText(methodSelect) || '—' }
    ];
    if (isArea) {
      recap.push({ label: 'Area to cover', value: areaText });
      recap.push({ label: 'Waste allowance', value: wasteSlider.value + '%' });
    } else {
      recap.push({ label: 'Amount', value: amountText });
    }
    const compare = [];
    if (isArea) compare.push({ label: 'Total Mixed Volume (A + B)', value: resultTotalDisplay.textContent });
    compare.push({ label: resultHardenerLabelEl.textContent, value: resultHardenerDisplay.textContent });
    compare.push({ label: resultThinnerLabelEl ? resultThinnerLabelEl.textContent : 'Thinning', value: resultThinnerDisplay ? resultThinnerDisplay.textContent : '—' });
    ChemCalcPrintLetterhead.render({
      docTitle: 'Epifanes Clear Varnish / Topside Paint — Mix Results',
      pageSlug: 'epifanespoly',
      recap: recap,
      primary: { label: resultBaseLabelEl.textContent, value: resultBaseDisplay.textContent, unit: null, sub: null },
      compare: compare,
      advisory: isArea ? lastCoverageParts.join(' ') : '',
      disclaimer: 'Reference only — always confirm mix ratios against Epifanes’ technical data sheet.'
    });
    // The scale weights and the whole-kit note go on the sheet too, one line each under the coverage line.
    let after = document.querySelector('#printLetterhead .print-lh-advisory');
    [lastScaleText, kitNoteEl ? kitNoteEl.textContent : ''].filter(Boolean).forEach((text) => {
      if (!after) return;
      const line = document.createElement('p');
      line.className = 'print-lh-advisory';
      line.textContent = text;
      after.parentNode.insertBefore(line, after.nextSibling);
      after = line;
    });
  }

  function formatNumber(number) {
    if (isNaN(number) || number === null) {
        return "--";
    }
    const unit = volumeUnitSelect.value;
    let fractionDigits = 2;
    if (unit === "ounces" || unit === "ccs") {
        fractionDigits = 1;
    }
    return number.toLocaleString("en-US", {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
  }

  function displayAffiliateLinks() {
    if (typeof affiliateLinksData === "undefined") {
      console.error("Affiliate links data (affiliateLinksData) not found. Ensure affiliate_links.js is loaded correctly before this script.");
      if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
      return;
    }

    // draws nothing while the list is empty
    if (Object.keys(affiliateLinksData).length === 0) {
      affiliateLinksList.innerHTML = "";
      affiliateLinksContainer.style.display = "none";
      return;
    }

    affiliateLinksList.innerHTML = "";
    const linksToShowKeys = new Set();

    linksToShowKeys.add("latex_gloves");
    linksToShowKeys.add("mixing_sticks_reusable");
    linksToShowKeys.add("disposable_paper_cups_125pack");
    linksToShowKeys.add("foam_rollers_6inch_20pack");
    linksToShowKeys.add("chip_brushes_2inch_36pack");
    linksToShowKeys.add("blue_tape_1inch_6pack");
    linksToShowKeys.add("rags");
    linksToShowKeys.add("3m_full_face_respirator_medium_model_6800_filter_kit_linked_below");
    linksToShowKeys.add("denatured_alcohol_1gallon");

    let hasDisplayedLinks = false;
    linksToShowKeys.forEach((key) => {
      const linkData = affiliateLinksData[key];
      if (linkData && linkData.url && linkData.name) {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.href = linkData.url;
        a.textContent = linkData.name;
        a.target = "_blank";
        a.rel = "noopener noreferrer sponsored";
        li.appendChild(a);
        affiliateLinksList.appendChild(li);
        hasDisplayedLinks = true;
      } else {
          console.warn(`Affiliate link key "${key}" not found in affiliateLinksData or data is incomplete.`);
      }
    });

    // The whole Related Products block shows only when at least one real link renders (and returns when the data arrives later).
    if (!hasDisplayedLinks) affiliateLinksList.innerHTML = "";
    affiliateLinksContainer.style.display = hasDisplayedLinks ? "block" : "none";
  }

  // ── Application Method toggle ───────────────────────────────────────
  // The hidden select epifanesMethod is the source of truth; the visible
  // buttons mirror it.
  function syncMethodButtons() {
    if (!methodButtons.length) return;
    const brushOption = methodSelect.querySelector('option[value="brush"]');
    const brushDisabled = !!(brushOption && brushOption.disabled);
    methodButtons.forEach((btn) => {
      const value = btn.getAttribute('data-method');
      btn.setAttribute('aria-pressed', value === methodSelect.value ? 'true' : 'false');
      if (value === 'brush') {
        btn.disabled = brushDisabled;
        btn.setAttribute('aria-disabled', brushDisabled ? 'true' : 'false');
      }
    });
  }

  methodButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const value = btn.getAttribute('data-method');
      if (btn.disabled || methodSelect.value === value) return;
      methodSelect.value = value;
      // The change listener below re-runs calculateEpifanes().
      methodSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });

  // ── Thinner advisory (product + method aware, NOT computed) ─────────
  function thinnerAdvisory(productType, methodType) {
    if (speedcoatProducts.indexOf(productType) !== -1) {
      return "Thin 15-20%. Use Epifanes PU Speedcoat Spraythinner - a different product from the standard line's spray thinner.";
    }
    if (methodType === 'spray') {
      return "Thin 15-20%. Use Epifanes Poly-urethane Spray Thinner. Note: Epifanes recommends the PU Speedcoat version of this product for spray application.";
    }
    return "Thin 0-15% depending on coat and substrate - see the TDS. Use Epifanes Poly-urethane Brush Thinner or Epifanes PU Slow Reducer.";
  }

  function setThinnerAdvisory(productType, methodType) {
    const label = "Thinning";
    const text = thinnerAdvisory(productType, methodType);
    if (resultThinnerLabelEl) resultThinnerLabelEl.textContent = label;
    if (resultThinnerDisplay) resultThinnerDisplay.textContent = text;
    if (emailThinnerEl) emailThinnerEl.textContent = label + ": " + text;
  }

  // Writes the label and value spans of .mp-compare-box, plus the sr-only
  // "Label: value" email mirrors.
  // baseNote/hardenerNote (optional) are the " (y mL)" parts: on screen they sit on their own line in a child span (which starts with a
  // space, so the element's textContent -- what the print recap reads -- is the one-line "x (y mL)"); the email mirrors get the same one line.
  function showValue(el, value, note) {
    el.textContent = value;
    if (note) {
      const sub = document.createElement("span");
      sub.className = "mp-compare-value-sub";
      sub.textContent = note;
      el.appendChild(sub);
    }
  }

  function setResults(baseLabel, baseValue, hardenerLabel, hardenerValue, baseNote = "", hardenerNote = "") {
    resultBaseLabelEl.textContent = baseLabel;
    showValue(resultBaseDisplay, baseValue, baseNote);
    resultHardenerLabelEl.textContent = hardenerLabel;
    showValue(resultHardenerDisplay, hardenerValue, hardenerNote);
    if (emailBaseEl) emailBaseEl.textContent = baseLabel + ": " + baseValue + baseNote;
    if (emailHardenerEl) emailHardenerEl.textContent = hardenerLabel + ": " + hardenerValue + hardenerNote;
  }

  // ── Input mode (Total volume / Area to cover) ───────────────────────
  // The hidden select #epifanesInputMode is the source of truth, the buttons mirror it.
  function syncInputModeUI() {
    const isArea = inputModeSelect.value === 'area';
    inputModeButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-input-mode') === inputModeSelect.value ? 'true' : 'false');
    });
    volumeRowEl.style.display = isArea ? "none" : "";
    areaRowEl.style.display = isArea ? "" : "none";
    wasteRowEl.style.display = isArea ? "" : "none";
    resultTotalBoxEl.style.display = isArea ? "" : "none";
    return isArea;
  }

  inputModeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const value = btn.getAttribute('data-input-mode');
      if (inputModeSelect.value === value) return;
      inputModeSelect.value = value;
      inputModeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });

  // Area-mode text mirrors (email + coverage note). Hidden with
  // display:none in volume mode.
  function setAreaMirrors(show, areaText, wasteText, totalText, coverageParts) {
    const set = (el, text) => {
      if (!el) return;
      el.textContent = show ? text : "";
      el.style.display = show ? "" : "none";
    };
    set(emailAreaEl, "Area to cover: " + areaText);
    set(emailWasteEl, "Waste allowance: " + wasteText);
    set(emailTotalEl, "Total Mixed Volume (A + B): " + totalText);
    set(emailCoverageEl, coverageParts ? coverageParts.join(" ") : "");
    lastCoverageParts = show && coverageParts ? coverageParts.slice() : [];
    coverageNoteEl.textContent = "";
    coverageNoteEl.style.display = (show && coverageParts) ? "" : "none";
    if (show && coverageParts) {
      coverageParts.forEach((txt) => {
        const p = document.createElement("p");
        p.className = "mb-1";
        p.textContent = txt;
        coverageNoteEl.appendChild(p);
      });
    }
  }

  function calculateEpifanes() {
    const productType = productSelect.value;
    const isSpeedcoat = speedcoatProducts.indexOf(productType) !== -1;
    const isColour = colourProducts.indexOf(productType) !== -1;

    // Speedcoat constraint: force + lock Spray, disable Brush/Roll.
    const brushOption = methodSelect.querySelector('option[value="brush"]');
    if (brushOption) brushOption.disabled = isSpeedcoat;
    if (isSpeedcoat && methodSelect.value === 'brush') {
      methodSelect.value = 'spray';
    }
    // Re-syncs the visible toggle buttons.
    syncMethodButtons();

    const methodType = methodSelect.value;

    // Product/method-driven notes, shown or hidden by display style.
    if (noteSpeedcoatEl) noteSpeedcoatEl.style.display = isSpeedcoat ? "block" : "none";
    if (noteSprayGuidanceEl) noteSprayGuidanceEl.style.display = (!isSpeedcoat && methodType === 'spray') ? "block" : "none";

    const baseLabel = isColour ? "Component A (colour)" : "Component A (clear)";
    const hardenerLabel = "Component B (hardener)";

    // Thinner advisory is product/method-driven, not volume-driven --
    // update it regardless of whether a volume has been entered yet.
    setThinnerAdvisory(productType, methodType);

    const isArea = syncInputModeUI();
    syncUnitChoices(isArea);
    const totalVolumeValue = parseFloat(totalVolumeInput.value) || 0;
    const areaValue = parseFloat(areaInput.value) || 0;
    const unit = volumeUnitSelect.value;
    // Waste allowance: the slider value (0 to 25%, starts at 0).
    const wastePercent = parseFloat(wasteSlider.value) || 0;
    wasteValueEl.textContent = wastePercent + "%";

    const weight = isArea ? null : weightUnits[unit];
    if (amountLabelEl) amountLabelEl.textContent = weight ? "Total Mixed Weight Needed" : "Total Mixed Volume Needed";
    setScale("");   // set again below once there is a volume result

    if (isArea ? areaValue <= 0 : totalVolumeValue <= 0) {
      setResults(baseLabel, "--", hardenerLabel, "--");
      showValue(resultTotalDisplay, "--");
      setAreaMirrors(false);
      renderPrintLetterhead(productType, methodType, baseLabel, hardenerLabel);
      return;
    }

    // Typed weight: 2 parts A : 1 part B by weight, in the unit typed. No density is involved.
    if (weight) {
      const baseWeight = totalVolumeValue * 2 / 3;
      const hardenerWeight = totalVolumeValue / 3;
      const show = (v) => v.toLocaleString("en-US", { minimumFractionDigits: weight.digits, maximumFractionDigits: weight.digits }) + " " + weight.label;
      setResults(baseLabel + ", by weight", show(baseWeight), hardenerLabel + ", by weight", show(hardenerWeight));
      setAreaMirrors(false);
      if (typeof logCalculation === 'function') {
        const CC = window.CC_UNITS;
        const amount = (v) => ({ value: v, unit: CC[weight.code], base: v * weight.toG, baseUnit: CC.G });
        const inputs = { productType: productType, methodType: methodType, totalWeight: amount(totalVolumeValue) };
        const results = { base: amount(baseWeight), hardener: amount(hardenerWeight) };
        logCalculation('epifanes', inputs, results);
        window._ccLastCalc = { calculator: 'epifanes', inputs: inputs, results: results };
      }
      renderPrintLetterhead(productType, methodType, baseLabel, hardenerLabel);
      return;
    }

    // Area mode: total mixed liters = area x coats / coverage per liter, plus
    // the waste allowance.
    let totalVolumeCcs;
    let areaFt2 = 0;
    let coverageInfo = null;
    if (isArea) {
      const cd = coverageData[productType];
      const covPerLiter = coveragePerLiter(productType);
      if (!cd || !covPerLiter) {
        setResults(baseLabel, "Error", hardenerLabel, "Error");
        showValue(resultTotalDisplay, "Error");
        setAreaMirrors(false);
        renderPrintLetterhead(productType, methodType, baseLabel, hardenerLabel);
        return;
      }
      areaFt2 = areaValue * (areaToFt2[areaUnitSelect.value] || 0);
      // Film factor: coats, or (EN-105, EN-110) the total film
      // thickness relative to the mil the coverage is quoted at.
      const filmFactor = cd.totalMil ? cd.totalMil / cd.mil : cd.coats;
      const litersNeeded = areaFt2 * filmFactor / covPerLiter * (1 + wastePercent / 100);
      totalVolumeCcs = litersNeeded * 1000;
      coverageInfo = { cd: cd, covPerLiter: covPerLiter };
    } else {
      totalVolumeCcs = totalVolumeValue * (toCcs[unit] || 0);
    }

    if (totalVolumeCcs <= 0) {
      setResults(baseLabel, "Error", hardenerLabel, "Error");
      renderPrintLetterhead(productType, methodType, baseLabel, hardenerLabel);
      return;
    }

    // 2 parts A : 1 part B by weight -> volume share through the densities.
    let hardenerShare = 1 / 3;
    const dens = componentDensities[productType];
    if (dens) {
      hardenerShare = (1 / dens.B) / (2 / dens.A + 1 / dens.B);
    } else if (!warnedMissingDensity) {
      warnedMissingDensity = true;
      console.warn("Epifanes: no component densities for product '" + productType + "'; using 2:1 by volume.");
    }
    const baseShare = 1 - hardenerShare;
    const baseVolumeCcs = totalVolumeCcs * baseShare;
    const hardenerVolumeCcs = totalVolumeCcs * hardenerShare;

    const baseVolumeOutput = baseVolumeCcs * (fromCcs[unit] || 0);
    const hardenerVolumeOutput = hardenerVolumeCcs * (fromCcs[unit] || 0);

    const baseValueStr = formatNumber(baseVolumeOutput) + " " + (unitLabels[unit] || unit);
    const hardenerValueStr = formatNumber(hardenerVolumeOutput) + " " + (unitLabels[unit] || unit);

    // Ounces, quarts and gallons also show the millilitres, from the baseVolumeCcs/hardenerVolumeCcs computed above, in the same
    // one-decimal format this file uses for a ccs result. ccs (already mL) and liters get none.
    const showMl = unit === "ounces" || unit === "quarts" || unit === "gallons";
    const mlNote = (ccs) => " (" + ccs.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " mL)";
    setResults(baseLabel, baseValueStr, hardenerLabel, hardenerValueStr, showMl ? mlNote(baseVolumeCcs) : "", showMl ? mlNote(hardenerVolumeCcs) : "");
    setScale(scaleLine(productType, baseVolumeCcs, hardenerVolumeCcs, unit));

    // Area mode: total box, email/print mirrors and the coverage note.
    let totalVolumeOutput = 0;
    if (isArea) {
      totalVolumeOutput = totalVolumeCcs * (fromCcs[unit] || 0);
      const totalValueStr = formatNumber(totalVolumeOutput) + " " + (unitLabels[unit] || unit);
      const totalNote = showMl ? mlNote(totalVolumeCcs) : "";
      showValue(resultTotalDisplay, totalValueStr, totalNote);
      const covStr = coverageInfo.covPerLiter.toFixed(1);
      const parts = [];
      if (coverageInfo.cd.totalMil) {
        parts.push("Coverage used: " + covStr + " ft²/L at " + coverageInfo.cd.mil + " mil dry film, " + coverageInfo.cd.totalMil + " mil total dry film, " + wastePercent + "% waste (Epifanes TDS, theoretical coverage).");
        if (productType === "en105") {
          parts.push("Epifanes prints a total of 4 mil dry film for this product, so the amount is scaled from the coverage figure by 4 / 1.5.");
        } else if (productType === "en110") {
          parts.push("Epifanes prints a total film thickness of 3.5 to 4.5 mil for this product; the lower value, 3.5 mil, is used (approximation), so the amount is scaled from the coverage figure by 3.5 / 1.");
        }
      } else {
        parts.push("Coverage used: " + covStr + " ft²/L, " + coverageInfo.cd.coats + " coats, " + wastePercent + "% waste (Epifanes TDS, theoretical coverage at " + coverageInfo.cd.mil + " mil dry film).");
      }
      if (coverageInfo.cd.perKg) {
        parts.push("Epifanes prints " + coverageInfo.cd.perKg + " ft²/kg for this product; it is converted to per liter with the mixed density (" + mixedDensity(productType).toFixed(3) + " kg/L, from the Epifanes safety data sheets), so " + covStr + " ft²/L is an approximation.");
      }
      parts.push("Coverage is theoretical, with no loss. The waste slider adds an allowance for real-world loss; it is not an Epifanes figure.");
      setAreaMirrors(true, areaValue + " " + (areaUnitLabels[areaUnitSelect.value] || ""), wastePercent + "%", totalValueStr + totalNote, parts);
    } else {
      setAreaMirrors(false);
    }

    // ── Analytics: log this calculation (fire-and-forget) ──
    // Guard: only logs when the input is greater than 0
    if (typeof logCalculation === 'function' && (isArea ? areaValue > 0 : totalVolumeValue > 0)) {
      const CC = window.CC_UNITS;
      // toCcs/fromCcs keys ("ounces" etc.) are volumes of mixed paint,
      // not mass -- "ounces" maps to FLOZ, not the mass OZ.
      const unitMap = { ccs: CC.CCS, ounces: CC.FLOZ, liters: CC.L, quarts: CC.QT, gallons: CC.GAL };
      // Area mode adds the fields inputMode, area, wastePercent and coats to
      // the inputs and total to the results.
      const _ccInputs = {
        productType: productType,
        methodType: methodType
      };
      if (!isArea) {
        _ccInputs.totalVolume = { value: totalVolumeValue, unit: unitMap[unit], base: totalVolumeCcs, baseUnit: CC.CCS };
      }
      const _ccResults = {
        base:     { value: baseVolumeOutput, unit: unitMap[unit], base: baseVolumeCcs, baseUnit: CC.CCS },
        hardener: { value: hardenerVolumeOutput, unit: unitMap[unit], base: hardenerVolumeCcs, baseUnit: CC.CCS }
      };
      if (isArea) {
        _ccInputs.inputMode = "area";
        _ccInputs.area = { value: areaValue, unit: areaUnitSelect.value === "m2" ? CC.M2 : CC.FT2, base: areaFt2, baseUnit: CC.FT2 };
        _ccInputs.wastePercent = wastePercent;
        _ccInputs.coats = coverageInfo.cd.coats;
        if (coverageInfo.cd.totalMil) _ccInputs.totalFilmMil = coverageInfo.cd.totalMil;
        _ccResults.total = { value: totalVolumeOutput, unit: unitMap[unit], base: totalVolumeCcs, baseUnit: CC.CCS };
      }
      logCalculation('epifanes', _ccInputs, _ccResults);
      // Cached for Print/Email Me to log this answer immediately.
      window._ccLastCalc = { calculator: 'epifanes', inputs: _ccInputs, results: _ccResults };
    }

    renderPrintLetterhead(productType, methodType, baseLabel, hardenerLabel);
  }

  totalVolumeInput.addEventListener("input", calculateEpifanes);
  inputModeSelect.addEventListener("change", calculateEpifanes);
  areaInput.addEventListener("input", calculateEpifanes);
  areaInput.addEventListener("keydown", (e) => { if (e.key === "-") e.preventDefault(); });
  areaUnitSelect.addEventListener("change", calculateEpifanes);
  // Sets --slider-fill on the waste slider, which the shared CSS reads.
  function updateWasteSliderGradient() {
    var min = parseFloat(wasteSlider.min) || 0;
    var max = parseFloat(wasteSlider.max) || 100;
    var value = parseFloat(wasteSlider.value);
    if (isNaN(value)) value = min;
    var pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    wasteSlider.style.setProperty("--slider-fill", pct + "%");
  }
  updateWasteSliderGradient();
  wasteSlider.addEventListener("input", updateWasteSliderGradient);
  wasteSlider.addEventListener("input", calculateEpifanes);
  // Clears the remembered weight unit when the user picks a unit.
  volumeUnitSelect.addEventListener("change", () => { unitBeforeArea = null; });
  volumeUnitSelect.addEventListener("change", calculateEpifanes);
  productSelect.addEventListener("change", calculateEpifanes);
  methodSelect.addEventListener("change", calculateEpifanes);

  const printButton = document.getElementById("printButton");

  // #printQrCode is not looked up here; the click handler below looks it up fresh.
  if (printButton) {
    if (typeof QRCode !== "undefined") {
        printButton.addEventListener("click", (event) => {
            event.preventDefault();
            if (window._ccLastCalc && typeof logCalculation === 'function') {
              logCalculation(window._ccLastCalc.calculator, window._ccLastCalc.inputs, window._ccLastCalc.results, true);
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
        console.error("QRCode library not loaded, print QR functionality disabled.");
        if(printButton) printButton.style.display = 'none';
    }
  } else {
      console.warn("Print button not found.");
  }

  calculateEpifanes();
  displayAffiliateLinks();
});

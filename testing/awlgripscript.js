document.addEventListener("DOMContentLoaded", function() {
  // Unit sets
  var unitsFor = {
    imperial: { area: "squareFootage", volume: ["gallons", "quarts", "ounces"], dimension: "feet" },
    metric: { area: "squareMeters", volume: ["liters", "ccs"], dimension: "meters" }
  };
  
  var labels = {
    squareFootage: "ft²",
    squareMeters: "m²",
    gallons: "Gallons",
    quarts: "Quarts",
    ounces: "Ounces",
    liters: "Liters",
    ccs: "mL (cc)",
    feet: "Feet (ft)",
    meters: "Meters (m)",
    inches: "Inches (in)", 
    cm: "Centimeters (cm)" 
  };

  // Coverage ft²/gal + coats
  var cov = {
    awlgrip: { spray: { c: 651.9, k: 3 }, roll: { c: 814.8, k: 2 } },
    awlcraft2000: { spray: { c: 725.2, k: 3 } },
    "545primer": { spray: { c: 472.6, k: 3 }, roll: { c: 472.6, k: 3 } },
    awlcraftse: { spray: { c: 806.7, k: 2 } },
    awlgriphdtclear: { spray: { c: 537.8, k: 2 } }
  };

  // Products whose TDS states the coverage figure is for base + converter with the reducer added on top:
  // Awlcraft 2000 TDS (Ref 3394, 2021-10-18) coverage footnote "Calculated for mixed base and converter, unthinned."
  // Their area split divides by (1 + conv); the reducer is added on top. Other products' sheets do not say
  // (Awlgrip Topcoat, 545, Awlcraft SE) or say the figure includes everything (HDT Clear), so they keep (1 + conv + red).
  var coverageExcludesReducer = { awlcraft2000: true };

  // Waste / overspray allowance, % added to the area-based total.
  // Product decision by Leo 2026-11-13: general retailer guidance (spray 20-30%, roll 10-15%), NOT a manufacturer figure. Default and maximum.
  var WASTE_DEFAULT = { spray: 25, roll: 15 };

  // Products that are spray-only (Roll/Brush disabled)
  var sprayOnlyProducts = ["awlcraft2000", "awlcraftse", "awlgriphdtclear"];
  // Products that take a Pro-Cure accelerator (X-98 / X-138), per the Pro-Cure sheet: Awlgrip Topcoat and Awlcraft 2000/3000.
  // 545 Epoxy Primer, Awlcraft SE and HDT Clear never do.
  var acceleratorProducts = ["awlcraft2000", "awlgrip"];

  // DOM elements
  var sys = document.getElementById("unitSystem");
  var inputMethodRadios = document.querySelectorAll("input[name=\"inputMethod\"]");
  var areaVolumeInputsDiv = document.getElementById("areaVolumeInputs");
  var lengthWidthInputsDiv = document.getElementById("lengthWidthInputs");
  var inU = document.getElementById("unitType"); 
  var val = document.getElementById("inputValue"); 
  var lengthInput = document.getElementById("length");
  var widthInput = document.getElementById("width");
  var dimensionUnitSelect = document.getElementById("dimensionUnit");
  var calculatedAreaDisplaySpan = document.getElementById("calculatedAreaDisplay");
  var resRow = document.getElementById("resultUnitRow");
  var wasteRow = document.getElementById("wasteRow");
  var wasteInput = document.getElementById("wastePercent");
  var wasteFor = { paint: null, method: null };   // the product/method the waste field was last reset for
  var resU = document.getElementById("resultUnit");
  var method = document.getElementById("methodType");
  var paint = document.getElementById("paintType");
  var outP = document.getElementById("resultPaint");
  var outPLabel = document.getElementById("resultPaintLabel");
  var outC = document.getElementById("resultConverter");
  var outCLabel = document.getElementById("resultConverterLabel");
  var outR = document.getElementById("resultReducer");
  var outRLabel = document.getElementById("resultReducerLabel");
  // ── Temperature guidance ───────────────────────────────────────
  // Labels and advice only: nothing in this block changes an amount. One set of tables drives the screen, the email and
  // the print. f and c are the maker's own figures for each unit, inclusive; "above" means warmer than the one figure.
  var SPRAY_REDUCERS = [
    // Awlgrip Reducers product data sheet, Rev 4, Nov 2011 (the current Awlgrip Europe page says only "cooler temperatures")
    { code: "T0002", name: "T0002 Fast", f: [55, 70], c: [13, 21], source: "Awlgrip reducer sheet, 2011" },
    // awlgrip.com North America reducer page
    { code: "T0001", name: "T0001 Fast", f: [60, 75], c: [16, 24] },
    // awlgrip.com North America reducer page
    { code: "T0003", name: "T0003 Standard", f: [70, 90], c: [21, 32] },
    // awlgrip.com North America reducer page
    { code: "T0005", name: "T0005 Hot weather", f: [90, 105], c: [32, 41] }
  ];
  // Awlcraft SE data sheet: T0001, T0003 and T0005 only (it lists no T0002).
  var SE_REDUCERS = ["T0001", "T0003", "T0005"];
  // Awlgrip Topcoat roll/brush: VOC-compliant reducer blends, Awlgrip Topcoat VOC Compliant US data sheet, Ref 10299
  var BRUSH_BLENDS = [
    { code: "T0002/T0001+T0163", name: "3 parts T0002 (or T0001) with 7 parts T0163", label: "T0002 or T0001 with T0163, 3:7", f: [59, 73], c: [15, 23] },
    { code: "T0003+T0167", name: "3 parts T0003 with 7 parts T0167", label: "T0003 with T0167, 3:7", f: [73, 86], c: [23, 30] },
    { code: "T0005+T0163", name: "2.5 parts T0005 with 7.5 parts T0163", label: "T0005 with T0163, 2.5:7.5", f: [73, 86], c: [23, 30] },
    { code: "T0005+T0168", name: "2.5 parts T0005 with 7.5 parts T0168", label: "T0005 with T0168, 2.5:7.5", above: true, f: [86], c: [30] }
  ];
  // Awlgrip HDT Clear activators: HDT Clear TDS Ref 10555 and HDT Tips 9624FLY
  var HDT_ACTIVATORS = [
    { code: "OA0020", name: "OA0020 Fast", f: [59, 73], c: [15, 23] },
    { code: "OA0015", name: "OA0015 Medium", f: [68, 86], c: [20, 30] },
    { code: "OA0010+OA0020", name: "OA0010 and OA0020 mixed 50/50 by volume", label: "OA0010 + OA0020, 50/50", f: [68, 86], c: [20, 30] },
    { code: "OA0010", name: "OA0010 Slow", above: true, f: [86], c: [30] }
  ];
  // Application limits (ambient) from each product's data sheet
  var APPLICATION_LIMITS = {
    awlgrip: { f: [55, 105], c: [13, 41] },
    awlcraft2000: { f: [55, 105], c: [13, 41] },
    "545primer": { f: [55, 105], c: [13, 41] },
    awlcraftse: { f: [50, 105], c: [10, 41], recommended: { f: [70, 90], c: [21, 32] } },
    awlgriphdtclear: { f: [41, 86], c: [5, 30], what: " air and surface", product: { f: [59, 95], c: [15, 35] } }
  };
  // 545 Epoxy Primer TDS Ref 10147: T0006 spray, T0031 brush/roller, no temperature given; below this the sheet allows M3066 by brush.
  var PRIMER_COLD = { f: 77, c: 25 };

  var tempInput = document.getElementById("awlgripTemp");
  var tempUnitLabel = document.getElementById("awlgripTempUnit");
  var choiceRow = document.getElementById("reducerChoiceRow");
  var choiceLabel = document.getElementById("reducerChoiceLabel");
  var choiceSelect = document.getElementById("reducerChoice");
  var choiceNoteEl = document.getElementById("reducerChoiceNote");
  var rangeNoteEl = document.getElementById("resultRangeNote");
  var primerNoteEl = document.getElementById("resultPrimerNote");
  var outRNote = document.getElementById("resultReducerNote");
  var emailRNote = document.getElementById("awlgripEmailReducerNote");
  var tempTyped = { value: 77, system: "imperial" };   // what was typed, and in which system: switching back restores it exactly
  var userPick = null;    // the reducer the user chose for this product and method; null follows the suggestion
  var pickFor = "";

  function tempUnit(system) { return system === "metric" ? "°C" : "°F"; }
  function figures(row, system) { return row[system === "metric" ? "c" : "f"]; }
  function span(row, system) {
    var r = figures(row, system);
    return row.above ? "above " + r[0] + tempUnit(system) : r[0] + "–" + r[1] + tempUnit(system);
  }
  function fits(row, t, system) {
    var r = figures(row, system);
    return row.above ? t > r[0] : t >= r[0] && t <= r[1];
  }
  function withSource(row, system) { return span(row, system) + (row.source ? ", " + row.source : ""); }
  function readTemp() { var t = parseFloat(tempInput.value); return isNaN(t) ? null : t; }
  function showTempForSystem() {
    var system = sys.value, v = tempTyped.value;
    if (v !== null && tempTyped.system !== system) v = Math.round(system === "metric" ? window.CC_CONVERT.fToC(v) : window.CC_CONVERT.cToF(v));
    tempInput.value = v === null ? "" : String(v);
    tempUnitLabel.textContent = tempUnit(system);
  }

  // Everything the temperature says about this product and method: texts for the panel, the list to offer and the choice.
  function guidance(paintType, methodType) {
    var system = sys.value, t = readTemp(), shown = t === null ? "" : t + tempUnit(system);
    var g = { temp: t, rows: [], chosen: null, noun: paintType === "awlgriphdtclear" ? "Activator" : "Reducer", suggestion: "", outside: "", range: "", primer: "" };
    var key = paintType + "|" + methodType;
    if (key !== pickFor) { pickFor = key; userPick = null; }

    if (paintType === "545primer") {
      g.suggestion = "545 data sheet reducer for " + (methodType === "spray" ? "spray: T0006" : "brush/roller: T0031") + " (no temperature range given).";
      var primerLowest = figures(APPLICATION_LIMITS["545primer"], system)[0];
      if (methodType === "roll" && t !== null && t >= primerLowest && t < PRIMER_COLD[system === "metric" ? "c" : "f"]) {
        g.primer = "Below " + PRIMER_COLD.f + "°F (" + PRIMER_COLD.c + "°C) the 545 data sheet says you may use Cold Cure Accelerator (M3066) to maintain dry and cure times (brush application).";
      }
    } else {
      var brush = paintType === "awlgrip" && methodType === "roll";
      var rows = paintType === "awlgriphdtclear" ? HDT_ACTIVATORS : brush ? BRUSH_BLENDS
        : paintType === "awlcraftse" ? SPRAY_REDUCERS.filter(function (r) { return SE_REDUCERS.indexOf(r.code) !== -1; }) : SPRAY_REDUCERS;
      var matches = t === null ? [] : rows.filter(function (r) { return fits(r, t, system); });
      g.rows = brush ? matches : rows;   // brush: only the blend(s) for this temperature are offered
      var picked = g.rows.filter(function (r) { return r.code === userPick; })[0];
      if (userPick && !picked) userPick = null;
      g.chosen = picked || matches[0] || null;

      if (t === null) {
        g.suggestion = "Enter a temperature to see the maker’s suggestion.";
      } else if (!matches.length) {
        g.suggestion = brush && t < figures(BRUSH_BLENDS[0], system)[0]
          ? "The Awlgrip data sheet gives no brushing blend below 59°F (15°C)."
          : "No maker " + g.noun.toLowerCase() + " range covers " + shown + ".";
      } else {
        var list = matches.length === 1
          ? matches[0].name + " (maker range " + withSource(matches[0], system) + ")"
          : matches.map(function (r) { return r.name + " (" + withSource(r, system) + ")"; }).join(" or ");
        g.suggestion = "Suggested for " + shown + ": " + list + "." + (brush ? " VOC-compliant blend" + (matches.length > 1 ? "s" : "") + " from the Awlgrip data sheet." : "");
      }
      if (picked && t !== null && !fits(picked, t, system)) {
        g.outside = "Your choice: " + picked.name + " (maker range " + withSource(picked, system) + "). Outside the suggested range for " + shown + ".";
      }
    }

    var limit = APPLICATION_LIMITS[paintType];
    if (limit && t !== null) {
      var r = figures(limit, system), where = t < r[0] ? "Below" : t > r[1] ? "Above" : "", u = tempUnit(system);
      var pair = function (o) { var f = figures(o, system); return f[0] + "–" + f[1] + u; };
      if (where) {
        g.range = where + " the maker’s application range for this product (" + pair(limit) + (limit.what || "") +
          (limit.recommended ? "; recommended " + pair(limit.recommended) : "") + (limit.product ? "; product " + pair(limit.product) : "") + ").";
      }
    }
    return g;
  }

  // The panel: the suggestion, the list (its choice) and the notices. Shown whether or not an amount has been entered.
  function showGuidance(g) {
    var system = sys.value;
    outRNote.textContent = g.suggestion;
    choiceNoteEl.textContent = g.outside;
    rangeNoteEl.textContent = g.range;
    primerNoteEl.textContent = g.primer;
    choiceRow.style.display = g.rows.length ? "" : "none";
    choiceLabel.textContent = g.noun + " you’ll use";
    var options = (g.chosen ? [] : [["", "Choose " + (g.noun === "Activator" ? "an activator" : "a reducer")]])
      .concat(g.rows.map(function (r) { return [r.code, r.name + " (" + withSource(r, system) + ")"]; }));
    var signature = JSON.stringify(options);
    if (signature !== choiceSelect.getAttribute("data-options")) {
      choiceSelect.setAttribute("data-options", signature);
      choiceSelect.innerHTML = "";
      options.forEach(function (o) { choiceSelect.add(new Option(o[1], o[0])); });
    }
    choiceSelect.value = g.chosen ? g.chosen.code : "";
  }
  // The same advice as lines of text, for the email copy and the printed sheet (the reducer label already names the choice).
  function guidanceLines(g) { return [g.suggestion, g.outside, g.range, g.primer].filter(Boolean); }
  function showEmailGuidance(lines) {
    if (!emailRNote) return;
    emailRNote.textContent = lines.join(" ");
    emailRNote.style.display = lines.length ? "block" : "none";
  }
  // Adds the advice to the printed sheet, one line each under the coverage line.
  function printGuidance(lines) {
    var after = document.querySelector("#printLetterhead .print-lh-advisory");
    if (!after) return;
    lines.forEach(function (text) {
      var line = document.createElement("p");
      line.className = "print-lh-advisory";
      line.textContent = text;
      after.parentNode.insertBefore(line, after.nextSibling);
      after = line;
    });
  }
  function temperatureRecap(g) { return { label: "Temperature", value: g.temp === null ? "—" : g.temp + tempUnit(sys.value) }; }
  var outA = document.getElementById("resultAccelerator");
  var outALabel = document.getElementById("resultAcceleratorLabel");
  var outAccelBox = document.getElementById("resultAcceleratorBox");
  var acceleratorType = document.getElementById("acceleratorType");
  var outCov = document.getElementById("resultCoverage");
  // sr-only, full-labeled-sentence mirrors for email-results.js's
  // injectEmailCaptureUI (see awlgrip.html) -- the visible spans above
  // hold bare values next to a separate .mp-compare-label element,
  // which injectEmailCaptureUI can't see.
  var outBasis = document.getElementById("resultBasis");
  var emailB = document.getElementById("awlgripEmailBasis");
  var emailP = document.getElementById("awlgripEmailPaint");
  var emailC = document.getElementById("awlgripEmailConverter");
  var emailR = document.getElementById("awlgripEmailReducer");
  var emailA = document.getElementById("awlgripEmailAccelerator");
  var affiliateLinksList = document.getElementById("affiliateLinksList");
  var affiliateLinksContainer = document.getElementById("affiliateLinksContainer");
  // #resultsCard is a real, stable id on the results section -- the old
  // querySelector(".card.mt-4") silently broke (null-check swallowed it)
  // once the results section stopped carrying that literal Bootstrap
  // class combo in the .mp-* visual rebuild.
  var resultsCard = document.getElementById("resultsCard");

  // affiliate_links.js's Supabase fetch is async and can resolve after this
  // page's own init has already called displayAffiliateLinks() against a
  // still-empty affiliateLinksData -- re-render once the fetch actually
  // completes. Call displayAffiliateLinks(paintType, methodType) directly
  // (not the full calc()) -- calc() also fires a logCalculation() analytics
  // call, which must not run a second time as a side effect of this
  // listener. Derive paintType/methodType the same way calc() does
  // (paint.value / method.value).
  window.addEventListener('affiliateLinksReady', function() {
    displayAffiliateLinks(paint.value, method.value);
  }, { once: true });

  // Conversions
  var cv = {
    squareFootage: { squareMeters: 0.092903 },
    squareMeters: { squareFootage: 10.7639 },
    gallons: { liters: 3.78541, quarts: 4, ounces: 128, ccs: 3785.41 },
    liters: { gallons: 0.264172, quarts: 1.05669, ounces: 33.814, ccs: 1000 },
    quarts: { gallons: 0.25, liters: 0.946353, ounces: 32, ccs: 946.353 },
    ounces: { gallons: 0.0078125, liters: 0.0295735, quarts: 0.03125, ccs: 29.5735 },
    ccs: { gallons: 0.000264172, liters: 0.001, quarts: 0.00105669, ounces: 0.033814 },
    feet: { meters: 0.3048, inches: 12 },
    meters: { feet: 3.28084, cm: 100 },
    inches: { feet: 1/12, meters: 0.0254 },
    cm: { meters: 0.01, feet: 0.0328084 }
  };
  
  function convert(v, f, t) {
    var n = parseFloat(v);
    if (isNaN(n)) return null;
    if (f === t) return n;
    var r = (cv[f] || {})[t];
    return r ? n * r : null;
  }

  // Ratios
  function ratios(p, m) {
    switch (p) {
      case "545primer":
        // Reducer 25% spray / 10% roll-brush, applied to base + converter (held here as a fraction of base:
        // percent x (1 + converter)). Leo's field knowledge, 2026-12-12. The 545 Epoxy Primer TDS (Ref 10147)
        // does not state what the percent is of: this is a labelled approximation, not a printed TDS line.
        return { conv: 1, red: m === "spray" ? 0.25 * (1 + 1) : 0.10 * (1 + 1) };
      case "awlgrip":
        // Reducer 25% spray / 20% roll-brush, applied to base + converter (held here as a fraction of base:
        // percent x (1 + converter)). Leo's field knowledge, 2026-12-12. The Awlgrip Topcoat TDS (Ref 3415 spray,
        // Ref 10299 roll/brush) does not state what the percent is of: this is a labelled approximation, not a printed TDS line.
        return { conv: m === "spray" ? 1 : 0.5, red: m === "spray" ? 0.25 * (1 + 1) : 0.2 * (1 + 0.5) };
      case "awlcraft2000":
        // TDS-confirmed 2:1 base:G3010 converter (both former 2000/3000 lines).
        // The slider percent is of base + converter (Awlcraft 2000 TDS 2021 worked example:
        // 25% reduction = 8 oz base, 4 oz G3010, 3 oz reducer), held here as a fraction of base.
        var pct = parseFloat((document.getElementById("reducerPercent") || {}).value) || 25;
        return { conv: 0.5, red: pct / 100 * (1 + 0.5) };
      // ── New products ──────────────────────────────────────
      case "awlcraftse":
        // TDS-confirmed fixed ratio, 100:15:50 (Base:Converter:Reducer),
        // reducers T0001/T0003/T0005, no accelerator.
        return { conv: 0.15, red: 0.50 };
      case "awlgriphdtclear":
        // TDS: 1:1:12.5% (Base:Curing Solution:Activator) = 1:1:0.25
        return { conv: 1, red: 0.25 };
      default:
        return { conv: 0, red: 0 };
    }
  }

  function populateLists() {
    var system = sys.value;
    var areaUnit = unitsFor[system].area;
    var volumeUnits = unitsFor[system].volume;
    var dimensionUnits = system === "imperial" ? ["feet", "inches"] : ["meters", "cm"];

    inU.innerHTML = "";
    inU.add(new Option(labels[areaUnit], areaUnit));
    volumeUnits.forEach(function(u) { 
      inU.add(new Option(labels[u], u));
    });

    resU.innerHTML = "";
    volumeUnits.forEach(function(u) { 
      resU.add(new Option(labels[u], u));
    });

    dimensionUnitSelect.innerHTML = "";
    dimensionUnits.forEach(function(u) { 
      dimensionUnitSelect.add(new Option(labels[u], u));
    });
  }

  function toggleInputMethod() {
    var selectedMethod = document.querySelector("input[name=\"inputMethod\"]:checked").value;
    if (selectedMethod === "areaVolume") {
      areaVolumeInputsDiv.style.display = "block";
      lengthWidthInputsDiv.style.display = "none";
    } else { 
      areaVolumeInputsDiv.style.display = "none";
      lengthWidthInputsDiv.style.display = "block";
    }
    calc(); 
  }

  function toggleResRow(isAreaInput) {
    if (isAreaInput) {
      resRow.classList.remove("d-none");
    } else {
      resRow.classList.add("d-none");
    }
    // The waste allowance only applies to an area-based total, so it shows and hides with the result-unit row.
    if (wasteRow) wasteRow.classList.toggle("d-none", !isAreaInput);
  }

  // Waste allowance in percent for this method: empty or non-numeric -> the default; below 0 -> 0; above the maximum (= the default) -> the maximum.
  function wasteDefaultFor(methodType) { return WASTE_DEFAULT[methodType] !== undefined ? WASTE_DEFAULT[methodType] : WASTE_DEFAULT.spray; }
  function readWaste(methodType) {
    var max = wasteDefaultFor(methodType);
    var n = parseFloat(wasteInput ? wasteInput.value : "");
    if (isNaN(n)) return max;
    if (n < 0) return 0;
    if (n > max) return max;
    return n;
  }
  // Value and maximum go back to the method's default whenever the product or method changes (including the forced switch to spray).
  function syncWasteToSelection(paintType, methodType) {
    if (!wasteInput) return;
    if (wasteFor.paint === paintType && wasteFor.method === methodType) return;
    wasteFor.paint = paintType;
    wasteFor.method = methodType;
    wasteInput.max = String(wasteDefaultFor(methodType));
    wasteInput.value = String(wasteDefaultFor(methodType));
  }

  // role:'base' keys -- the actual computed primer/converter/reducer
  // items, across every paintType/methodType branch below. These carry
  // spray/roll tags in affiliate_materials for unrelated (kits.html
  // filtering) reasons and must render in "Your Materials" only, never
  // also in the Application bucket -- enforced by renderGroupedMaterialLinks
  // checking this set before any tag-based bucketing.
  var AWLGRIP_BASE_KEYS = [
    'awlgrip_545_primer_base_white_1gallon',
    'awlgrip_545_primer_base_grey_1gallon',
    'awlgrip_545_primer_converter_1gallon',
    'awlcraft2000awlgrip_spray_converter_1quart',
    'awlcraft2000awlgrip_spray_reducer_1quart',
    'awlgrip_rollbrush_converter_1pint',
    'awlgrip_rollbrush_reducer_1quart'
  ];
  var AWLGRIP_ALLOWED_BUCKETS = ['PPE', 'Prep & Masking', 'Filling & Fairing', 'Mixing', 'Application', 'Finishing'];

  function displayAffiliateLinks(paintType, methodType) {
    if (!affiliateLinksList || !affiliateLinksContainer || typeof affiliateLinksData === "undefined") {
      console.error("Affiliate links container or data not found.");
      if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
      return;
    }

    affiliateLinksList.innerHTML = ""; 
    var linksToShowKeys = [];

    var baseKeys = [];
    var converterKey = null;
    var reducerKey = null;

    if (paintType === "awlcraft2000") {
      baseKeys = [];
      converterKey = "awlcraft2000awlgrip_spray_converter_1quart"; 
      reducerKey = "awlcraft2000awlgrip_spray_reducer_1quart"; 
    } else if (paintType === "awlgrip") {
      baseKeys = [];
      if (methodType === "spray") {
        converterKey = "awlcraft2000awlgrip_spray_converter_1quart"; 
        reducerKey = "awlcraft2000awlgrip_spray_reducer_1quart"; 
      } else { 
        converterKey = "awlgrip_rollbrush_converter_1pint"; 
        reducerKey = "awlgrip_rollbrush_reducer_1quart"; 
      }
    } else if (paintType === "545primer") {
      baseKeys = ["awlgrip_545_primer_base_white_1gallon", "awlgrip_545_primer_base_grey_1gallon"]; 
      converterKey = "awlgrip_545_primer_converter_1gallon";
      if (methodType === "spray") {
        reducerKey = "awlcraft2000awlgrip_spray_reducer_1quart"; 
      } else { 
        reducerKey = "awlgrip_rollbrush_reducer_1quart"; 
      }
    } else if (paintType === "awlcraftse") {
      baseKeys = [];
      converterKey = "awlcraft2000awlgrip_spray_converter_1quart";
      reducerKey = "awlcraft2000awlgrip_spray_reducer_1quart";
    } else if (paintType === "awlgriphdtclear") {
      baseKeys = [];
      converterKey = null;
      reducerKey = null;
    }

    baseKeys.forEach(function(key) {
      if (affiliateLinksData[key]) {
        linksToShowKeys.push(key);
      } else {
        console.warn("Affiliate link key for base color not found: " + key);
      }
    });
    
    if (converterKey && affiliateLinksData[converterKey]) {
      linksToShowKeys.push(converterKey);
    } else if(converterKey) {
      console.warn("Affiliate link key for converter not found: " + converterKey);
    }

    if (reducerKey && affiliateLinksData[reducerKey]) {
      linksToShowKeys.push(reducerKey);
    } else if(reducerKey) {
      console.warn("Affiliate link key for reducer not found: " + reducerKey);
    }

    // Tag-driven selection (material-selection.js) replaces the old 4
    // unconditional pushes. Not a resin job, no identity tags -- only
    // universal-tagged rows match. Respirator is now unconditional on
    // both spray and roll (merged in here via job.respiratorKey rather
    // than only inside the spray branch below) -- an intentional
    // behavior change per this dispatch.
    var universalKeys = selectMaterialKeys(getCandidateRows(), {
      isResinJob: false,
      identityTags: [],
      cleanupKeys: ['lacquer_thinner_1gallon'],
      respiratorKey: '3m_full_face_respirator_large_model_ultimate_fx_ff402_filter_kit_linked_below'
    });
    universalKeys.forEach(function(key) {
      linksToShowKeys.push(key);
    });

    if (methodType === "spray") {
      linksToShowKeys.push("3m_performance_spray_gun_kit");
      linksToShowKeys.push("masking_plastic_24inch_with_dispenser");
      linksToShowKeys.push("paint_strainers_50pack");
      linksToShowKeys.push("paint_strainers_250pack");
      linksToShowKeys.push("toilet_paper_filter_kit");
      linksToShowKeys.push("inline_air_filter_moisture_trap");
    } else {
      linksToShowKeys.push("foam_rollers_6inch_20pack"); 
      linksToShowKeys.push("roller_tray_with_liners_and_roller_frame_6inch_11pack"); 
    }

    // The whole Related Products block shows only when at least one real link renders (and returns when the data arrives later).
    var hasDisplayedLinks = false;
    if (linksToShowKeys.length > 0) {
      hasDisplayedLinks = renderGroupedMaterialLinks(affiliateLinksList, linksToShowKeys, AWLGRIP_BASE_KEYS, AWLGRIP_ALLOWED_BUCKETS);
    }
    if (!hasDisplayedLinks) affiliateLinksList.innerHTML = "";
    if (affiliateLinksContainer) affiliateLinksContainer.style.display = hasDisplayedLinks ? "block" : "none";
  }

  function calc() {
    var selectedInputMethod = document.querySelector("input[name=\"inputMethod\"]:checked").value;
    var sysType = sys.value;
    var paintType = paint.value;
    var methodType = method.value;
    var inVal = 0;
    var inUnit = null;
    var isArea = false;

    // Disable Roll/Brush for spray-only products
    var isSprayOnly = sprayOnlyProducts.indexOf(paintType) !== -1;
    method.querySelector("[value=\"roll\"]").disabled = isSprayOnly;
    if (isSprayOnly && methodType === "roll") {
      method.value = "spray"; 
      methodType = method.value; 
    }

    syncWasteToSelection(paintType, methodType);
    var advice = guidance(paintType, methodType);
    showGuidance(advice);
    var wastePct = 0;   // set in the area branch below; stays 0 for a typed-in paint volume

    // Show/hide Awlcraft 2000/3000 reducer slider
    var reducerPercentRow = document.getElementById("reducerPercentRow");
    if (reducerPercentRow) {
      reducerPercentRow.style.display = (paintType === "awlcraft2000") ? "block" : "none";
    }
    // Show/hide the Pro-Cure accelerator (X-98/X-138) type toggle for Awlcraft 2000/3000
    // and Awlgrip Topcoat -- same gate the accelerator result box below uses.
    var hasAccelerator = acceleratorProducts.indexOf(paintType) !== -1;
    var acceleratorTypeRow = document.getElementById("acceleratorTypeRow");
    if (acceleratorTypeRow) {
      acceleratorTypeRow.style.display = hasAccelerator ? "block" : "none";
    }
    // X-98 is for spray only (Pro-Cure sheet): Awlgrip Topcoat roll/brush takes X-138. (Awlcraft 2000/3000 is spray-only on this page.)
    // awlgripcalc-ui.js disables the X-98 button to match once this has run.
    var x98Blocked = (paintType === "awlgrip" && methodType === "roll");
    if (x98Blocked && acceleratorType && acceleratorType.value === "x98") acceleratorType.value = "x138";
    var sprayOnlyNote = document.getElementById("acceleratorSprayOnlyNote");
    if (sprayOnlyNote) sprayOnlyNote.style.display = x98Blocked ? "block" : "none";
    // Show/hide product-specific notes
    var noteAwlcraftSE = document.getElementById("productNoteAwlcraftSE");
    var noteHDTClear = document.getElementById("productNoteHDTClear");
    if (noteAwlcraftSE) noteAwlcraftSE.style.display = (paintType === "awlcraftse") ? "block" : "none";
    if (noteHDTClear) noteHDTClear.style.display = (paintType === "awlgriphdtclear") ? "block" : "none";

    if (selectedInputMethod === "areaVolume") {
      inVal = parseFloat(val.value) || 0;
      inUnit = inU.value;
      isArea = ["squareFootage", "squareMeters"].indexOf(inUnit) !== -1;
    } else { 
      var length = parseFloat(lengthInput.value) || 0;
      var width = parseFloat(widthInput.value) || 0;
      var dimUnit = dimensionUnitSelect.value;
      isArea = true; 
      inUnit = unitsFor[sysType].area; 

      if (length > 0 && width > 0) {
        var baseDimUnit = sysType === "imperial" ? "feet" : "meters";
        var lengthBase = convert(length, dimUnit, baseDimUnit);
        var widthBase = convert(width, dimUnit, baseDimUnit);
        
        if (lengthBase !== null && widthBase !== null) {
          var areaBase = lengthBase * widthBase; 
          inVal = areaBase; 
          calculatedAreaDisplaySpan.textContent = areaBase.toFixed(2) + " " + labels[inUnit];
        } else {
          inVal = 0; 
          calculatedAreaDisplaySpan.textContent = "Error";
        }
      } else {
        inVal = 0;
        calculatedAreaDisplaySpan.textContent = "—";
      }
    }

    toggleResRow(isArea); 

    if (inVal <= 0) {
      reset(null, advice);
      if(resultsCard) resultsCard.style.display = "block"; 
      return;
    }
    if(resultsCard) resultsCard.style.display = "block"; 
    
    var baseCC;
    if (isArea) {
      var coverageInfo = (cov[paintType] || {})[methodType];
      if (!coverageInfo) {
        reset("—", advice);
        return;
      }
      var areaFt2 = inUnit === "squareFootage" ? inVal : convert(inVal, "squareMeters", "squareFootage");

      if (areaFt2 === null) {
        reset("Err", advice);
        return;
      }

      wastePct = readWaste(methodType);
      var totalGallonsMixed = (areaFt2 / coverageInfo.c) * coverageInfo.k * (1 + wastePct / 100);
      var totalCCMixed = convert(totalGallonsMixed, "gallons", "ccs");

      var ratioData = ratios(paintType, methodType);
      var conv = ratioData.conv;
      var red = ratioData.red;
      var totalParts = coverageExcludesReducer[paintType] ? 1 + conv : 1 + conv + red;
      baseCC = totalCCMixed / totalParts;

    } else { 
      baseCC = convert(inVal, inUnit, "ccs");
    }

    if (baseCC === null || baseCC <= 0) {
      reset("Err", advice);
      return;
    }

    var ratioData = ratios(paintType, methodType);
    var conv = ratioData.conv;
    var red = ratioData.red;
    var convCC = baseCC * conv;
    var redCC = baseCC * red;

    // Calculate accelerator (shown and logged for Awlcraft 2000/3000 and Awlgrip Topcoat) --
    // Pro-Cure X-98 (default) or X-138, per #acceleratorType.
    // X-98:  0.5 fl oz per 2 gallons (256 fl oz) of mixed topcoat (base + converter) -> 0.5/256 = 0.001953125
    // X-138: 1 fl oz per 2 gallons (256 fl oz) of mixed topcoat -> 1/256 = 0.00390625
    var mixedTopcoatCC = baseCC + convCC; // base + converter (before reducer)
    var acceleratorRatio = (acceleratorType && acceleratorType.value === "x138")
      ? 0.00390625
      : 0.001953125; // fl oz accelerator per fl oz mixed topcoat
    var mixedTopcoatOunces = convert(mixedTopcoatCC, "ccs", "ounces");
    var acceleratorOunces = mixedTopcoatOunces * acceleratorRatio;
    var acceleratorCC = convert(acceleratorOunces, "ounces", "ccs");

    var outUnit = isArea ? resU.value : inUnit; 
    
    var pVol = convert(baseCC, "ccs", outUnit);
    var cVol = convert(convCC, "ccs", outUnit);
    var rVol = convert(redCC, "ccs", outUnit);

    // pVol/cVol/rVol keep holding the raw numbers (used by the analytics
    // block further down) -- the formatted display strings go into their
    // own *Str variables instead of overwriting them.
    var pVolStr = pVol ? pVol.toFixed(2) : "Err";
    var cVolStr = cVol ? cVol.toFixed(2) : "Err";
    var rVolStr = rVol ? rVol.toFixed(2) : "Err";

    // Imperial results also show the millilitres, straight from baseCC/convCC/redCC (already mL, no conversion), formatted
    // like the metric display. Metric results are unchanged.
    function mlNote(str, cc) { return (sysType === "imperial" && str !== "Err") ? " (" + cc.toFixed(2) + " mL)" : ""; }
    // On screen the mL goes on its own line (a child span under the volume); the email mirrors and the print recap take the
    // one-line text, which is exactly what the element's textContent reads (the note starts with a space).
    var pNote = mlNote(pVolStr, baseCC), cNote = mlNote(cVolStr, convCC), rNote = mlNote(rVolStr, redCC);
    var pMain = pVolStr + " " + labels[outUnit], cMain = cVolStr + " " + labels[outUnit], rMain = rVolStr + " " + labels[outUnit];
    var pText = pMain + pNote;
    var cText = cMain + cNote;
    var rText = rMain + rNote;
    function setVolume(el, main, note) {
      el.textContent = main;
      if (note) {
        var sub = document.createElement("span");
        sub.className = "mp-compare-value-sub";
        sub.textContent = note;
        el.appendChild(sub);
      }
    }

    // "Total for N coats": what the amounts add up to. Area mode only -- a paint volume typed in directly is not a total for anything.
    var basisText = (isArea && cov[paintType] && cov[paintType][methodType])
      ? "Total for " + cov[paintType][methodType].k + " coats" + (wastePct > 0 ? ", includes " + wastePct + "% waste" : "")
      : "";

    // Product-specific result labels, including real AkzoNobel part
    // numbers so users know exactly what to buy. Base labels never carry
    // a specific color/tint code for Awlgrip Topcoat, Awlcraft 2000/3000,
    // or Awlcraft SE -- these are custom-tinted (Awlmix) products with no
    // single fixed part number; "no fixed code" is the
    // correct, complete answer there, not a gap. 545 Epoxy Primer (no
    // color-tinting/Awlmix step) and Awlgrip HDT Clear have fixed base
    // codes; 545 lists both stocked colors since there's no color
    // selector in this UI to pick one.
    var baseLabel = "Paint Base";
    var convLabel = "Converter / Catalyst";
    var redLabel = "Reducer";
    if (paintType === "545primer") {
      baseLabel = "545 Primer Base (D8001 White / D1001 Grey)";
      convLabel = "545 Primer Converter (D3001)";
      redLabel = methodType === "spray" ? "Reducer (T0006)" : "Reducer (T0031)";
    } else if (paintType === "awlgrip") {
      convLabel = methodType === "spray" ? "Awlcat #2 (G3010) Converter" : "Awlcat #3 (H3002) Brushing Converter";
      redLabel = methodType === "spray" ? "Reducer (T0001/T0002/T0003/T0005)" : "Reducer (brushing blend by temperature)";
    } else if (paintType === "awlcraft2000") {
      baseLabel = "Awlcraft 2000/3000 Base";
      convLabel = "Awlcat #2 (G3010) Converter";
      redLabel = "Reducer (T0001/T0002/T0003/T0005, " + ((document.getElementById("reducerPercent") || {}).value || 25) + "%)";
    } else if (paintType === "awlcraftse") {
      baseLabel = "Awlcraft SE Basecoat";
      convLabel = "Awlcat #2 (G3010) Converter";
      redLabel = "Reducer (T0001/T0003/T0005)";
    } else if (paintType === "awlgriphdtclear") {
      baseLabel = "HDT Clear Base (OC0300)";
      convLabel = "Curing Solution (OC0010)";
      redLabel = "Activator";
    }
    if (advice.chosen) {
      var code = advice.chosen.label || advice.chosen.code;
      redLabel = paintType === "awlcraft2000" ? "Reducer (" + code + ", " + ((document.getElementById("reducerPercent") || {}).value || 25) + "%)" : advice.noun + " (" + code + ")";
    }

    // Label/value split (visual rebuild only -- see build report): these
    // used to write one combined sentence ("Paint Base: 12.34 oz") into
    // a single element. The results panel now has a separate
    // .mp-compare-label element per row for the (genuinely per-product
    // dynamic) label, so label and value are written separately here.
    outPLabel.textContent = baseLabel;
    setVolume(outP, pMain, pNote);
    outCLabel.textContent = convLabel;
    setVolume(outC, cMain, cNote);
    outRLabel.textContent = redLabel;
    setVolume(outR, rMain, rNote);
    outBasis.textContent = basisText;
    outBasis.style.display = basisText ? "" : "none";
    emailB.textContent = "Mix basis: " + basisText;
    emailB.style.display = basisText ? "block" : "none";

    // sr-only email mirrors: full labeled sentences, same label/value
    // pair as the visible spans just above.
    emailP.textContent = baseLabel + ": " + pText;
    emailC.textContent = convLabel + ": " + cText;
    emailR.textContent = redLabel + ": " + rText;
    showEmailGuidance(guidanceLines(advice));

    // Show accelerator only for Awlcraft 2000/3000 and Awlgrip Topcoat, always in mL for easier
    // measurement. Accelerator name follows the same dynamic-label style
    // as baseLabel/convLabel/redLabel above -- Pro-Cure X-98 (default)
    // or X-138, per #acceleratorType.
    if (hasAccelerator) {
      var aVolML = acceleratorCC ? acceleratorCC.toFixed(2) : "Err";
      var acceleratorName = "Pro-Cure X-98";
      if (acceleratorType && acceleratorType.value === "x138") {
        acceleratorName = "Pro-Cure X-138";
      }
      var acceleratorLabel = "Accelerator (" + acceleratorName + ")";

      outALabel.textContent = acceleratorLabel;
      outA.textContent = aVolML + " mL";
      outA.style.display = "block";
      outAccelBox.style.display = "block";
      emailA.textContent = acceleratorLabel + ": " + aVolML + " mL";
      emailA.style.display = "block";
    } else {
      outA.style.display = "none";
      outAccelBox.style.display = "none";
      emailA.style.display = "none";
    }

    if (cov[paintType] && cov[paintType][methodType]) {
      var d = cov[paintType][methodType];
      var covFt2 = d.c;
      var covM2 = (covFt2 * 0.092903 / 3.78541).toFixed(1);

      var covStr = sysType === "imperial" ? 
        covFt2.toFixed(0) + " ft²/gal" : 
        covM2 + " m²/L";
      outCov.textContent = "Factory Product Coverage Rate: " + covStr + " • Recommended coats: " + d.k;
    } else {
      outCov.textContent = "Coverage info not available for this selection.";
    }

    displayAffiliateLinks(paintType, methodType);

    // ── Analytics: log this calculation (fire-and-forget) ──
    // Guard: only log when user has entered a real input value
    if (typeof logCalculation === 'function' && inVal > 0) {
      const CC = window.CC_UNITS;
      const areaUnitMap = { squareFootage: CC.FT2, squareMeters: CC.M2 };
      // "ccs" displays as "mL (cc)" in this file's own labels table above
      // -- maps to ML (not CCS) to match what's actually shown, same as
      // the hardcoded-mL accelerator value below.
      const volUnitMap = { gallons: CC.GAL, quarts: CC.QT, ounces: CC.FLOZ, liters: CC.L, ccs: CC.ML };
      const inputValueUnit = isArea ? areaUnitMap[inUnit] : volUnitMap[inUnit];
      const outputUnit = volUnitMap[outUnit];
      const _ccInputs = {
        paintType:   paintType,
        methodType:  methodType,
        inputMethod: selectedInputMethod,
        // areaFt2 (area path) / baseCC (direct-volume-entry path) are
        // canonical values the calculator already computed above -- not
        // re-derived here.
        inputValue:  isArea
          ? { value: inVal, unit: inputValueUnit, base: areaFt2, baseUnit: CC.FT2 }
          : { value: inVal, unit: inputValueUnit, base: baseCC, baseUnit: CC.CCS },
        unitSystem:  sysType,
        acceleratorType: acceleratorType.value,
        // Guidance inputs (no amount depends on them). 545 has no choice: its data sheet names one reducer per method.
        temperature: advice.temp === null ? null : { value: advice.temp, unit: sysType === "metric" ? CC.C : CC.F },
        reducerCode: advice.chosen ? advice.chosen.code : paintType === "545primer" ? (methodType === "spray" ? "T0006" : "T0031") : null
      };
      // Only an area-based calculation has a waste allowance.
      if (isArea) _ccInputs.wastePct = { value: wastePct, unit: CC.PCT };
      const _ccResults = {
        // pVol/cVol/rVol are the raw numbers convert() returned, before
        // .toFixed(2) formatted them into pVolStr/cVolStr/rVolStr above
        // for display -- not parsed back out of the display strings.
        paintBase:   { value: pVol, unit: outputUnit, base: baseCC, baseUnit: CC.CCS },
        converter:   { value: cVol, unit: outputUnit, base: convCC, baseUnit: CC.CCS },
        reducer:     { value: rVol, unit: outputUnit, base: redCC, baseUnit: CC.CCS },
        accelerator: hasAccelerator ? { value: acceleratorCC, unit: CC.ML } : null,
        // cov[paintType][methodType].c/.k are the fixed ft²/gal coverage
        // rate and recommended-coat count from the product-spec table
        // above -- a lookup, not something derived from this
        // calculation. No single CC_UNITS entry represents a compound
        // rate (ft² per gal), so the field name itself carries that unit
        // instead of forcing it into {value, unit}.
        coverage: (cov[paintType] && cov[paintType][methodType]) ? {
          coverageFt2PerGal: cov[paintType][methodType].c,
          recommendedCoats: { value: cov[paintType][methodType].k, unit: CC.COUNT }
        } : null
      };
      logCalculation('awlgrip', _ccInputs, _ccResults);
      // Cached for Print/Email Me to log this settled answer immediately
      // (see calc-tracker.js's logCalculation immediate=true path).
      window._ccLastCalc = { calculator: 'awlgrip', inputs: _ccInputs, results: _ccResults };
    }

    if (typeof ChemCalcPrintLetterhead !== 'undefined') {
      var printAmountText;
      if (selectedInputMethod === "lengthWidth") {
        printAmountText = calculatedAreaDisplaySpan.textContent.trim();
      } else {
        var printV = (val.value || "").trim();
        var printU = inU.options[inU.selectedIndex] ? inU.options[inU.selectedIndex].text : "";
        printAmountText = printV ? (printV + " " + printU) : "—";
      }
      ChemCalcPrintLetterhead.render({
        docTitle: 'Awlgrip Coatings Calculator — Mix Results',
        pageSlug: 'awlgrip',
        recap: [
          { label: 'Product Line', value: (paint.options[paint.selectedIndex] ? paint.options[paint.selectedIndex].text : '') || '—' },
          { label: 'Application Method', value: (method.options[method.selectedIndex] ? method.options[method.selectedIndex].text : '') || '—' },
          { label: 'Coating Amount', value: printAmountText },
          { label: 'Mix basis', value: basisText || '—' },
          temperatureRecap(advice)
        ],
        primary: { label: outPLabel.textContent, value: outP.textContent, unit: null, sub: null },
        compare: [
          { label: outCLabel.textContent, value: outC.textContent },
          { label: outRLabel.textContent, value: outR.textContent },
          { label: outALabel.textContent, value: outA.textContent, hidden: !hasAccelerator }
        ],
        advisory: outCov.textContent,
        disclaimer: 'Reference only — always confirm mix ratios against the product’s technical data sheet. Recalculate before every batch; application method and product line both change the reducer ratio.'
      });
      printGuidance(guidanceLines(advice));
    }
  }

  function reset(msg, advice) {
    if (!msg) msg = "—";
    outPLabel.textContent = "Paint Base";
    outP.textContent = msg;
    outCLabel.textContent = "Converter / Catalyst";
    outC.textContent = msg;
    outRLabel.textContent = "Reducer";
    outR.textContent = msg;
    emailP.textContent = "Paint Base: " + msg;
    emailC.textContent = "Converter / Catalyst: " + msg;
    emailR.textContent = "Reducer: " + msg;
    showEmailGuidance([]);
    outBasis.textContent = "";
    outBasis.style.display = "none";
    emailB.textContent = "Mix basis: —";
    emailB.style.display = "none";
    outA.style.display = "none";
    outAccelBox.style.display = "none";
    emailA.style.display = "none";
    outCov.textContent = "";
    if (affiliateLinksList) affiliateLinksList.innerHTML = "";
    if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
    calculatedAreaDisplaySpan.textContent = "—";

    if (typeof ChemCalcPrintLetterhead !== 'undefined') {
      ChemCalcPrintLetterhead.render({
        docTitle: 'Awlgrip Coatings Calculator — Mix Results',
        pageSlug: 'awlgrip',
        recap: [
          { label: 'Product Line', value: (paint.options[paint.selectedIndex] ? paint.options[paint.selectedIndex].text : '') || '—' },
          { label: 'Application Method', value: (method.options[method.selectedIndex] ? method.options[method.selectedIndex].text : '') || '—' },
          { label: 'Coating Amount', value: '—' },
          { label: 'Mix basis', value: '—' },
          temperatureRecap(advice)
        ],
        primary: { label: 'Paint Base', value: msg, unit: null, sub: null },
        compare: [
          { label: 'Converter / Catalyst', value: msg },
          { label: 'Reducer', value: msg }
        ],
        advisory: '',
        disclaimer: 'Reference only — always confirm mix ratios against the product’s technical data sheet. Recalculate before every batch; application method and product line both change the reducer ratio.'
      });
      printGuidance(guidanceLines(advice));
    }
  }

  sys.addEventListener("change", function() {
    populateLists();
    showTempForSystem();
    calc();
  });
  tempInput.addEventListener("input", function () {
    tempTyped = { value: readTemp(), system: sys.value };
    calc();
  });
  choiceSelect.addEventListener("change", function () {
    userPick = choiceSelect.value || null;
    calc();
  });
  
  for (var i = 0; i < inputMethodRadios.length; i++) {
    inputMethodRadios[i].addEventListener("change", toggleInputMethod);
  }
  
  inU.addEventListener("change", calc);
  resU.addEventListener("change", calc);
  method.addEventListener("change", calc);
  paint.addEventListener("change", calc);
  if (acceleratorType) acceleratorType.addEventListener("change", calc);
  // Awlcraft 2000/3000 reducer slider
  var reducerSlider = document.getElementById("reducerPercent");
  var reducerSliderLabel = document.getElementById("reducerPercentValue");
  if (reducerSlider) {
    reducerSlider.addEventListener("input", function() {
      if (reducerSliderLabel) reducerSliderLabel.textContent = reducerSlider.value;
      calc();
    });
  }
  if (wasteInput) {
    wasteInput.addEventListener("input", calc);
    wasteInput.addEventListener("change", function() {
      wasteInput.value = String(readWaste(method.value));   // show the value that is actually used
      calc();
    });
  }
  val.addEventListener("input", calc);
  lengthInput.addEventListener("input", calc);
  widthInput.addEventListener("input", calc);
  dimensionUnitSelect.addEventListener("change", calc);

  var printButton = document.getElementById("printButton");

  // #printQrCode is not looked up here: it only exists once calc() has
  // run at least once (it's built fresh inside #printLetterhead on
  // every calculation, per print-letterhead.js's render()), and this
  // setup code runs BEFORE the calc() call at the very end of this
  // handler (below) -- so it wouldn't be found yet even on a page that
  // pre-fills valid inputs. The click handler below does its own fresh
  // lookup instead, both to sidestep that ordering issue and because
  // render()'s innerHTML rebuild would detach any reference captured
  // here the moment the user changes an input anyway.
  if (printButton && typeof QRCode !== "undefined") {
    printButton.addEventListener("click", function() {
      if (window._ccLastCalc && typeof logCalculation === 'function') {
        logCalculation(window._ccLastCalc.calculator, window._ccLastCalc.inputs, window._ccLastCalc.results, true);
      }
      var pageUrl = window.location.href;
      var freshQrContainer = document.getElementById("printQrCode");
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

      setTimeout(function() {
        window.print();
      }, 250);
    });
  } else {
    if (!printButton) console.error("Print button not found");
    if (typeof QRCode === "undefined") console.error("QRCode library not loaded");
  }

  populateLists();
  showTempForSystem();
  toggleInputMethod(); 
  calc();
});


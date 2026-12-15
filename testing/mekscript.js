// mekscript.js - MEKP catalyst calculator

document.addEventListener("DOMContentLoaded", () => {
  // Page elements
  const unitSystemSelect = document.getElementById("unitSystem");
  const resinVolumeInput = document.getElementById("resinVolume");
  const volumeUnitSelect = document.getElementById("volumeUnit");
  const ambientTempInput = document.getElementById("ambientTemp");
  const tempUnitSelect = document.getElementById("tempUnit");
  const usingDuratecCheckbox = document.getElementById("usingDuratec");
  const customPercentageSlider = document.getElementById("customPercentage");
  const customPercentageValueSpan = document.getElementById("customPercentageValue");
  const pctSourceSpan = document.getElementById("pctSource");

  // Result elements
  const mekpRecommendedP = document.getElementById("mekpRecommended");
  const mekpPercentageP = document.getElementById("mekpPercentage"); // The paragraph showing the final % used
  const mekpCcsP = document.getElementById("mekpCcs");
  const mekpDropsP = document.getElementById("mekpDrops");
  const tempAdviceP = document.getElementById("tempAdvice");

  // Affiliate links
  const affiliateLinksList = document.getElementById("affiliateLinksList");
  const affiliateLinksContainer = document.getElementById("affiliateLinksContainer");
  // The Related Products block stays hidden until at least one real link renders.
  if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";

  // Re-renders the affiliate links once affiliate_links.js has finished loading its data (render only, no analytics).
  window.addEventListener('affiliateLinksReady', () => {
    displayAffiliateLinks();
  }, { once: true });

  // Constants
  const mlPerOz = 29.5735;
  const mlPerQuart = 946.353;
  const mlPerLiter = 1000;
  const mlPerGallon = 3785.41;
  const mlPerDrop = 0.05; // Approximate mL per drop

  // Function to update volume unit options based on system
  function updateVolumeUnits() {
    const selectedSystem = unitSystemSelect.value;
    const currentVolumeUnitValue = volumeUnitSelect.value; // Store current selection if possible
    volumeUnitSelect.innerHTML = ""; // Clear existing options
    let options = [];
    let defaultUnit = "";

    if (selectedSystem === "imperial") {
      options = [
        { value: "oz", text: "Fluid Ounces (fl oz)" },
        { value: "quart", text: "Quarts (qt)" },
        { value: "gallon", text: "Gallons (gal)" },
      ];
      defaultUnit = "oz";
    } else { // metric
      options = [
        { value: "ml", text: "Milliliters (mL/cc)" },
        { value: "liter", text: "Liters (L)" },
      ];
      defaultUnit = "ml";
    }
    
    let unitFound = false;
    options.forEach(opt => {
      const option = document.createElement("option");
      option.value = opt.value;
      option.textContent = opt.text;
      volumeUnitSelect.appendChild(option);
      if (opt.value === currentVolumeUnitValue) {
          option.selected = true;
          unitFound = true;
      }
    });

    if (!unitFound) {
        // The system changed: convert the amount to the matching unit of the new system, through mL. A blank or zero amount stays as it is.
        const mapped = { oz: "ml", quart: "ml", gallon: "liter", ml: "oz", liter: "gallon" }[currentVolumeUnitValue];
        const mlPer = { oz: mlPerOz, quart: mlPerQuart, gallon: mlPerGallon, ml: 1, liter: mlPerLiter };
        const decimals = { ml: 2, liter: 3, oz: 2, gallon: 3 };
        const amount = parseFloat(resinVolumeInput.value);
        if (mapped && amount > 0) {
            const amountMl = amount * mlPer[currentVolumeUnitValue];
            resinVolumeInput.value = String(Number((amountMl / mlPer[mapped]).toFixed(decimals[mapped])));
        }
        volumeUnitSelect.value = mapped || defaultUnit;
    }

    calculateMEKP(); 
  }

  function calculateMEKP() {
    const resinAmount = parseFloat(resinVolumeInput.value) || 0;
    const selectedVolumeUnit = volumeUnitSelect.value;
    let temp = parseFloat(ambientTempInput.value);
    const selectedTempUnit = tempUnitSelect.value;
    const useDuratec = usingDuratecCheckbox.checked;
    let customPercentage = parseFloat(customPercentageSlider.value);

    if (customPercentageValueSpan) {
        customPercentageValueSpan.textContent = `${customPercentage.toFixed(2)}%`;
    }

    let tempC = NaN;
    if (!isNaN(temp)) {
        tempC = (selectedTempUnit === "fahrenheit") ? window.CC_CONVERT.fToC(temp) : temp;
    }

    let mekpPercentage = 0;
    let percentageSource = "temperature";

    if (useDuratec) {
      mekpPercentage = 2.0;
      percentageSource = "Duratec override";
      customPercentageSlider.disabled = true;
    } else {
      customPercentageSlider.disabled = false;
      mekpPercentage = customPercentage;
      percentageSource = "slider";
    }
    
    if(pctSourceSpan) pctSourceSpan.textContent = percentageSource;

    let resinMl = 0;
    switch (selectedVolumeUnit) {
      case "oz": resinMl = resinAmount * mlPerOz; break;
      case "quart": resinMl = resinAmount * mlPerQuart; break;
      case "gallon": resinMl = resinAmount * mlPerGallon; break;
      case "ml": resinMl = resinAmount; break;
      case "liter": resinMl = resinAmount * mlPerLiter; break;
    }

    const mekpMl = resinMl * (mekpPercentage / 100);
    const mekpDrops = mekpMl / mlPerDrop;

    if (resinMl > 0) {
        let recommendedPct = "N/A";
        // The recommended percent as a number (null when the temperature is invalid).
        let recommendedNum = null;
        if (!isNaN(tempC)) {
            recommendedNum = getRecommendedMekpPercent(tempC);
            recommendedPct = (recommendedNum === 3.0) ? "3.0% (Caution!)" : `${recommendedNum.toFixed(1)}%`;
            mekpRecommendedP.textContent = `Recommended MEKP % (based on ${temp.toFixed(0)}°${selectedTempUnit === 'fahrenheit' ? 'F' : 'C'}): ${recommendedPct}`;
        } else {
            mekpRecommendedP.textContent = "Recommended MEKP % (based on temperature): Enter Temp";
        }
        
        mekpPercentageP.textContent = `Using ${mekpPercentage.toFixed(2)}% (${percentageSource})`;
        mekpCcsP.textContent = `MEKP Volume: ${mekpMl.toFixed(1)} cc (mL)`;
        mekpDropsP.textContent = `MEKP Drops: ${mekpDrops.toFixed(0)} drops`;

        if (!isNaN(tempC) && tempC < 15.6) {
            tempAdviceP.textContent = "Warning: Temperature is below 60°F (15.6°C). Curing may be significantly slowed or inhibited. Consider warming the workspace or materials.";
            tempAdviceP.style.display = "block";
        } else {
            tempAdviceP.style.display = "none";
        }

        displayAffiliateLinks();

        // ── Analytics: log this calculation (fire-and-forget) ──
        // Only logs when the user has entered a real resin amount; temperature is not required.
        if (typeof logCalculation === 'function' && resinAmount > 0) {
          const CC = window.CC_UNITS;
          // Volume-unit select values ("oz" etc.) -> shared vocabulary; "oz" is fluid ounces (FLOZ).
          const volumeUnitMap = { oz: CC.FLOZ, quart: CC.QT, gallon: CC.GAL, ml: CC.ML, liter: CC.L };
          const _ccInputs = {
            resinAmount:      { value: resinAmount, unit: volumeUnitMap[selectedVolumeUnit], base: resinMl, baseUnit: CC.ML },
            temperature:      isNaN(tempC)
              ? null
              : { value: temp, unit: (selectedTempUnit === 'fahrenheit' ? CC.F : CC.C), base: tempC, baseUnit: CC.C },
            usingDuratec:     useDuratec,
            mekpPercentage:   { value: mekpPercentage, unit: CC.PCT },
            percentageSource: percentageSource
          };
          const _ccResults = {
            mekpVolume:  { value: mekpMl, unit: CC.ML },
            mekpDrops:   { value: mekpDrops, unit: CC.DROPS },
            // The number getRecommendedMekpPercent() returned, or null if temp was invalid.
            recommended: (recommendedNum === null) ? null : { value: recommendedNum, unit: CC.PCT }
          };
          logCalculation('mekp', _ccInputs, _ccResults);
          // Cached for Print/Email Me.
          window._ccLastCalc = { calculator: 'mekp', inputs: _ccInputs, results: _ccResults };
        }

        if (typeof ChemCalcPrintLetterhead !== 'undefined') {
          ChemCalcPrintLetterhead.render({
            docTitle: 'MEKP Calculator — Mix Results',
            pageSlug: 'mekpcalc',
            recap: [
              { label: 'Batch Volume', value: resinAmount ? (resinAmount + ' ' + ({oz:'oz',quart:'qt',gallon:'gal',ml:'mL',liter:'L'}[selectedVolumeUnit] || selectedVolumeUnit)) : '—' },
              { label: 'Ambient Temperature', value: !isNaN(temp) ? (temp.toFixed(0) + '°' + (selectedTempUnit === 'fahrenheit' ? 'F' : 'C')) : '—' },
              { label: 'MEKP Method', value: useDuratec ? 'Duratec 904-001 (locked 2%)' : 'Custom percentage' }
            ],
            primary: { label: 'Add this much MEKP catalyst', value: mekpMl.toFixed(1), unit: 'cc', sub: '≈ ' + mekpDrops.toFixed(0) + ' drops' },
            compare: [
              { label: 'Recommended (by temp)', value: recommendedPct },
              { label: 'Percentage used', value: mekpPercentage.toFixed(2) + '%' }
            ],
            // the drops note from the screen, then the cold warning
            advisory: [(document.getElementById('mekpDropsNote') || {}).textContent, (!isNaN(tempC) && tempC < 15.6)
              ? 'Warning: Temperature is below 60°F (15.6°C). Curing may be significantly slowed or inhibited. Consider warming the workspace or materials.'
              : ''].filter(Boolean).join(' '),
            disclaimer: 'Reference only — always confirm cure characteristics against your resin manufacturer’s technical data sheet. Recalculate before every batch; temperature and catalyst percentage both change gel time.'
          });
        }
    } else {
        mekpRecommendedP.textContent = "Recommended MEKP % (based on temperature): —";
        mekpPercentageP.textContent = "Using: —";
        mekpCcsP.textContent = "MEKP Volume: —";
        mekpDropsP.textContent = "MEKP Drops: —";
        tempAdviceP.style.display = "none";
        if (affiliateLinksList) affiliateLinksList.innerHTML = "";

        if (typeof ChemCalcPrintLetterhead !== 'undefined') {
          ChemCalcPrintLetterhead.render({
            docTitle: 'MEKP Calculator — Mix Results',
            pageSlug: 'mekpcalc',
            recap: [
              { label: 'Batch Volume', value: '—' },
              { label: 'Ambient Temperature', value: '—' },
              { label: 'MEKP Method', value: useDuratec ? 'Duratec 904-001 (locked 2%)' : 'Custom percentage' }
            ],
            primary: { label: 'Add this much MEKP catalyst', value: '—', unit: 'cc', sub: '' },
            compare: [
              { label: 'Recommended (by temp)', value: '—' },
              { label: 'Percentage used', value: '—' }
            ],
            advisory: '',
            disclaimer: 'Reference only — always confirm cure characteristics against your resin manufacturer’s technical data sheet. Recalculate before every batch; temperature and catalyst percentage both change gel time.'
          });
        }
    }
  }

  // Base item: the MEKP catalyst volume/drops this calculator computes; the resin-kit links in job.keys are generic suggestions.
  var MEKP_BASE_KEYS = ['mekp_catalyst_8oz_236cc'];
  var MEKP_ALLOWED_BUCKETS = ['PPE', 'Prep & Masking', 'Filling & Fairing', 'Mixing', 'Application', 'Finishing'];

  function displayAffiliateLinks() {
    if (!affiliateLinksList || typeof affiliateLinksData === "undefined") {
      if (affiliateLinksContainer) affiliateLinksContainer.style.display = "none";
      return;
    }

    affiliateLinksList.innerHTML = "";
    // Curated selection: job.keys is the explicit list this calculator needs; cleanupKeys are the chemistry-specific post-work solvents.
    const job = {
      isResinJob: false,
      identityTags: [],
      keys: [
        'mekp_catalyst_8oz_236cc',
        'polyester_resin_1gallon_kit_with_mekp',
        'white_gel_coat_1gallon_kit_with_wax_and_mekp',
        'white_gel_coat_1quart_kit_with_wax_and_mekp',
        'duratec_resin_and_gel_coat_additive_for_tackfree_curingmy_favorite',
        '3m_performance_atomizing_heads_size_12_5pack_for_3m_paint_gun_for_gel_coat_repairs',
        '3m_performance_atomizing_heads_size_14_5pack_for_3m_paint_gun_for_gel_coat_repairs',
        '3m_performance_atomizing_heads_size_20_5pack_for_3m_paint_gun_for_gel_coat_repairs',
        'chip_brushes_1inch_24pack',
        'chip_brushes_2inch_36pack',
        'poly_resin_roller_covers_9inch_6pack',
        'roller_tray_with_liners_and_roller_frame_9inch_10pack',
        'fgci_vinylester_resin_1gallon_kit_with_4oz_mekp',
        'fgci_vinylester_resin_1quart_kit_with_1oz_mekp'
      ],
      cleanupKeys: ['denatured_alcohol_1gallon', 'denatured_alcohol_5gallon', 'acetone_5gallon'],
      respiratorKey: '3m_full_face_respirator_large_model_ultimate_fx_ff402_filter_kit_linked_below'
    };
    const linksToShow = Array.from(selectMaterialKeys(getCandidateRows(), job));

    const hasDisplayedLinks = renderGroupedMaterialLinks(affiliateLinksList, linksToShow, MEKP_BASE_KEYS, MEKP_ALLOWED_BUCKETS);
    if (affiliateLinksContainer) affiliateLinksContainer.style.display = hasDisplayedLinks ? "block" : "none";
  }

  const inputsToWatch = [
    resinVolumeInput,
    volumeUnitSelect,
    ambientTempInput,
    tempUnitSelect,
    usingDuratecCheckbox,
    customPercentageSlider
  ];

  inputsToWatch.forEach(el => {
    if (el) {
      el.addEventListener("input", calculateMEKP);
      el.addEventListener("change", calculateMEKP);
    }
  });

  if (unitSystemSelect) {
      unitSystemSelect.addEventListener("change", updateVolumeUnits);
  }

  updateVolumeUnits();

  const printButton = document.getElementById("printButton");
  const qrCodeContainer = document.getElementById("printQrCode");

  if (printButton && qrCodeContainer && typeof QRCode !== "undefined") {
    printButton.addEventListener("click", (event) => {
      event.preventDefault();
      if (window._ccLastCalc && typeof logCalculation === 'function') {
        logCalculation(window._ccLastCalc.calculator, window._ccLastCalc.inputs, window._ccLastCalc.results, true);
      }
      const pageUrl = window.location.href;
      // Looks up #printQrCode fresh at click time.
      const freshQrContainer = document.getElementById("printQrCode") || qrCodeContainer;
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
      if (!qrCodeContainer) console.error("QR code container not found");
      if (typeof QRCode === "undefined") console.error("QRCode library not loaded");
  }
});


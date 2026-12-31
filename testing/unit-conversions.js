// Unit conversions used by more than one calculator.
(function () {
  'use strict';
  window.CC_CONVERT = Object.freeze({
    KG_TO_LB: 2.20462,
    LB_TO_OZ: 16,
    cToF: function (celsius) { return (celsius * 9 / 5) + 32; },
    fToC: function (fahrenheit) { return (fahrenheit - 32) * 5 / 9; }
  });

  // A typed number times a factor, to six figures. Empty, zero, a minus or text comes back as it is.
  function times(text, factor) {
    var n = Number(text);
    return n > 0 ? String(Number((n * factor).toPrecision(6))) : text;
  }

  // Rewrites what was typed when Metric and Imperial change places, so the job stays the same.
  // A field is { input, unit, to: { metric: { unit: [partner, factor] }, imperial: { ... } } }. input is left out where
  // only a menu changes; factor is a number, or a function of the typed text. rebuild() is the page's own menu rebuild.
  // A field that still holds what the last switch wrote gets back exactly what stood there before it.
  window.CC_KEEP_JOB = function (fields) {
    var kept = [];
    return function (system, rebuild) {
      var stood = fields.map(function (f) { return { value: f.input ? f.input.value : '', unit: f.unit.value }; });
      rebuild();
      fields.forEach(function (f, i) {
        var was = stood[i], pair = f.to[system][was.unit], last = kept[i], now = was;
        if (pair) {
          if (last && last.wrote.value === was.value && last.wrote.unit === was.unit) now = last.stood;
          else now = { unit: pair[0], value: typeof pair[1] === 'function' ? pair[1](was.value) : times(was.value, pair[1]) };
          kept[i] = { stood: was, wrote: now };
        }
        if (f.input) f.input.value = now.value;
        f.unit.value = now.unit;
      });
    };
  };

  // CC_KEEP_JOB for a paint calculator: its amount, its two sides and its answer unit, with the factors of the page's
  // own table, cv[from][to].
  window.CC_KEEP_PAINT_JOB = function (cv, el) {
    var sides = {
      metric: { feet: ['meters', cv.feet.meters], inches: ['cm', cv.inches.meters * cv.meters.cm] },
      imperial: { meters: ['feet', cv.meters.feet], cm: ['inches', cv.cm.feet * cv.feet.inches] }
    };
    var volumes = {
      metric: { gallons: ['liters', cv.gallons.liters], quarts: ['ccs', cv.quarts.ccs], ounces: ['ccs', cv.ounces.ccs] },
      imperial: { liters: ['gallons', cv.liters.gallons], ccs: ['ounces', cv.ccs.ounces] }
    };
    var amounts = {
      metric: Object.assign({ squareFootage: ['squareMeters', cv.squareFootage.squareMeters] }, volumes.metric),
      imperial: Object.assign({ squareMeters: ['squareFootage', cv.squareMeters.squareFootage] }, volumes.imperial)
    };
    return window.CC_KEEP_JOB([
      { input: el.amount, unit: el.amountUnit, to: amounts },
      { input: el.length, unit: el.sideUnit, to: sides },
      { input: el.width, unit: el.sideUnit, to: sides },
      { unit: el.answerUnit, to: volumes }
    ]);
  };
})();

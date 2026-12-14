// Unit conversions used by more than one calculator. One copy of each factor: do not repeat these in a page script.
(function () {
  'use strict';
  window.CC_CONVERT = Object.freeze({
    KG_TO_LB: 2.20462,
    LB_TO_OZ: 16,
    cToF: function (celsius) { return (celsius * 9 / 5) + 32; },
    fToC: function (fahrenheit) { return (fahrenheit - 32) * 5 / 9; }
  });
})();

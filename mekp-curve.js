// mekp-curve.js
//
// Recommended MEKP % by ambient temperature (Celsius), used by the MEKP calculator and ClothCalc's
// polyester/vinylester catalyst estimate.
function getRecommendedMekpPercent(tempC) {
  if (typeof tempC !== "number" || isNaN(tempC)) return null;
  if (tempC >= 29.4) return 1.0;
  if (tempC >= 23.9) return 1.5;
  if (tempC >= 18.3) return 2.0;
  if (tempC >= 15.6) return 2.5;
  return 3.0; // Caution: cold-cure band (below 60°F/15.6°C)
}

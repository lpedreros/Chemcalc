/* Lettering Creator (lettering.html): the design controls, the live proof, true sizes and prices,
   the order of one or more pieces, the design link, the saved design and order, and the "Send your design"
   window. */
(function () {
  'use strict';

  /* ------------------------------------------------------------
     Prices, fees and rates, in dollars
     ------------------------------------------------------------ */
  var PRICE = {
    cutCast: { simple: 27, detailed: 33, fine: 47 },        // cast, one color: per sq ft
    cutCast225: { simple: 29, detailed: 35, fine: 49 },     // cast, two or more colors: per sq ft, per layer
    cutStandard: { simple: 22, detailed: 28, fine: 42 },    // ORACAL 651: per sq ft, per layer
    metallicLayers: 1.5,                                    // a metallic layer counts as this many layers
    printPerFoot: 80,                                       // printed vinyl, per foot
    orderFee: 60,                                           // added to a shipped set
    colorFee: 20,                                           // shipped: each layer after the first
    shipMinimum: 75,                                        // lowest shipped price of one set
    setSaving: 20,                                          // taken off for each set after the first
    shippingSmall: 15,                                      // shipping and handling, small lettering
    shippingLarge: 25,                                      // shipping and handling, large lettering
    nameSmall: { simple: 235, detailed: 300, fine: 450 },   // installed boat name, smaller package
    nameLarge: { simple: 400, detailed: 510, fine: 770 },   // installed boat name, larger package
    regInstalledLow: 100,                                   // installed registration, per layer per set
    regInstalledHigh: 150,
    portInstalledLow: 50,                                   // installed hailing port, per layer per set
    portInstalledHigh: 75,
    laborPerHour: 100,
    halfDownOver: 500,                                      // installed jobs over this need half down to book
    measureVisit: 75,                                       // measuring on site, driving included
    driveNear: 25,                                          // driving to install, near ZIP codes
    driveFar: 75,                                           // driving to install, far ZIP codes
    roundTo: 5                                              // prices are rounded to this step
  };

  /* ------------------------------------------------------------
     Size limits: inches, except where named otherwise
     ------------------------------------------------------------ */
  var LIMIT = {
    capName: 3,               // smallest capital letters: boat name
    capPort: 3,               // hailing port
    capReg: 3,                // registration number
    capOther: 0.5,            // other lettering
    capDocumented: 4,         // documented vessel
    capGreatVibes: 10,        // cut Great Vibes on a boat
    fineBelow: 1,             // below this height, lettering is priced as fine detail
    heightCut: 28,            // tallest cut piece
    heightPrint: 58,          // tallest printed piece
    printRoll: 58,            // printed: width of the roll
    shipSmallHeight: 14,      // tallest lettering at the small shipping price
    shipLargeHeight: 24,      // tallest lettering at the large shipping price
    nameSmallWidth: 36,       // widest letters of the smaller installed package
    nameLargeWidth: 48,       // widest letters of the larger installed package
    nameSmallArea: 1.5,       // sq ft counted in the smaller package
    nameLargeArea: 2.7,       // sq ft counted in the larger package
    rangeCap: 6,              // tallest installed capitals with a price range: registration number and hailing port
    stretchMin: 0.6,
    stretchMax: 1.6,
    sets: 20,
    outlines: 3,
    nameLines: 2,
    otherLines: 10,
    lineChars: 28,
    otherLineChars: 60,
    pieces: 6                 // most pieces in one order
  };

  /* ------------------------------------------------------------
     The ZIP codes of the install area: near is Titusville to Daytona Beach; far is Ormond Beach,
     Port St. John, Cocoa, Rockledge, Cocoa Beach, Merritt Island and Cape Canaveral
     ------------------------------------------------------------ */
  var DRIVE = {
    near: '32780 32781 32782 32783 32796 32754 32775 32759 32141 32132 32168 32170 32169 32127 32128 32129 32123 32119 32114 32115 32116 32120 32121 32122 32125 32126 32198 32117 32124 32118',
    far: '32174 32173 32175 32176 32927 32959 32926 32922 32923 32953 32954 32952 32920 32931 32932 32955 32956'
  };

  var LIFE_YEARS = { standard: 4, metallic: 5, whiteBlack: 8, color: 6 };

  /* ------------------------------------------------------------
     Pieces, fonts, colors and choices
     ------------------------------------------------------------ */
  function inch(n) { return n === 0.5 ? '1/2' : String(n); }

  var TYPES = [
    { id: 'name', label: 'Boat name', min: LIMIT.capName, lines: LIMIT.nameLines, chars: LIMIT.lineChars, placeholder: 'Your boat name', sets: '1 set = one name', minSrc: 'our cut floor',
      rule: 'No legal minimum for an undocumented boat name. Our smallest capital letters are ' + inch(LIMIT.capName) + ' in. Documented boats need ' + inch(LIMIT.capDocumented) + ' in.' },
    { id: 'port', label: 'Hailing port', min: LIMIT.capPort, lines: 1, chars: LIMIT.lineChars, placeholder: 'City, ST', sets: '1 set = one hailing port', minSrc: 'our cut floor',
      rule: 'Hailing port is its own piece, on one line. Documented boats need it at least ' + inch(LIMIT.capDocumented) + ' in tall, marked together with the name (46 CFR 67.123).' },
    { id: 'reg', label: 'Registration number', min: LIMIT.capReg, lines: 1, chars: LIMIT.lineChars, placeholder: 'FL 1234 AB', sets: '1 set = port and starboard', minSrc: 'Florida law',
      rule: 'Florida: block letters at least ' + inch(LIMIT.capReg) + ' in tall, in a color that contrasts with the hull, on both sides of the forward half (F.S. 328.48). Script fonts are turned off.' },
    { id: 'other', label: 'Other lettering', min: LIMIT.capOther, lines: LIMIT.otherLines, chars: LIMIT.otherLineChars, placeholder: 'Your text', sets: '1 set = one copy', minSrc: 'our cut floor',
      rule: 'For anything that is not a boat name, hailing port or registration number. Letters go down to ' + inch(LIMIT.capOther) + ' in tall, in any font. Design it here and we send you a quote.' }
  ];

  // id, name, weight, block letters, detail level, the characters the font file holds
  var FONTS = [
    ['anton', 'Anton', 400, true, 'simple', '20-7E A0-FF 131 152-153 2BB-2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 329 2009 200B 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2191 2193 2212 2215'],
    ['bebas', 'Bebas Neue', 400, true, 'simple', '20-7E A0-FF 131 152-153 2BC 2C6 2DA 2DC 300-301 303-304 308 2002 200B 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 2044 20AC 2122 2212 2215'],
    ['russo', 'Russo One', 400, true, 'simple', '20-7E A0-FF 131 152-153 2C6 2DA 2DC 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 20AC 2122'],
    ['oswald', 'Oswald', 700, true, 'simple', '20-7E A0-AC AE-FF 102 131 152-153 2BB-2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2212 2215'],
    ['archivo', 'Archivo Black', 400, true, 'simple', '20-7E A0-FF 131 152-153 2C6 2DA 2DC 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2191 2193 2212 2215'],
    ['racing', 'Racing Sans One', 400, false, 'simple', '20-7E A0-FF 131 152-153 2BC 2C6 2DA 2DC 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 2044 20AC 2122 2212 2215'],
    ['alfa', 'Alfa Slab One', 400, false, 'simple', '20-7E A0-FF 131 152-153 2BB-2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 2009 200B 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2212 2215'],
    ['pirata', 'Pirata One', 400, false, 'detailed', '20-7E A0-BB BD BF-FF 131 152-153 2BC 2C6 2DA 2DC 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 2044 20AC 2122 2212 2215'],
    ['playfair', 'Playfair Display', 800, false, 'detailed', '20-7E A0-B4 B6-FF 102 131 152-153 2BB-2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 2009 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2191 2193 2212'],
    ['cinzel', 'Cinzel', 900, false, 'detailed', '20-7E A0-FF 102 131 152-153 2C6 2DA 2DC 300-301 303-304 308 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 2044 20AC 2122 2212 2215'],
    ['lobster', 'Lobster', 400, false, 'fine', '20-7E A0-FF 131 152-153 2BB-2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2212 2215'],
    ['pacifico', 'Pacifico', 400, false, 'fine', '20-7E A0-FF 131 152-153 2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 2044 20AC 2122 2212 2215'],
    ['oleo', 'Oleo Script', 700, false, 'fine', '20-7E A0-FF 131 152-153 2C6 2DA 2DC 2013-2014 2018-201A 201C-201E 2022 2039-203A 20AC'],
    ['yellowtail', 'Yellowtail', 400, false, 'fine', '20-7E A0-FF 131 152-153 2C6 2DA 2DC 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 2044 20AC 2122 2212 2215'],
    ['kaushan', 'Kaushan Script', 400, false, 'fine', '20-7E A0-FF 131 152-153 1FC 2BC 2C6 2DA 2DC 2013-2014 2018-201A 201C-201E 2022 2026 2039-203A 2044 20AC 2122 2212 2215'],
    ['vibes', 'Great Vibes', 400, false, 'fine', '20-7E A0-AC AE-FF 102 131 152-153 2BB-2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 329 2002 2009 200B 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2212 2215']
  ].map(function (f) {
    return {
      id: f[0], name: f[1], weight: f[2], block: f[3], tier: f[4],
      family: 'LC ' + f[1],
      file: f[1].toLowerCase().replace(/ /g, '-') + '-' + f[2] + '.woff2',
      minCap: f[0] === 'vibes' ? LIMIT.capGreatVibes : 0,
      ranges: f[5].split(' ').map(function (r) {
        var p = r.split('-'), a = parseInt(p[0], 16);
        return [a, p[1] ? parseInt(p[1], 16) : a];
      })
    };
  });
  var FONT_DIR = '/vendor/lettering-fonts/';

  function swatches(rows) { return rows.map(function (c) { return { code: c[0], name: c[1], hex: c[2] }; }); }

  var SOLID = swatches([
    ['220-10', 'White', '#FFFFFF'], ['220-12', 'Black', '#141414'], ['220-27', 'Navy', '#1B2A4A'], ['220-197', 'Light Navy', '#25385F'],
    ['220-397', 'Dark Blue', '#1E2F6B'], ['220-127', 'Boat Blue', '#1F4E9A'], ['220-87', 'Royal Blue', '#1D4AA8'], ['220-17', 'Vivid Blue', '#0072CE'],
    ['220-57', 'Olympic Blue', '#0B69B4'], ['220-107', 'Light Blue', '#6EA8DC'], ['220-96', 'Teal', '#00857C'], ['220-307', 'Dark Aqua', '#00727A'],
    ['220-357', 'Bermuda Blue', '#00A3AD'], ['220-46', 'Kelly Green', '#00843D'], ['220-56', 'Dark Green', '#1E4D2B'], ['220-66', 'Forest Green', '#23402E'],
    ['220-136', 'Lime Green', '#7AB648'], ['220-15', 'Bright Yellow', '#FFD100'], ['220-25', 'Sunflower', '#FFC20E'], ['220-105', 'Imitation Gold', '#C9A227'],
    ['220-14', 'Bright Orange', '#F26522'], ['220-134', 'Intense Orange', '#FF6A13'], ['220-53', 'Cardinal Red', '#B5121B'], ['220-13', 'Tomato Red', '#E03C31'],
    ['220-93', 'Imperial Red', '#C8102E'], ['220-58', 'Burgundy', '#6D1A2C'], ['220-29', 'Russet Brown', '#6B3A1E'], ['220-39', 'Tan', '#C8A97E'],
    ['220-49', 'Beige', '#D9C9A6'], ['220-100', 'Oyster', '#E6E1D3'], ['220-121', 'Light Grey', '#C8C9C7'], ['220-31', 'Medium Grey', '#8E9090'],
    ['220-41', 'Dark Grey', '#4B4F54'], ['220-48', 'Purple', '#5E2D82'], ['220-103', 'Magenta', '#C2185B'], ['220-22', 'Matte Black', '#222222'],
    ['220-347', 'Powder Blue', '#A7C6ED']
  ]);
  var METALLIC = swatches([
    ['220-120', 'Silver metallic', '#B9BCBF'], ['220-131', 'Gold metallic', '#C9A43A'], ['220-249', 'Champagne metallic', '#D8C7A2'],
    ['220-229', 'Copper metallic', '#B36A3C'], ['220-227', 'Bright Blue metallic', '#2C6FB7'], ['220-247', 'Petroleum Blue metallic', '#2E4F5E'],
    ['220-211', 'Charcoal metallic', '#4A4D50'], ['220-201', 'Slate metallic', '#6B7378'], ['220-208', 'Burgundy metallic', '#6E2233'],
    ['220-209', 'Dark Brown metallic', '#4E3426']
  ]);
  var PRINT = SOLID.concat(swatches([
    ['', 'Hot Pink', '#E91E8C'], ['', 'Sky', '#7FD3F7'], ['', 'Mint', '#8FE3C2'], ['', 'Lavender', '#B9A6E0'],
    ['', 'Coral', '#FF7F6B'], ['', 'Lemon', '#FFF176'], ['', 'Seafoam', '#5FC7B5'], ['', 'Chocolate', '#5A3A29']
  ]));
  var STANDARD = swatches([
    ['', 'White', '#FFFFFF'], ['', 'Black', '#111111'], ['', 'Dark Grey', '#4F5354'], ['', 'Middle Grey', '#8A8D8F'], ['', 'Light Grey', '#C4C6C8'],
    ['', 'Cream', '#F1E6C8'], ['', 'Beige', '#D8C3A0'], ['', 'Golden Yellow', '#F2B700'], ['', 'Yellow', '#FFD500'], ['', 'Orange', '#F07D00'],
    ['', 'Red', '#C8102E'], ['', 'Dark Red', '#8B1A1A'], ['', 'Burgundy', '#6A1B2A'], ['', 'Violet', '#5B2C83'], ['', 'Dark Blue', '#1F2A5C'],
    ['', 'King Blue', '#1D3F8F'], ['', 'Gentian Blue', '#0050A0'], ['', 'Brilliant Blue', '#0071BC'], ['', 'Azure Blue', '#3D8DD0'],
    ['', 'Ice Blue', '#9CC7E6'], ['', 'Turquoise', '#00A0A0'], ['', 'Dark Green', '#1E4A2E'], ['', 'Green', '#00843D'],
    ['', 'Lime-tree Green', '#8DBE3F'], ['', 'Brown', '#5A3A22'], ['', 'Light Brown', '#9A6B3F']
  ]);
  var EXTRA225 = swatches([
    ['225', 'Sapphire Blue', '#1F4FA0'], ['225', 'Intense Blue', '#003DA5'], ['225', 'Geranium', '#D22630'],
    ['225', 'Deep Mahogany Brown', '#4E2A1E'], ['225', 'Matte White', '#F4F4F2']
  ]);
  var LAYER_NAMES = ['White', 'Black', 'Matte Black', 'Medium Grey', 'Beige', 'Forest Green', 'Bright Yellow', 'Sunflower', 'Cardinal Red', 'Tomato Red', 'Burgundy', 'Vivid Blue', 'Imitation Gold', 'Navy'];
  var LAYERED = SOLID.filter(function (c) { return LAYER_NAMES.indexOf(c.name) >= 0; }).concat(EXTRA225);
  var LAYERED_METAL = METALLIC.filter(function (c) { return c.name === 'Silver metallic' || c.name === 'Gold metallic'; });
  var CAST_ALL = SOLID.concat(EXTRA225, METALLIC);

  function hexSet(list) { var s = {}; list.forEach(function (c) { s[c.hex] = true; }); return s; }
  var METAL_SET = hexSet(METALLIC);
  var LAYERED_SET = hexSet(LAYERED.concat(LAYERED_METAL));
  var CAST_SET = hexSet(CAST_ALL);
  var STANDARD_SET = hexSet(STANDARD);
  var IN_STOCK = { '#A7C6ED': true };
  var WHITE_BLACK = { '#FFFFFF': true, '#141414': true, '#222222': true };

  var HULLS = [
    ['White gelcoat', '#F3F4F1'], ['Off-white', '#E8E2D2'], ['Light grey', '#C9CDCF'], ['Light blue', '#A9C6DD'], ['Seafoam', '#BFD8CF'],
    ['Grey', '#8E989B'], ['Navy', '#1C2B45'], ['Red', '#8E1B1B'], ['Black', '#121516']
  ].map(function (h) { return { name: h[0], hex: h[1] }; });

  var SIZES = { thin: 0.04, medium: 0.07, thick: 0.1 };
  var SIZE_NAMES = { thin: 'Thin', medium: 'Medium', thick: 'Thick' };
  var DISTS = { near: 0.06, mid: 0.1, far: 0.15 };
  var STRENGTHS = { dark: 0.75, medium: 0.5, light: 0.25 };
  var DIRS = { tl: 'Up and left', tr: 'Up and right', bl: 'Down and left', br: 'Down and right' };
  var MATERIALS = { cast: 'Cast vinyl', cal: 'Standard vinyl (ORACAL 651)', print: 'Printed cast vinyl' };
  var DETAIL = { simple: 'Simple', detailed: 'Detailed', fine: 'Fine' };
  var FULFILL = { install: 'We install it', ship: 'Ship it to me' };

  function byId(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }

  /* ------------------------------------------------------------
     Color and number helpers
     ------------------------------------------------------------ */
  function rgb(h) { var n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function toHex(r) { return '#' + r.map(function (v) { return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'); }).join('').toUpperCase(); }
  function mix(a, b, t) { var x = rgb(a), y = rgb(b); return toHex(x.map(function (v, i) { return v + (y[i] - v) * t; })); }
  function nearest(h, pal) {
    var c = rgb(h), best = pal[0], bd = Infinity;
    pal.forEach(function (p) {
      var q = rgb(p.hex), d = Math.pow(c[0] - q[0], 2) + Math.pow(c[1] - q[1], 2) + Math.pow(c[2] - q[2], 2);
      if (d < bd) { bd = d; best = p; }
    });
    return best.hex;
  }
  function lum(h) {
    return rgb(h).map(function (v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); })
      .reduce(function (s, v, i) { return s + v * [0.2126, 0.7152, 0.0722][i]; }, 0);
  }
  function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function f2(n) { return (Math.round(n * 100) / 100).toString(); }
  function money(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function roundPrice(n) { return PRICE.roundTo * Math.round(n / PRICE.roundTo); }
  function metalBackground(h) { return 'linear-gradient(135deg, ' + mix(h, '#FFFFFF', 0.45) + ' 0%, ' + h + ' 50%, ' + mix(h, '#000000', 0.3) + ' 100%)'; }
  function zipDigits(value) { return value.replace(/[^0-9]/g, '').slice(0, 5); }
  // The price of driving to install at a ZIP code, or null outside the install area.
  function driveRate(zip) {
    if (DRIVE.near.split(' ').indexOf(zip) >= 0) return PRICE.driveNear;
    return DRIVE.far.split(' ').indexOf(zip) >= 0 ? PRICE.driveFar : null;
  }

  /* ------------------------------------------------------------
     Text rules
     ------------------------------------------------------------ */
  // Keeps a typed or linked text inside the piece's line and character limits.
  function cleanText(type, value) {
    var v = String(value).normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '');
    function cut(line) { return Array.from(line).slice(0, type.chars).join(''); }
    if (type.lines === 1) v = cut(v.replace(/\n/g, ' '));
    else v = v.split('\n').slice(0, type.lines).map(cut).join('\n');
    if (type.id === 'reg') v = cut(v.toUpperCase());
    return v;
  }

  function covers(font, code) {
    return font.ranges.some(function (r) { return code >= r[0] && code <= r[1]; });
  }
  function missingChars(font, value) {
    var out = [];
    Array.from(value).forEach(function (ch) {
      if (ch !== '\n' && !covers(font, ch.codePointAt(0)) && out.indexOf(ch) < 0) out.push(ch);
    });
    return out;
  }
  function withoutMissing(font, value) {
    return Array.from(value).filter(function (ch) { return covers(font, ch.codePointAt(0)); }).join('');
  }
  // How a character is named in a message: itself, or its code point when it cannot be seen.
  function charName(ch) {
    if (/^[\p{C}\p{Z}\p{M}]$/u.test(ch)) return 'character U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    return '\u201C' + ch + '\u201D';
  }
  function missingMessage(font, chars) {
    var names = chars.slice(0, 3).map(charName);
    if (chars.length > 3) names.push(chars.length - 3 + ' more');
    var list = names.length > 1 ? names.slice(0, -1).join(', ') + ' or ' + names[names.length - 1] : names[0];
    return font.name + ' has no ' + list + '. Use another character or pick another font.';
  }

  /* ------------------------------------------------------------
     The design
     ------------------------------------------------------------ */
  function defaultDesign() {
    return {
      type: 'name', documented: false,
      texts: { name: 'Second Wind', port: 'Miami, FL', reg: 'FL 1234 AB', other: 'Open daily\n9 am to 5 pm' },
      font: 'anton', spacing: 0, align: 'center',
      material: 'cast',
      fill: '#1B2A4A', fill2: '#0072CE', fillMode: 'solid',
      outlines: [{ size: 'medium', color: '#C9A227' }],
      shadow: { on: false, style: 'hard', dir: 'br', dist: 'mid', strength: 'medium', color: '#141414' },
      hull: '#F3F4F1',
      capIn: 6, sx: 1, locked: true,
      qty: 1, fulfill: 'install', inside: false
    };
  }

  function colorAllowed(material, h) {
    if (typeof h !== 'string' || !/^#[0-9A-F]{6}$/.test(h)) return false;
    if (material === 'print') return true;
    return !!(material === 'cal' ? STANDARD_SET : CAST_SET)[h];
  }
  function own(map, key) { return typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key); }

  // The design as it is written into a link (one piece) or into the saved copy (all four texts).
  function pack(s, forLink) {
    var d = {
      v: 1, t: s.type, d: s.documented ? 1 : 0, f: s.font, sp: s.spacing, al: s.align, m: s.material,
      c: s.fill, c2: s.fill2, fm: s.fillMode,
      o: s.outlines.map(function (o) { return [o.size, o.color]; }),
      sh: [s.shadow.on ? 1 : 0, s.shadow.style, s.shadow.dir, s.shadow.dist, s.shadow.strength, s.shadow.color],
      hu: s.hull, cap: s.capIn, sx: s.sx, lk: s.locked ? 1 : 0, q: s.qty, fu: s.fulfill, in: s.inside ? 1 : 0
    };
    if (forLink) d.x = s.texts[s.type];
    else d.texts = s.texts;
    return d;
  }

  // Reads a packed design. Each value that the page does not offer becomes the default.
  function unpack(d) {
    if (!d || typeof d !== 'object' || d.v !== 1) return null;
    var s = defaultDesign(), def = defaultDesign();
    if (byId(TYPES, d.t)) s.type = d.t;
    s.documented = d.d === 1;
    var type = byId(TYPES, s.type);
    if (typeof d.x === 'string') s.texts[s.type] = cleanText(type, d.x) || s.texts[s.type];
    if (d.texts && typeof d.texts === 'object') {
      TYPES.forEach(function (t) { if (typeof d.texts[t.id] === 'string') s.texts[t.id] = cleanText(t, d.texts[t.id]); });
    }
    var font = byId(FONTS, d.f);
    if (font && (s.type !== 'reg' || font.block)) s.font = font.id;
    if (typeof d.sp === 'number' && d.sp >= -0.06 && d.sp <= 0.4 && Math.abs(Math.round(d.sp * 50) - d.sp * 50) < 1e-9) s.spacing = Math.round(d.sp * 100) / 100;
    if (d.al === 'left' || d.al === 'center' || d.al === 'right') s.align = d.al;
    if (own(MATERIALS, d.m)) s.material = d.m;
    function color(value, fallback) {
      if (colorAllowed(s.material, value)) return value;
      return colorAllowed(s.material, fallback) ? fallback : nearest(fallback, STANDARD);
    }
    s.fill = color(d.c, def.fill);
    s.fill2 = color(d.c2, def.fill2);
    s.fillMode = s.material === 'print' && d.fm === 'gradient' ? 'gradient' : 'solid';
    if (Array.isArray(d.o)) {
      s.outlines = d.o.slice(0, LIMIT.outlines).filter(Array.isArray).map(function (o) {
        return { size: own(SIZES, o[0]) ? o[0] : 'medium', color: color(o[1], def.outlines[0].color) };
      });
    } else {
      s.outlines = s.outlines.map(function (o) { return { size: o.size, color: color(o.color, o.color) }; });
    }
    var sh = Array.isArray(d.sh) ? d.sh : [];
    s.shadow.on = sh[0] === 1;
    s.shadow.style = s.material === 'print' && sh[1] === 'soft' ? 'soft' : 'hard';
    if (own(DIRS, sh[2])) s.shadow.dir = sh[2];
    if (own(DISTS, sh[3])) s.shadow.dist = sh[3];
    if (own(STRENGTHS, sh[4])) s.shadow.strength = sh[4];
    s.shadow.color = color(sh[5], def.shadow.color);
    if (HULLS.some(function (h) { return h.hex === d.hu; })) s.hull = d.hu;
    if (typeof d.cap === 'number' && d.cap > 0 && d.cap <= 1000) s.capIn = d.cap;
    s.locked = d.lk !== 0;
    if (!s.locked && typeof d.sx === 'number' && d.sx >= LIMIT.stretchMin && d.sx <= LIMIT.stretchMax) s.sx = d.sx;
    if (typeof d.q === 'number' && d.q % 1 === 0 && d.q >= 1 && d.q <= LIMIT.sets) s.qty = d.q;
    if (own(FULFILL, d.fu)) s.fulfill = d.fu;
    s.inside = d.in === 1;
    return s;
  }

  function toBase64Url(value) {
    var bytes = new TextEncoder().encode(value), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromBase64Url(value) {
    var bin = atob(value.replace(/-/g, '+').replace(/_/g, '/')), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function designLink(d) {
    return location.origin + location.pathname + '#d=' + toBase64Url(JSON.stringify(pack(d, true)));
  }
  // The design a link holds, or null when the address holds none or it cannot be read.
  function designFromHash(hash) {
    if (typeof hash !== 'string' || hash.indexOf('#d=') !== 0 || hash.length > 6000) return null;
    try { return unpack(JSON.parse(fromBase64Url(hash.slice(3)))); } catch (e) { return null; }
  }

  var STORE_KEY = 'chemcalc-lettering-design';
  var ORDER_KEY = 'chemcalc-lettering-order';
  function savedDesign() {
    try { return unpack(JSON.parse(localStorage.getItem(STORE_KEY))); } catch (e) { return null; }
  }
  // The saved order: its pieces, the one being edited, the measuring choice and what was confirmed or sent.
  function savedOrder() {
    try {
      var d = JSON.parse(localStorage.getItem(ORDER_KEY));
      if (!d || d.v !== 1 || !Array.isArray(d.pieces)) return null;
      var list = d.pieces.slice(0, LIMIT.pieces).map(unpack).filter(Boolean);
      var at = typeof d.at === 'number' && list[d.at] ? d.at : 0;
      list.forEach(function (p) { p.fulfill = list[at].fulfill; });
      return { list: list, at: at, skip: d.skip === true, confirmed: typeof d.confirmed === 'string' ? d.confirmed : '',
        attempt: d.attempt && typeof d.attempt.id === 'string' && typeof d.attempt.sig === 'string' ? d.attempt : null };
    } catch (e) { return null; }
  }
  function saveDesign() {
    if (V.hold) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(pack(S, false)));
      if (!O.list.length && !V.skip && !V.attempt) localStorage.removeItem(ORDER_KEY);
      else {
        localStorage.setItem(ORDER_KEY, JSON.stringify({ v: 1, at: O.at, skip: V.skip, confirmed: V.confirmed, attempt: V.attempt,
          pieces: O.list.map(function (p) { return pack(p, false); }) }));
      }
    } catch (e) { /* storage is off or full */ }
  }

  // S is the design on screen. O holds the pieces of an order of more than one, and which of them is on screen.
  // V holds what is only on screen and is never linked: loose is true while S is a piece from a link and not one of O.
  var S = defaultDesign();
  var O = { list: [], at: 0 };
  var V = { target: 'fill', hDraft: null, wDraft: null, sizeMsg: '', pending: null, want: null, zip: '', hold: false, said: null, sayTimer: 0,
    note: '', loose: false, skip: false, confirmed: '', attempt: null, sending: false };
  var STOCK = null;          // the film and color pairs in stock, once the shop's list has answered
  var stockVersion = 0;

  /* ------------------------------------------------------------
     Measuring: the drawn pixels of each line, with the same font, kerning and
     spacing as the proof. Units are hundredths of an em.
     ------------------------------------------------------------ */
  var MEASURE_PX = 400;
  var probe = document.createElement('canvas');
  var pen = probe.getContext('2d', { willReadFrequently: true });
  var fontState = {};
  var inkCache = new Map();

  function setText(ctx, font, px, spacing) {
    ctx.font = font.weight + ' ' + px + 'px "' + font.family + '"';
    if ('letterSpacing' in ctx) ctx.letterSpacing = (spacing * px) + 'px';
    if ('textRendering' in ctx) ctx.textRendering = 'optimizeLegibility';
    if ('fontKerning' in ctx) ctx.fontKerning = 'normal';
  }

  // The parts a line is drawn in: the whole line, or one character at a time, kerned by pairs,
  // where the canvas has no letter-spacing setting.
  function runs(ctx, line, px, spacing) {
    if (!spacing || 'letterSpacing' in ctx) return [{ t: line, x: 0 }];
    var chars = Array.from(line), out = [], x = 0;
    for (var i = 0; i < chars.length; i++) {
      if (i) x += ctx.measureText(chars[i - 1] + chars[i]).width - ctx.measureText(chars[i]).width + spacing * px;
      out.push({ t: chars[i], x: x });
    }
    return out;
  }

  function inkBox(font, line, spacing) {
    var key = font.id + '|' + spacing + '|' + line;
    var hit = inkCache.get(key);
    if (hit) return hit;
    var pad = Math.ceil(MEASURE_PX * 0.8);
    setText(pen, font, MEASURE_PX, spacing);
    var parts = runs(pen, line, MEASURE_PX, spacing), last = parts[parts.length - 1];
    var adv = last.x + pen.measureText(last.t).width;
    var k = Math.min(1, 7600 / (adv + 2 * pad));
    probe.width = Math.ceil((adv + 2 * pad) * k);
    probe.height = Math.ceil((MEASURE_PX * 1.6 + 2 * pad) * k);
    var px = MEASURE_PX * k, ox = pad * k, oy = (pad + MEASURE_PX * 1.1) * k;
    setText(pen, font, px, spacing);
    runs(pen, line, px, spacing).forEach(function (r) { pen.fillText(r.t, ox + r.x, oy); });
    var w = probe.width, h = probe.height, d = pen.getImageData(0, 0, w, h).data;
    var x0 = w, x1 = -1, y0 = -1, y1 = -1, x, y;
    function rowHasInk(row) {
      for (var i = row * w * 4 + 3, end = i + w * 4; i < end; i += 4) if (d[i] > 127) return true;
      return false;
    }
    for (y = 0; y < h; y++) if (rowHasInk(y)) { y0 = y; break; }
    var box;
    if (y0 < 0) {
      box = { l: 0, r: adv * k / px * 100, a: 0, d: 0 };
    } else {
      for (y = h - 1; y >= y0; y--) if (rowHasInk(y)) { y1 = y; break; }
      for (y = y0; y <= y1; y++) {
        var base = y * w * 4 + 3;
        for (x = 0; x < x0; x++) if (d[base + x * 4] > 127) { x0 = x; break; }
        for (x = w - 1; x > x1; x--) if (d[base + x * 4] > 127) { x1 = x; break; }
      }
      box = { l: (ox - x0) / px * 100, r: (x1 + 1 - ox) / px * 100, a: (oy - y0) / px * 100, d: (y1 + 1 - oy) / px * 100 };
    }
    if (inkCache.size > 400) inkCache.clear();
    inkCache.set(key, box);
    return box;
  }

  /* ------------------------------------------------------------
     Colors a design of more than one color is not offered in
     ------------------------------------------------------------ */
  function badLayers(m, S) {
    if (!m.layered225) return [];
    var layers = [{ label: 'Letters', hex: S.fill }];
    S.outlines.forEach(function (o, i) { layers.push({ label: 'Outline ' + (i + 1), hex: o.color }); });
    if (S.shadow.on) layers.push({ label: 'Shadow', hex: S.shadow.color });
    return layers.filter(function (t) { return !LAYERED_SET[t.hex]; });
  }
  function badMessage(m) {
    if (!m.bad.length) return '';
    // "on the letters", "on the shadow", "on outline 2"
    return m.bad.map(function (t) { return colorName(m, t.hex) + ' on ' + (t.label.indexOf('Outline') === 0 ? '' : 'the ') + t.label.toLowerCase(); }).join(' and ')
      + (m.bad.length === 1 ? ' is' : ' are') + ' not available when a design has more than one color. Pick another color, or switch to printed.';
  }

  /* ------------------------------------------------------------
     Sizes and price of one piece
     ------------------------------------------------------------ */
  function compute(S) {
    var type = byId(TYPES, S.type), font = byId(FONTS, S.font);
    var isPrint = S.material === 'print', isCast = S.material === 'cast', isStandard = S.material === 'cal';
    var isOther = type.id === 'other', isInstall = S.fulfill === 'install';
    var docOk = type.id === 'name' || type.id === 'port';
    var documented = docOk && S.documented;
    var baseMin = documented ? LIMIT.capDocumented : type.min;
    var fontMin = isPrint || isOther ? 0 : font.minCap;
    var minCap = Math.max(baseMin, fontMin);
    var minSrc = fontMin > baseMin ? 'thin strokes in ' + font.name : documented ? '46 CFR 67.123' : type.minSrc;
    var raw = S.texts[S.type], empty = !raw.trim().length;
    var missing = empty ? [] : missingChars(font, raw);
    var lines = (empty ? type.placeholder : raw).split('\n').slice(0, type.lines).map(function (t) { return withoutMissing(font, t) || ' '; });
    var loaded = fontState[font.id] === 'loaded';
    var m = {
      type: type, font: font, isPrint: isPrint, isCast: isCast, isStandard: isStandard, isOther: isOther, isInstall: isInstall,
      docOk: docOk, documented: documented, baseMin: baseMin, fontMin: fontMin, minCap: minCap, minSrc: minSrc,
      empty: empty, missing: missing, lines: lines, loaded: loaded, ready: loaded && !missing.length,
      maxH: isPrint ? LIMIT.heightPrint : LIMIT.heightCut
    };

    var metal = function (h) { return isCast && !!METAL_SET[h]; };
    m.isMetal = metal;
    var sh = S.shadow;
    m.layerCount = isPrint ? 1 : 1 + S.outlines.length + (sh.on ? 1 : 0);
    m.layerHexes = [S.fill].concat(S.outlines.map(function (o) { return o.color; }), sh.on ? [sh.color] : []);
    m.metalLayers = isPrint ? 0 : m.layerHexes.filter(metal).length;
    m.layered225 = isCast && m.layerCount > 1;
    m.sides = S.type === 'reg' ? 2 : 1;
    m.pieceCount = m.sides * S.qty;
    m.bad = badLayers(m, S);
    if (!loaded) return m;

    var capU = Math.max(1, inkBox(font, 'H', 0).a);
    var boxes = lines.map(function (t) { return inkBox(font, t, S.spacing); });
    var widths = boxes.map(function (b) { return b.l + b.r; });
    var maxW = Math.max.apply(null, widths);
    var ys = [];
    boxes.forEach(function (b, i) { ys.push(i === 0 ? 0 : ys[i - 1] + boxes[i - 1].d + 0.35 * capU + b.a); });
    var top = -boxes[0].a, bot = ys[ys.length - 1] + boxes[boxes.length - 1].d;
    var xs = boxes.map(function (b, i) {
      if (S.align === 'left' && lines.length > 1) return -maxW / 2 + b.l;
      if (S.align === 'right' && lines.length > 1) return maxW / 2 - b.r;
      return -widths[i] / 2 + b.l;
    });
    var cum = [], T = 0;
    S.outlines.forEach(function (o) { T += SIZES[o.size] * capU; cum.push(T); });
    var bx0 = -maxW / 2 - T, bx1 = maxW / 2 + T, by0 = top - T, by1 = bot + T;
    var dx = 0, dy = 0, blur = 0;
    if (sh.on) {
      var dd = DISTS[sh.dist] * capU;
      dx = (sh.dir[1] === 'r' ? 1 : -1) * dd;
      dy = (sh.dir[0] === 'b' ? 1 : -1) * dd;
      blur = isPrint && sh.style === 'soft' ? 0.05 * capU : 0;
      var mg = blur * 2.5;
      bx0 = Math.min(bx0, -maxW / 2 - T + dx - mg);
      bx1 = Math.max(bx1, maxW / 2 + T + dx + mg);
      by0 = Math.min(by0, top - T + dy - mg);
      by1 = Math.max(by1, bot + T + dy + mg);
    }
    var boxW = bx1 - bx0, boxH = by1 - by0;
    var kW = boxW / capU, kH = boxH / capU;
    var cap = Math.min(Math.max(S.capIn, minCap), m.maxH / kH);
    var sx = S.locked ? 1 : S.sx;
    var H = kH * cap, W = kW * cap * sx;

    var detail = cap < LIMIT.fineBelow ? 'fine' : font.tier;
    var pieceSq = W * H / 144;
    var rate = isPrint ? 0 : (isStandard ? PRICE.cutStandard : m.layered225 ? PRICE.cutCast225 : PRICE.cutCast)[detail];
    var units = m.layerCount - m.metalLayers + PRICE.metallicLayers * m.metalLayers;
    var cutTotal = units * pieceSq * rate * m.pieceCount;
    var lettersW = maxW / capU * cap * sx;
    var packages = [
      { maxW: LIMIT.nameSmallWidth, sqft: LIMIT.nameSmallArea, price: PRICE.nameSmall },
      { maxW: LIMIT.nameLargeWidth, sqft: LIMIT.nameLargeArea, price: PRICE.nameLarge }
    ];
    var pkg = null;
    if (isInstall && S.type === 'name') pkg = packages.filter(function (p) { return lettersW <= p.maxW; })[0] || null;
    var rangeType = isInstall && (S.type === 'reg' || S.type === 'port');
    var rangeInstall = rangeType && +cap.toFixed(2) <= LIMIT.rangeCap;
    var quoteInstall = (isInstall && S.type === 'name' && !pkg) || (rangeType && !rangeInstall);
    var usedIn = W <= LIMIT.printRoll ? Math.min(W, H) : W;
    var printTotal = usedIn * m.pieceCount / 12 * PRICE.printPerFoot;
    var pkgOne = 0;
    if (pkg) {
      var standardPkg = roundPrice(pkg.price[detail] - pkg.sqft * (PRICE.cutCast[detail] - PRICE.cutStandard[detail]));
      pkgOne = isPrint ? pkg.price.simple : (isStandard ? standardPkg : pkg.price[detail]) * units;
    }
    var forSets = function (one) { return one * S.qty - PRICE.setSaving * (S.qty - 1); };
    var oneSet = (isPrint ? printTotal : cutTotal) / S.qty;
    var shipPrice = forSets(Math.max(PRICE.shipMinimum, roundPrice(oneSet + PRICE.orderFee + PRICE.colorFee * (m.layerCount - 1))));
    var shipCost = H <= LIMIT.shipSmallHeight ? PRICE.shippingSmall : H <= LIMIT.shipLargeHeight ? PRICE.shippingLarge : null;

    m.capU = capU; m.boxes = boxes; m.ys = ys; m.xs = xs; m.cum = cum; m.T = T; m.dx = dx; m.dy = dy; m.blur = blur;
    m.bx0 = bx0; m.by0 = by0; m.boxW = boxW; m.boxH = boxH; m.kW = kW; m.kH = kH;
    m.cap = cap; m.sx = sx; m.H = H; m.W = W; m.ar = boxW * sx / boxH;
    m.detail = detail; m.area = W * H / 144 * m.pieceCount; m.shipCost = shipCost;

    var range = S.type === 'port' ? [PRICE.portInstalledLow, PRICE.portInstalledHigh] : [PRICE.regInstalledLow, PRICE.regInstalledHigh];
    if (quoteInstall || isOther) m.priceBig = 'Custom quote';
    else if (pkg) m.priceBig = money(S.qty > 1 ? roundPrice(forSets(pkgOne)) : pkgOne);
    else if (rangeInstall) m.priceBig = money(range[0] * units * S.qty) + ' to ' + money(range[1] * units * S.qty);
    else if (isInstall) m.priceBig = money(oneSet * S.qty) + ' + install';
    else m.priceBig = money(shipPrice);

    // why a piece has no price yet, when it has none
    var seen = V.skip ? 'see your design.' : 'measure your boat.';
    m.lead = isOther ? 'Every job is different, so we price this one after we see your design.'
      : quoteInstall ? (rangeType ? 'Installed letters over ' + LIMIT.rangeCap + ' in' : 'Installed names over ' + f2(LIMIT.nameLargeWidth / 12) + ' ft')
        + ' are quoted after we ' + seen : '';

    var insideNote = isOther && !isPrint && S.inside ? ' Cut mirrored for the inside of the glass. The proof shows how it reads from outside.' : '';
    var labor = money(PRICE.laborPerHour);
    if (isInstall) {
      m.priceLine2 = (pkg || rangeInstall || quoteInstall
        ? 'Removal of old lettering, repairs and prep, if needed, at ' + labor + ' per hour. '
        : 'Install, removal and prep at ' + labor + ' per hour' + (V.skip ? '. ' : ', estimated at the measuring visit. '))
        + 'Jobs over ' + money(PRICE.halfDownOver) + ' need half down to book. The rest is due when it\'s installed.' + insideNote;
    } else {
      m.priceLine2 = (isPrint ? 'Printed cast vinyl, one laminated piece' : (isStandard ? 'ORACAL 651' : 'Cast vinyl') + ', cut, weeded and masked, ready to apply') + '.' + insideNote;
    }
    return m;
  }

  var M = null;   // the sizes and price of the piece on screen

  /* ------------------------------------------------------------
     The order: its pieces and what they come to
     ------------------------------------------------------------ */
  function filled(d) { return !!d.texts[d.type].trim().length; }
  // The pieces of the order: the kept ones, or the one on screen.
  function kept() { return !V.loose && O.list.length ? O.list : [S]; }
  // Each piece that has text, with its sizes and price.
  function measured() {
    return kept().filter(filled).map(function (d) { return { d: d, m: d === S ? M : compute(d) }; });
  }
  function zipOf() { return V.zip.length === 5 ? V.zip : ''; }
  function amount(price) { return Number(price.replace(/[^0-9]/g, '')); }
  function range(low, high) { return low === high ? money(low) : money(low) + ' to ' + money(high); }

  // What the pieces come to together. Shipping, the measuring visit and the driving are charged once.
  function orderTotals(items) {
    var install = S.fulfill === 'install', zip = install ? zipOf() : '', rate = zip ? driveRate(zip) : null;
    // a piece with no size yet, its font not loaded or its text not typed, has no price to add
    var sized = items.filter(function (x) { return x.m.ready; });
    var priced = sized.filter(function (x) { return x.m.priceBig !== 'Custom quote'; });
    var low = 0, high = 0;
    priced.forEach(function (x) {
      var p = x.m.priceBig.split(' to ');
      low += amount(p[0]);
      high += amount(p[1] || p[0]);
    });
    var saving = priced.length > 1 ? PRICE.setSaving * (priced.length - 1) : 0;
    low -= saving;
    high -= saving;
    var t = {
      custom: priced.length < sized.length, saving: saving, shipping: null, driving: rate,
      measuring: rate !== null && !V.skip ? PRICE.measureVisit : null,
      shipQuote: !install && sized.some(function (x) { return x.m.shipCost === null; }),
      travelQuote: !!zip && rate === null
    };
    if (!install && !t.shipQuote && priced.length) t.shipping = Math.max.apply(null, sized.map(function (x) { return x.m.shipCost; }));
    t.big = priced.length ? range(low, high) + (t.custom ? ' + custom quote' : '') : 'Custom quote';

    // an install has no total until a ZIP code is typed, and none where the travel is quoted
    var extra = (t.shipping || 0) + (t.measuring || 0) + (t.driving || 0);
    var sums = priced.length && (install ? rate !== null : !t.shipQuote);
    t.total = sums ? range(low + extra, high + extra) + (t.custom ? ' + custom quote' : ' before tax') : '';

    var parts = [];
    if (t.shipping !== null) parts.push('+ ' + money(t.shipping) + ' shipping and handling');
    if (t.measuring !== null) parts.push('+ ' + money(t.measuring) + ' measuring visit');
    if (t.driving !== null) parts.push('+ ' + money(t.driving) + ' driving to install');
    var added = parts.length ? parts.join(' ') + '.' : '';
    var line = [];
    // one piece says why it has no price; so does an order in which no piece has one
    if (!priced.length || items.length === 1) line.push(items[0].m.lead);
    if (priced.length) {
      if (t.shipQuote) line.push('+ shipping and handling, quoted for lettering over ' + LIMIT.shipLargeHeight + ' in tall.');
      else line.push(added, t.total ? 'Total ' + t.total + '.' : '', t.travelQuote ? '+ travel, quoted for this ZIP code.' : '');
    } else if (install) {
      line.push(added);
    }
    t.line = line.filter(Boolean).join(' ');

    var allOther = items.every(function (x) { return x.m.isOther; });
    t.pays = !allOther && !install && !t.custom && !t.shipQuote;   // shipped, every piece and the shipping priced: paid right away
    t.cta = allOther ? 'Ask for a quote' : install ? 'Book install' : t.custom ? 'Ask for a quote' : t.shipQuote ? 'Get a shipping quote' : 'Order and pay';
    t.request = allOther ? 'Custom quote' : install ? 'Install booking' : t.custom ? 'Custom quote' : t.shipQuote ? 'Shipping quote' : 'Order request';
    return t;
  }

  // Why a piece cannot be sent, or nothing when it can.
  function whyOf(m) {
    if (fontState[m.font.id] === 'failed') return 'This font did not load. Reload the page, or pick another font.';
    if (!m.loaded) return 'Loading the font\u2026';
    if (m.empty) return 'Type your text to send this design.';
    if (m.missing.length) return missingMessage(m.font, m.missing);
    return badMessage(m);
  }

  /* ---------- in-stock colors ---------- */
  // The film and name a cast or standard color is cut from, as the shop's stock list names them.
  function stockKey(m, h) {
    var c = (m.isStandard ? STANDARD : CAST_ALL).filter(function (x) { return x.hex === h; })[0];
    if (!c) return '';
    var film = m.isStandard ? 651 : c.code === '225' || (m.layered225 && c.name !== 'Navy') ? 225 : 220;
    return film + '|' + c.name;
  }
  // The shop's list once it has answered; until then the colors built in here.
  function inStock(m, h) {
    if (m.isPrint) return false;
    if (STOCK) return !!STOCK[stockKey(m, h)];
    return m.isCast && !!IN_STOCK[h];
  }
  function supabaseClient() { return typeof _sb !== 'undefined' && _sb ? _sb : null; }
  function loadStock() {
    var sb = supabaseClient();
    if (!sb) return;
    Promise.resolve().then(function () { return sb.functions.invoke('lettering-order', { body: { action: 'stock' } }); }).then(function (res) {
      var data = res && res.data;
      if (!data || data.rolls !== true || !Array.isArray(data.in_stock)) return;
      STOCK = {};
      data.in_stock.forEach(function (x) { STOCK[x.film + '|' + x.color] = true; });
      stockVersion++;
      render();
    }).catch(function () { /* the built-in list stays */ });
  }

  /* ------------------------------------------------------------
     The proof
     ------------------------------------------------------------ */
  var shadowCanvas = document.createElement('canvas');

  // Draws the lines of one layer: an outline of the given width (0 for none) and the fill.
  function drawLayer(ctx, m, hex1, hex2, strokeW, dx, dy) {
    setText(ctx, m.font, 100, S.spacing);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    m.lines.forEach(function (line, i) {
      var x = m.xs[i] + dx, y = m.ys[i] + dy, paint = hex1;
      if (m.isMetal(hex1) || hex2) {
        paint = ctx.createLinearGradient(0, y - m.boxes[i].a, 0, y + m.boxes[i].d);
        paint.addColorStop(0, hex2 ? hex1 : mix(hex1, '#FFFFFF', 0.45));
        paint.addColorStop(0.5, hex2 ? mix(hex1, hex2, 0.5) : hex1);
        paint.addColorStop(1, hex2 ? hex2 : mix(hex1, '#000000', 0.3));
      }
      var parts = runs(ctx, line, 100, S.spacing);
      if (strokeW > 0) {
        ctx.strokeStyle = paint;
        ctx.lineWidth = strokeW;
        parts.forEach(function (r) { ctx.strokeText(r.t, x + r.x, y); });
      }
      ctx.fillStyle = paint;
      parts.forEach(function (r) { ctx.fillText(r.t, x + r.x, y); });
    });
  }

  function drawProof(canvas, m, maxHeight) {
    var room = canvas.parentElement.clientWidth;
    if (!room) return;
    if (!m.loaded) {
      canvas.width = 1; canvas.height = 1;
      canvas.style.width = '1px'; canvas.style.height = '1px';
      return;
    }
    var cssW = Math.min(room, Math.round(maxHeight * m.ar)), cssH = cssW / m.ar;
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    var ctx = canvas.getContext('2d');
    var kx = canvas.width / m.boxW, ky = canvas.height / m.boxH;
    function place(c) { c.setTransform(kx, 0, 0, ky, -m.bx0 * kx, -m.by0 * ky); }
    var sh = S.shadow;
    if (sh.on) {
      shadowCanvas.width = canvas.width;
      shadowCanvas.height = canvas.height;
      var sctx = shadowCanvas.getContext('2d');
      place(sctx);
      drawLayer(sctx, m, sh.color, null, 2 * m.T, m.dx, m.dy);
      ctx.save();
      ctx.globalAlpha = m.isPrint ? STRENGTHS[sh.strength] : 1;
      if (m.blur > 0) {
        // only the canvas shadow of the shadow layer lands on the proof: the layer itself is drawn off to the side
        var away = canvas.width + 200;
        ctx.shadowColor = sh.color;
        ctx.shadowBlur = 2 * m.blur * ky;
        ctx.shadowOffsetX = away;
        ctx.drawImage(shadowCanvas, -away, 0);
      } else {
        ctx.drawImage(shadowCanvas, 0, 0);
      }
      ctx.restore();
    }
    place(ctx);
    for (var k = S.outlines.length - 1; k >= 0; k--) drawLayer(ctx, m, S.outlines[k].color, null, 2 * m.cum[k], 0, 0);
    drawLayer(ctx, m, S.fill, m.isPrint && S.fillMode === 'gradient' ? S.fill2 : null, 0, 0, 0);
  }

  // The tallest a preview is drawn, in pixels, as the style sheet sets it for its box.
  function previewHeight(stage, fallback) { return parseFloat(getComputedStyle(stage).getPropertyValue('--lc-mh')) || fallback; }
  function drawProofs() {
    if (!M) return;
    drawProof(el.proof, M, previewHeight(el.stage, 200));
    drawProof(el.miniProof, M, previewHeight(el.miniStage, 66));
  }

  /* ------------------------------------------------------------
     Page elements
     ------------------------------------------------------------ */
  var el = {};
  function $(id) { return document.getElementById(id); }
  function all(selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); }
  function write(node, value) { if (node.textContent !== value) node.textContent = value; }
  function press(node, on) { node.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  function make(tag, className, value) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function pressSet(attr, value) {
    all('[data-' + attr + ']').forEach(function (b) { press(b, b.getAttribute('data-' + attr) === value); });
  }
  // Rebuilds a list only when what it lists changes. Otherwise its controls, and the focus, stay.
  function rebuild(node, key, build) {
    if (node.getAttribute('data-key') === key) return;
    node.setAttribute('data-key', key);
    node.textContent = '';
    build();
  }

  function colorName(m, h) {
    var list = m.isPrint ? PRINT : m.isStandard ? STANDARD : CAST_ALL;
    for (var i = 0; i < list.length; i++) if (list[i].hex === h) return list[i].name;
    return 'Custom ' + h;
  }
  function chip(m, h) { return m.isMetal(h) ? metalBackground(h) : h; }

  function setColor(h) {
    var t = V.target;
    if (t === 'fill') S.fill = h;
    else if (t === 'fill2') S.fill2 = h;
    else if (t === 'shadow') S.shadow.color = h;
    else if (S.outlines[+t.slice(1)]) S.outlines[+t.slice(1)].color = h;
    render();
  }
  function currentColor() {
    var t = V.target;
    if (t === 'fill') return S.fill;
    if (t === 'fill2') return S.fill2;
    if (t === 'shadow') return S.shadow.color;
    return (S.outlines[+t.slice(1)] || { color: S.fill }).color;
  }

  function applyMaterial(material, want) {
    function fix(h) {
      if (material === 'cal') return nearest(h, STANDARD);
      if (material === 'cast') return METAL_SET[h] ? h : nearest(h, SOLID);
      return METAL_SET[h] ? nearest(h, PRINT) : h;
    }
    S.material = material;
    S.fill = fix(S.fill);
    S.fill2 = fix(S.fill2);
    S.outlines = S.outlines.map(function (o) { return { size: o.size, color: fix(o.color) }; });
    S.shadow.color = fix(S.shadow.color);
    if (material !== 'print') {
      S.fillMode = 'solid';
      S.shadow.style = 'hard';
      if (V.target === 'fill2') V.target = 'fill';
    }
    if (material === 'print' && want === 'soft') { S.shadow.on = true; S.shadow.style = 'soft'; }
    if (material === 'print' && want === 'gradient') S.fillMode = 'gradient';
  }

  function askPrint(want) { V.pending = 'print'; V.want = want; render(); openConfirm(); }

  /* ---------- size entry ---------- */
  function clampCap(m, want) { return Math.min(Math.max(want, m.minCap), m.maxH / m.kH); }
  function sizeMessage(m, want) {
    if (want < m.minCap - 1e-6) return 'Smallest allowed: ' + f2(m.minCap * m.kH) + ' in tall, so capital letters stay ' + inch(m.minCap) + ' in (' + m.minSrc + ').';
    if (want > m.maxH / m.kH + 1e-6) return 'Largest we can ' + (m.isPrint ? 'print' : 'cut') + ' in one piece: ' + m.maxH + ' in tall.';
    return '';
  }
  function setByHeight(value) {
    V.hDraft = null;
    var m = M, n = parseFloat(value);
    if (m && m.ready && isFinite(n) && n > 0) {
      var want = n / m.kH, c = clampCap(m, want);
      if (!S.locked) S.sx = Math.min(LIMIT.stretchMax, Math.max(LIMIT.stretchMin, m.W / (m.kW * c)));
      S.capIn = c;
      V.wDraft = null;
      V.sizeMsg = sizeMessage(m, want);
    }
    render();
  }
  function setByWidth(value) {
    V.wDraft = null;
    var m = M, n = parseFloat(value);
    if (m && m.ready && isFinite(n) && n > 0) {
      V.hDraft = null;
      if (S.locked) {
        var want = n / m.kW;
        S.capIn = clampCap(m, want);
        V.sizeMsg = sizeMessage(m, want);
      } else {
        var x = n / (m.kW * m.cap), xc = Math.min(LIMIT.stretchMax, Math.max(LIMIT.stretchMin, x));
        S.sx = xc;
        V.sizeMsg = xc !== x ? 'Stretch is limited to ' + Math.round(LIMIT.stretchMin * 100) + ' to ' + Math.round(LIMIT.stretchMax * 100) + ' percent so letters stay readable.' : '';
      }
    }
    render();
  }

  /* ------------------------------------------------------------
     Drawing the page from the design
     ------------------------------------------------------------ */
  var composing = false;
  var saveTimer = null;

  function renderText(m) {
    var multi = m.type.lines > 1;
    el.textMultiRow.hidden = !multi;
    el.textSingleRow.hidden = multi;
    var box = multi ? el.textMulti : el.textSingle;
    write(multi ? el.textMultiLabel : el.textSingleLabel, m.type.label);
    box.rows = m.isOther ? 4 : 2;
    if (!composing && box.value !== S.texts[S.type]) box.value = S.texts[S.type];
    write(el.textHelp, m.isOther ? 'Press Enter for a new line. Up to ' + LIMIT.otherLines + ' lines, ' + LIMIT.otherLineChars + ' characters each.'
      : multi ? 'Press Enter for a second line. Only boat names can have two lines.'
      : 'One line. ' + (m.type.id === 'reg' ? 'Use spaces, like FL 1234 AB.' : 'Up to ' + LIMIT.lineChars + ' characters.'));
    var bad = m.missing.length ? missingMessage(m.font, m.missing) : '';
    write(el.missing, bad);
    el.missing.hidden = !bad;
    box.setAttribute('aria-invalid', bad ? 'true' : 'false');
  }

  function renderFonts(m) {
    var tile = m.lines[0];
    if (m.isOther && tile.length > 16) tile = tile.slice(0, 17).replace(/\s+\S*$/, '').slice(0, 16);
    FONTS.forEach(function (f) {
      var ui = el.fontButtons[f.id];
      var off = S.type === 'reg' && !f.block;
      var sample = withoutMissing(f, tile) || f.name;
      var size = 24;
      if (fontState[f.id] === 'loaded') {
        setText(pen, f, 100, 0);
        var box = pen.measureText(sample);
        size = Math.max(13, Math.min(30, Math.floor(11600 / Math.max(1, box.actualBoundingBoxLeft + box.actualBoundingBoxRight))));
      }
      write(ui.sample, sample);
      ui.sample.style.fontSize = size + 'px';
      var min = m.isPrint || m.isOther ? 0 : f.minCap;
      write(ui.caption, off ? f.name + ' \u00B7 not block letters' : min ? f.name + ' ' + min + ' in+' : f.name);
      ui.button.disabled = off;
      press(ui.button, f.id === S.font);
    });
  }

  function renderColors(m) {
    var sh = S.shadow;
    write(el.colorsHelp, m.isPrint ? 'Printed: any color, gradients and smooth shadows.'
      : m.isStandard ? 'ORACAL 651 colors. Each color is a separate cut layer.'
      : 'Cast vinyl colors, solid or metallic. Each color is a separate cut layer. Designs with more than one color have a shorter color list.');
    pressSet('fill', m.isPrint ? S.fillMode : 'solid');

    rebuild(el.outlines, String(S.outlines.length), function () {
      S.outlines.forEach(function (o, i) {
        var label = 'Outline ' + (i + 1);
        var row = make('div', 'lc-row lc-box');
        var head = make('div', 'lc-stack');
        head.appendChild(make('span', 'lc-row-title', label));
        head.appendChild(make('span', 'lc-mono-note'));
        var controls = make('div', 'lc-controls');
        var group = make('div', 'mp-unit-toggle lc-seg');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label + ' thickness');
        Object.keys(SIZES).forEach(function (size) {
          var b = make('button', 'mp-unit-btn', SIZE_NAMES[size]);
          b.type = 'button';
          b.setAttribute('data-size', size);
          b.addEventListener('click', function () { S.outlines[i].size = size; render(); });
          group.appendChild(b);
        });
        var remove = make('button', 'lc-remove', '\u00D7');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Remove ' + label);
        remove.addEventListener('click', function () {
          S.outlines.splice(i, 1);
          V.target = 'fill';
          render();
          el.addOutline.focus();
        });
        controls.appendChild(group);
        controls.appendChild(remove);
        row.appendChild(head);
        row.appendChild(controls);
        el.outlines.appendChild(row);
      });
    });
    S.outlines.forEach(function (o, i) {
      var row = el.outlines.children[i];
      write(row.querySelector('.lc-mono-note'), (m.ready ? f2(SIZES[o.size] * m.cap) + ' in wide \u00B7 ' : '') + colorName(m, o.color));
      Array.prototype.forEach.call(row.querySelectorAll('[data-size]'), function (b) { press(b, b.getAttribute('data-size') === o.size); });
    });

    var full = S.outlines.length >= LIMIT.outlines;
    el.addOutline.disabled = full;
    write(el.addOutline, full ? 'Up to ' + LIMIT.outlines + ' outlines' : '+ Add outline ' + (S.outlines.length + 1));

    pressSet('shadow', sh.on ? 'on' : 'off');
    el.shadowBody.hidden = !sh.on;
    pressSet('shstyle', sh.style);
    pressSet('shdir', sh.dir);
    pressSet('shdist', sh.dist);
    pressSet('shstrength', sh.strength);
    el.strengthRow.hidden = !m.isPrint;
    write(el.shadowNote, (m.ready ? 'Shadow distance at this size: ' + (DISTS[sh.dist] * m.cap).toFixed(2) + ' in (' : 'Shadow distance (')
      + Math.round(DISTS[sh.dist] * 100) + '% of capital height). It grows and shrinks with the letters.'
      + (m.isPrint ? ' Strength: ' + Math.round(STRENGTHS[sh.strength] * 100) + '%.' : ' Cut vinyl shadows are solid film, so strength applies to printed shadows only.'));

    var targets = [{ id: 'fill', label: m.isPrint && S.fillMode === 'gradient' ? 'Letters top' : 'Letters', hex: S.fill }];
    if (m.isPrint && S.fillMode === 'gradient') targets.push({ id: 'fill2', label: 'Letters bottom', hex: S.fill2 });
    S.outlines.forEach(function (o, i) { targets.push({ id: 'o' + i, label: 'Outline ' + (i + 1), hex: o.color }); });
    if (sh.on) targets.push({ id: 'shadow', label: 'Shadow', hex: sh.color });
    if (!targets.some(function (t) { return t.id === V.target; })) V.target = 'fill';
    rebuild(el.targets, targets.map(function (t) { return t.label; }).join('|'), function () {
      targets.forEach(function (t) {
        var b = make('button', 'lc-target');
        b.type = 'button';
        var dot = make('span', 'lc-target-dot');
        dot.setAttribute('aria-hidden', 'true');
        b.appendChild(dot);
        b.appendChild(document.createTextNode(t.label));
        b.addEventListener('click', function () { V.target = t.id; render(); });
        el.targets.appendChild(b);
      });
    });
    targets.forEach(function (t, i) {
      var b = el.targets.children[i];
      b.firstChild.style.background = chip(m, t.hex);
      press(b, t.id === V.target);
    });

    var cur = currentColor();
    var title = m.isStandard ? 'ORACAL 651 colors' : m.isPrint ? 'Printed: any color' : m.layered225 ? 'Colors for multi-color designs' : 'Cast vinyl colors';
    write(el.paletteTitle, title);
    write(el.curName, colorName(m, cur));
    write(el.legend, m.isCast || (m.isStandard && STOCK) ? '\u25CF in stock \u00B7 screen colors are close, not exact' : 'Screen colors are close, not exact.');

    var bad = badMessage(m);
    el.bad.hidden = !bad;
    write(el.badText, bad);

    function fillPalette(node, list, key) {
      rebuild(node, key + '-' + stockVersion, function () {
        list.forEach(function (c) {
          var b = make('button', 'lc-swatch');
          b.type = 'button';
          var stocked = inStock(m, c.hex);
          var name = c.name + (stocked ? ', in stock' : '');
          b.setAttribute('aria-label', name);
          b.title = name;
          b.setAttribute('data-hex', c.hex);
          b.style.background = S.material === 'cast' && METAL_SET[c.hex] ? metalBackground(c.hex) : c.hex;
          b.style.color = lum(c.hex) > 0.4 ? '#04141A' : '#FFFFFF';
          if (stocked) b.textContent = '\u25CF';
          b.addEventListener('click', function () { setColor(c.hex); });
          node.appendChild(b);
        });
      });
      Array.prototype.forEach.call(node.children, function (b) { press(b, b.getAttribute('data-hex') === cur); });
    }
    el.palette.hidden = m.isPrint;
    el.palette.setAttribute('aria-label', title);
    if (!m.isPrint) fillPalette(el.palette, m.isStandard ? STANDARD : m.layered225 ? LAYERED : SOLID, S.material + (m.layered225 ? '-layered' : ''));
    el.metalBlock.hidden = !m.isCast;
    if (m.isCast) fillPalette(el.metal, m.layered225 ? LAYERED_METAL : METALLIC, m.layered225 ? 'layered' : 'all');
    el.pickRow.hidden = !m.isPrint;
    if (m.isPrint && el.pick.value !== cur.toLowerCase()) el.pick.value = cur.toLowerCase();
  }

  function renderSize(m) {
    var ready = m.ready;
    [el.height, el.width, el.hDown, el.hUp, el.wDown, el.wUp].forEach(function (n) { n.disabled = !ready; });
    var h = V.hDraft !== null ? V.hDraft : ready ? f2(m.H) : '';
    var w = V.wDraft !== null ? V.wDraft : ready ? f2(m.W) : '';
    if (el.height.value !== h) el.height.value = h;
    if (el.width.value !== w) el.width.value = w;
    el.locked.checked = S.locked;
    write(el.cap, ready ? f2(m.cap) : '\u2014');
    write(el.capNote, !ready ? 'the minimum is ' + inch(m.minCap) + ' in' : m.cap >= m.minCap ? 'meets the ' + inch(m.minCap) + ' in minimum' : 'below minimum');
    write(el.min, 'MIN ' + inch(m.minCap) + ' IN \u00B7 ' + m.minSrc.toUpperCase());
    var raised = m.fontMin > S.capIn ? m.font.name + ' has thin strokes, so its capital letters start at ' + m.fontMin + ' in. We raised your size to fit.' : '';
    var msg = V.sizeMsg || raised;
    write(el.sizeMsg, msg);
    el.sizeMsg.hidden = !msg;
    write(el.setNote, m.type.sets);
    write(el.qty, String(S.qty));
    el.qDown.disabled = S.qty <= 1;
    el.qUp.disabled = S.qty >= LIMIT.sets;
  }

  function renderProofPanel(m) {
    var ready = m.ready;
    var items = measured(), counted = items.length ? items : [{ d: S, m: m }];
    var sums = orderTotals(counted), priced = counted.every(function (x) { return x.m.ready; });
    var sh = S.shadow;
    var outer = S.outlines.length ? S.outlines[S.outlines.length - 1].color : S.fill;
    var low = Math.max(contrast(outer, S.hull), contrast(S.fill, S.hull)) < 3;
    var hull = HULLS.filter(function (h) { return h.hex === S.hull; })[0] || HULLS[0];
    var hullName = hull.name.toLowerCase();
    write(el.pill, low ? 'LOW CONTRAST' : m.documented ? 'MEETS COAST GUARD MINIMUM' : S.type === 'reg' ? 'MEETS FLORIDA MINIMUM' : 'ABOVE ' + inch(m.isOther ? m.minCap : LIMIT.capName) + ' IN FLOOR');
    el.pill.classList.toggle('is-low', low);
    el.pill.hidden = !ready;
    el.stage.style.background = S.hull;
    el.miniStage.style.background = S.hull;
    var label = 'Preview of ' + m.lines.join(' / ');
    el.proof.setAttribute('aria-label', label);
    el.miniProof.setAttribute('aria-label', label);
    write(el.dim, ready ? f2(m.W) + ' in wide \u00D7 ' + f2(m.H) + ' in tall' : '\u2014');
    var back = m.isOther ? 'Background color' : 'Hull color';
    write(el.backLabel, back + ' (preview only)');
    el.hulls.setAttribute('aria-label', back);
    Array.prototype.forEach.call(el.hulls.children, function (b) { press(b, b.getAttribute('data-hex') === S.hull); });
    el.low.hidden = !low;
    write(el.low, !low ? '' : S.type === 'reg' ? 'Hard to see on a ' + hullName + ' hull. Florida requires a color that contrasts with the hull.'
      : 'Hard to read on a ' + (m.isOther ? hullName.replace(' gelcoat', '') : hullName) + (m.isOther ? ' background' : ' hull') + '. Try a lighter or darker outer color.');

    write(el.statCap, ready ? f2(m.cap) + ' in' : '\u2014');
    write(el.statArea, ready ? f2(m.area) + ' sq ft' : '\u2014');
    write(el.statDetail, !ready ? '\u2014' : m.isPrint ? 'Printed' : DETAIL[m.detail]);
    write(el.statPieces, m.pieceCount + (m.sides === 2 ? ' (2 sides)' : ''));

    var lifeYears = m.isStandard ? LIFE_YEARS.standard : Math.min.apply(null, m.layerHexes.map(function (h) {
      return METAL_SET[h] ? LIFE_YEARS.metallic : WHITE_BLACK[h] ? LIFE_YEARS.whiteBlack : LIFE_YEARS.color;
    }));
    el.life.hidden = m.isPrint;
    write(el.life, 'Florida life: ' + (m.isStandard ? 'about ' : 'up to ') + lifeYears + ' years upright, about half on flat or sun-facing surfaces.' + (m.metalLayers ? ' Metallics: upright surfaces only.' : ''));

    write(el.piecesTitle, m.isPrint ? '1 PRINTED PIECE' : (m.layerCount === 1 ? '1 CUT LAYER, ' : m.layerCount + ' CUT LAYERS, EACH CUT, ') + 'WEEDED AND ' + (m.isInstall ? 'APPLIED' : 'MASKED'));
    var pieces = m.isPrint ? [{ label: 'Printed piece', name: 'all colors in one piece', bg: S.fill }]
      : [{ label: 'Letters', name: colorName(m, S.fill), bg: chip(m, S.fill) }].concat(
        S.outlines.map(function (o, i) { return { label: 'Outline ' + (i + 1), name: colorName(m, o.color), bg: chip(m, o.color) }; }),
        sh.on ? [{ label: 'Shadow', name: colorName(m, sh.color), bg: chip(m, sh.color) }] : []);
    el.pieces.textContent = '';
    pieces.forEach(function (p) {
      var item = make('li', 'lc-piece');
      var dot = make('span', 'lc-piece-dot');
      dot.setAttribute('aria-hidden', 'true');
      dot.style.background = p.bg;
      item.appendChild(dot);
      item.appendChild(make('span', 'lc-piece-label', p.label));
      item.appendChild(make('span', '', p.name));
      el.pieces.appendChild(item);
    });

    var price = priced ? sums.big : '\u2014';
    var line = priced ? sums.line : '';
    write(el.priceBig, price);
    write(el.priceLine, line);
    el.priceLine.hidden = !line;
    write(el.priceLine2, ready ? m.priceLine2 : '');
    el.priceLine2.hidden = !ready;
    var special = [];
    counted.forEach(function (x) {
      if (!x.m.isCast && !(x.m.isStandard && STOCK)) return;
      x.m.layerHexes.forEach(function (h) {
        var name = colorName(x.m, h);
        if (!inStock(x.m, h) && special.indexOf(name) < 0) special.push(name);
      });
    });
    el.orderNote.hidden = !special.length;
    write(el.orderNote, special.length ? 'Ordered for you: ' + special.join(', ') + '. Adds about 2 weeks for ordering and production.' : '');

    // every piece with text must be fit to send; a piece without text is left out
    var mine = whyOf(m), why = mine, list = kept();
    if (list.length > 1) {
      why = '';
      list.forEach(function (d, i) {
        if (why || !filled(d)) return;
        var found = whyOf(d === S ? m : compute(d));
        if (found) why = d === S ? found : 'Piece ' + (i + 1) + ': ' + found;
      });
      if (!items.length) why = 'Type your text to send this design.';
    }
    var ctaLabel = sums.cta;
    // the panel and the bar each have an order button: the same words, off for the same reason
    [el.cta, el.miniCta].forEach(function (button) {
      write(button, ctaLabel);
      button.disabled = !!why;
    });
    write(el.ctaNote, sums.pays ? 'You pay on Stripe\'s secure page. We check your design before we cut.'
      : 'No payment now. We confirm the design and the price with you first.');
    [el.ctaWhy, el.miniWhy].forEach(function (node) {
      node.hidden = !why;
      write(node, why);
    });

    write(el.miniPrice, price);
    write(el.miniSize, ready ? f2(m.W) + ' \u00D7 ' + f2(m.H) + ' in' : '\u2014');
    write(el.miniLine, line);
    el.miniLine.hidden = !line;

    // one more piece: after this one has text and can be sent, up to the order's limit
    var next = (V.loose ? O.list.length + 1 : Math.max(1, O.list.length)) + 1;
    var full = next > LIMIT.pieces;
    [el.add, el.miniAdd].forEach(function (button) {
      write(button, full ? 'Up to ' + LIMIT.pieces + ' pieces' : 'Add another piece');
      button.disabled = full || !!mine;
    });
    renderOrder(sums, priced);

    if (ready || V.said !== null) announce(ready ? 'Size ' + f2(m.W) + ' inches wide, ' + f2(m.H) + ' inches tall. Price ' + price + '.' : '');
  }

  /* ---------- "Your order" ---------- */
  function sizeText(m) { return f2(m.W) + ' x ' + f2(m.H) + ' in'; }
  function pieceTitle(d) { return byId(TYPES, d.type).label.toLowerCase(); }

  function itemRow(current, i) {
    var item = make('li', 'lc-item');
    if (current) item.setAttribute('aria-current', 'true');
    var info = make('div', 'lc-stack lc-item-info');
    info.appendChild(make('span', 'lc-item-title'));
    info.appendChild(make('span', 'lc-item-text'));
    info.appendChild(make('span', 'lc-item-meta'));
    var actions = make('div', 'lc-item-actions');
    function action(name, run) {
      var b = make('button', 'lc-item-btn', name);
      b.type = 'button';
      b.setAttribute('data-act', name.toLowerCase());
      b.addEventListener('click', function () { run(i); });
      actions.appendChild(b);
    }
    if (current) actions.appendChild(make('span', 'lc-item-now', 'Editing'));
    else action('Edit', editPiece);
    action('Remove', removePiece);
    item.appendChild(info);
    item.appendChild(actions);
    return item;
  }

  // The kept pieces with their sizes and prices, and what the order comes to line by line.
  function renderOrder(sums, priced) {
    var list = V.loose || O.list.length > 1 ? O.list : [];
    el.yours.hidden = !list.length;
    el.loose.hidden = !V.loose;
    rebuild(el.items, list.length + ':' + (V.loose ? -1 : O.at), function () {
      list.forEach(function (d, i) { el.items.appendChild(itemRow(!V.loose && i === O.at, i)); });
    });
    list.forEach(function (d, i) {
      var row = el.items.children[i], m = d === S ? M : compute(d), has = filled(d);
      var title = (i + 1) + '. ' + byId(TYPES, d.type).label;
      write(row.querySelector('.lc-item-title'), title);
      write(row.querySelector('.lc-item-text'), has ? d.texts[d.type].trim().replace(/\n+/g, ' / ') : 'No text yet');
      write(row.querySelector('.lc-item-meta'), has && m.ready ? f2(m.W) + ' \u00D7 ' + f2(m.H) + ' in \u00B7 ' + m.priceBig + (d.qty > 1 ? ' \u00B7 ' + d.qty + ' sets' : '') : '');
      Array.prototype.forEach.call(row.querySelectorAll('button'), function (b) {
        b.setAttribute('aria-label', b.textContent + ' piece ' + (i + 1) + ', ' + pieceTitle(d));
      });
    });
    var lines = [];
    // the totals are those of the pieces in the order, so none is shown beside a piece from a link
    if (list.length && !V.loose && priced && measured().length) {
      if (sums.saving) lines.push(['Same order: -' + money(sums.saving)]);
      if (sums.shipQuote) lines.push(['Shipping and handling: quoted']);
      else if (sums.shipping !== null) lines.push(['Shipping and handling: ' + money(sums.shipping)]);
      if (sums.measuring !== null) lines.push(['Measuring visit: ' + money(sums.measuring) + ', driving included']);
      if (sums.driving !== null) lines.push(['Driving to install: ' + money(sums.driving)]);
      if (sums.travelQuote) lines.push(['Travel: quoted']);
      if (sums.total) lines.push(['Total: ' + sums.total, 'lc-sum-total']);
    }
    rebuild(el.sums, lines.map(function (l) { return l[0]; }).join('|'), function () {
      lines.forEach(function (l) { el.sums.appendChild(make('li', l[1] || '', l[0])); });
    });
  }

  /* ---------- the pieces of the order ---------- */
  function showPiece() {
    V.target = 'fill';
    V.hDraft = V.wDraft = null;
    V.sizeMsg = '';
    V.hold = false;
    V.said = '';
  }
  function focusText() {
    var box = byId(TYPES, S.type).lines > 1 ? el.textMulti : el.textSingle;
    box.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'center' });
  }
  function copyOf(d) { return unpack(pack(d, false)); }

  // Keeps the piece on screen and starts the next one with its font, vinyl, colors and delivery and no text.
  function addPiece() {
    if (el.add.disabled) return;
    if (V.loose) { O.list.push(S); V.loose = false; }
    else if (!O.list.length) O.list = [S];
    var held = O.list.map(function (d) { return d.type; });
    var type = ['name', 'reg', 'port'].filter(function (id) { return held.indexOf(id) < 0; })[0] || S.type;
    var piece = copyOf(S);
    piece.type = type;
    piece.texts = { name: '', port: '', reg: '', other: '' };
    piece.qty = 1;
    piece.capIn = type === 'name' ? defaultDesign().capIn : byId(TYPES, type).min;
    if (type === 'reg' && !byId(FONTS, piece.font).block) piece.font = 'anton';
    O.list.push(piece);
    O.at = O.list.length - 1;
    S = piece;
    showPiece();
    V.note = 'Piece ' + O.list.length + ' added, ' + pieceTitle(piece) + '. Type its text. ';
    render();
    focusText();
  }

  function editPiece(i) {
    // a piece left without text is dropped when another is opened
    if (!V.loose && O.list[O.at] && !filled(O.list[O.at]) && i !== O.at) {
      O.list.splice(O.at, 1);
      if (i > O.at) i--;
    }
    S = O.list[i];
    O.at = i;
    V.loose = false;
    if (O.list.length < 2) { O.list = []; O.at = 0; }
    showPiece();
    V.note = 'Editing piece ' + (i + 1) + ', ' + pieceTitle(S) + '. ';
    render();
    focusText();
  }

  function removePiece(i) {
    var title = pieceTitle(O.list[i]);
    O.list.splice(i, 1);
    if (O.at > i || O.at >= O.list.length) O.at = Math.max(0, O.at - 1);
    if (!V.loose) S = O.list[O.at];
    else if (!O.list.length) V.loose = false;
    if (!V.loose && O.list.length < 2) { O.list = []; O.at = 0; }
    showPiece();
    V.note = 'Piece ' + (i + 1) + ', ' + title + ', removed. ';
    render();
    var next = el.items.querySelector('button');
    (next && !el.yours.hidden ? next : el.add.getClientRects().length ? el.add : el.miniAdd).focus();
  }

  function backToOrder() {
    V.loose = false;
    S = O.list[O.at] || O.list[0];
    if (O.list.length < 2) { O.list = []; O.at = 0; }
    showPiece();
    render();
    focusText();
  }

  // Screen readers hear the size and price one second after the last change. The first ones, shown as the
  // page loads, are not spoken.
  function announce(text) {
    if (text === V.said) return;
    var first = V.said === null;
    V.said = text;
    clearTimeout(V.sayTimer);
    if (!first) V.sayTimer = setTimeout(function () { write(el.say, V.note + text); V.note = ''; }, 1000);
  }

  // What measuring and driving cost: for the ZIP code typed, or for the whole area before one is.
  function travelNote() {
    var zip = zipOf(), rate = zip ? driveRate(zip) : null;
    var visit = V.skip ? '' : 'Measuring visit: ' + money(PRICE.measureVisit) + ', driving included.';
    if (!zip) {
      return (visit ? visit + ' ' : '') + 'Driving to install: ' + money(PRICE.driveNear) + ' from Titusville to Daytona Beach, ' + money(PRICE.driveFar)
        + ' for Ormond Beach, Port St. John, Cocoa, Rockledge, Cocoa Beach, Merritt Island and Cape Canaveral.';
    }
    if (rate === null) return 'This is outside our usual area, so we will quote the travel. We can also ship it to you.';
    return (visit ? visit + '\n' : '') + 'Driving to install: ' + money(rate) + '.';
  }

  function render() {
    var m = M = compute(S);
    all('[data-type]').forEach(function (b) {
      var t = byId(TYPES, b.getAttribute('data-type'));
      press(b, t.id === S.type);
      write(b.querySelector('.lc-choice-tag'), t.id === 'other' ? 'CUSTOM QUOTE' : 'MIN ' + inch(t.id === S.type ? m.baseMin : t.min) + ' IN');
    });
    el.docRow.hidden = !m.docOk;
    el.documented.checked = m.documented;
    el.insideRow.hidden = !(m.isOther && !m.isPrint);
    el.inside.checked = S.inside;
    write(el.rule, m.type.rule);

    renderText(m);
    renderFonts(m);
    write(el.spacing, (S.spacing >= 0 ? '+' : '') + Math.round(S.spacing * 100));
    el.align.hidden = m.lines.length < 2;
    pressSet('align', S.align);

    pressSet('material', S.material);
    write(el.vinylNote, m.isStandard && m.isOther ? 'Good for flat glass and signs. ORAFOL rates Central Florida as a warm, humid zone: about 4 years upright and 2 on flat surfaces.'
      : m.isStandard ? 'ORAFOL rates Central Florida as a warm, humid zone: about 4 years upright and 2 on flat surfaces, against 6 in mild climates. Made for flat surfaces, not curves or rivets. Cast lasts longer on a boat.'
      : m.isPrint ? 'Printed on wrap film, the kind used on vehicle and boat wraps, then laminated.'
      : (m.isOther ? 'Cast vinyl lasts longest outdoors.' : 'Cast vinyl is our pick for every boat.') + ' Metallics are for upright surfaces only.');

    renderColors(m);
    renderSize(m);

    pressSet('fulfill', S.fulfill);
    el.zipBlock.hidden = !m.isInstall;
    el.shipText.hidden = m.isInstall;
    el.measureVisit.checked = !V.skip;
    el.measureSkip.checked = V.skip;
    el.visitText.hidden = V.skip;
    write(el.installSub, (V.skip ? 'We make it and install it on site.' : 'We measure, make and install it on site.') + ' Cape Canaveral to Ormond Beach.');
    write(el.zipLabel, m.isOther ? 'Where is the job? (ZIP code)' : 'Where is the boat? (ZIP code)');
    if (el.zip.value !== V.zip) el.zip.value = V.zip;
    var note = m.isInstall ? travelNote() : '';
    write(el.zipNote, note);
    el.zipNote.hidden = !note;

    renderProofPanel(m);
    drawProofs();
    settle();

    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDesign, 200);
  }

  /* ------------------------------------------------------------
     The bar's height, the scrolling job specs and the floating buttons
     ------------------------------------------------------------ */
  var settling = false;
  // Takes the layout's measures once the page has been drawn.
  function settle() {
    if (settling) return;
    settling = true;
    requestAnimationFrame(function () {
      settling = false;
      measureBar();
      markScroll();
      clearFloating();
    });
  }
  // The style sheet places what sits under the bar by the bar's height.
  function measureBar() {
    var height = el.mini.offsetHeight + 'px';
    if (el.main.style.getPropertyValue('--lc-bar-h') !== height) el.main.style.setProperty('--lc-bar-h', height);
  }
  // The job specs take the keyboard's focus while they hold more than they show.
  function markScroll() {
    var more = el.specs.scrollHeight > el.specs.clientHeight + 1 && getComputedStyle(el.specs).overflowY === 'auto';
    [['tabindex', '0'], ['role', 'region'], ['aria-label', 'Job details']].forEach(function (a) {
      if (more) el.specs.setAttribute(a[0], a[1]);
      else el.specs.removeAttribute(a[0]);
    });
  }
  function textBoxes(node) {
    var range = document.createRange();
    range.selectNodeContents(node);
    return Array.prototype.slice.call(range.getClientRects());
  }
  // Hides the Donate and chat buttons while they would lie over a preview, a price or a button that orders
  // or leads to ordering, and while a window of this page is open.
  function clearFloating() {
    var keep = [];
    [el.stage, el.miniStage, el.cta, el.miniCta, el.add, el.miniAdd, el.review].forEach(function (node) { keep.push(node.getBoundingClientRect()); });
    [el.priceBig, el.priceLine, el.miniPrice, el.miniLine].forEach(function (node) { keep = keep.concat(textBoxes(node)); });
    all('.fab-donate, #chatbot-toggle').forEach(function (button) {
      var b = button.getBoundingClientRect(), gap = 4;
      var left = b.right - b.height;   // the round resting size: the button widens only while pointed at or focused
      button.classList.toggle('lc-fab-away', !!dialog || keep.some(function (r) {
        return r.width > 0 && r.height > 0 && r.left < b.right + gap && r.right > left - gap && r.top < b.bottom + gap && r.bottom > b.top - gap;
      }));
    });
  }

  /* ------------------------------------------------------------
     Dialog windows
     ------------------------------------------------------------ */
  var dialog = null;   // { overlay, back, onClose }

  function focusables(node) {
    return Array.prototype.filter.call(node.querySelectorAll('button, input, textarea, select, a[href]'), function (n) {
      return !n.disabled && n.type !== 'hidden' && n.getClientRects().length > 0;
    });
  }
  function openDialog(overlay, first, onClose) {
    if (dialog) return;
    dialog = { overlay: overlay, back: document.activeElement, onClose: onClose };
    overlay.style.display = 'flex';
    document.body.classList.add('lc-locked');
    first.focus();
    settle();
  }
  function closeDialog() {
    // the send window stays while an order is on its way
    if (!dialog || (V.sending && dialog.overlay === el.send)) return;
    var d = dialog;
    dialog = null;
    d.overlay.style.display = 'none';
    document.body.classList.remove('lc-locked');
    if (d.onClose) d.onClose();
    if (d.back && d.back.isConnected && d.back.focus) d.back.focus();
    settle();
  }
  function dialogKeys(e) {
    if (!dialog) return;
    if (e.key === 'Escape') { e.preventDefault(); closeDialog(); return; }
    if (e.key !== 'Tab') return;
    var list = focusables(dialog.overlay);
    if (!list.length) return;
    var first = list[0], last = list[list.length - 1], at = list.indexOf(document.activeElement);
    if (e.shiftKey && at <= 0) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (at < 0 || at === list.length - 1)) { e.preventDefault(); first.focus(); }
  }

  function openConfirm() {
    var print = V.pending === 'print';
    var metal = M && M.metalLayers;
    write(el.confirmTitle, print ? 'Switch to printed cast vinyl?' : 'Switch to cut vinyl?');
    write(el.confirmBody, print
      ? (V.want === 'soft' ? 'Smooth shadows need printed vinyl. ' : V.want === 'gradient' ? 'Gradients need printed vinyl. ' : '')
        + 'Printed lettering is one piece in full color, so it can have gradients and smooth shadows. Your colors and outlines move to printed vinyl.'
      : 'Cut vinyl is solid film. Each color becomes its own cut layer, installed separately, and the price is per layer.');
    write(el.confirmWarn, print
      ? (metal ? 'Metallic colors are not available in print. They change to the closest flat color.' : 'Metallics are cut vinyl only, not printed.')
      : 'Gradients and smooth shadows are removed. Colors change to the closest film color.');
    write(el.confirmOk, print ? 'Switch to printed' : 'Switch to cut vinyl');
    openDialog(el.confirm, el.confirmCancel, function () { V.pending = null; V.want = null; });
  }

  /* ------------------------------------------------------------
     Send your design
     ------------------------------------------------------------ */
  function colorLine(m, h) {
    var name = colorName(m, h);
    if (m.isPrint) return name.indexOf('Custom ') === 0 ? name : name + ' (' + h + ')';
    if (m.isStandard) return name + ' (ORACAL 651)';
    // a design of more than one color is cut from 225 film; Navy keeps its own film code
    var found = CAST_ALL.filter(function (c) { return c.hex === h; })[0];
    if (found && (found.code === '225' || (m.layered225 && name !== 'Navy'))) return name + ' (225 film)';
    return name + (found ? ' (' + found.code + ')' : '');
  }
  function describeColors(m, S) {
    var out = [];
    if (m.isPrint && S.fillMode === 'gradient') out.push('Letters: gradient, ' + colorLine(m, S.fill) + ' at the top to ' + colorLine(m, S.fill2) + ' at the bottom');
    else out.push('Letters: ' + colorLine(m, S.fill));
    S.outlines.forEach(function (o, i) {
      out.push('Outline ' + (i + 1) + ': ' + colorLine(m, o.color) + ', ' + o.size + ', ' + f2(SIZES[o.size] * m.cap) + ' in wide');
    });
    var sh = S.shadow;
    if (sh.on) {
      out.push('Shadow: ' + colorLine(m, sh.color) + ', ' + (sh.style === 'soft' ? 'smooth' : 'hard edge') + ', ' + DIRS[sh.dir].toLowerCase() + ', ' + sh.dist
        + ' distance (' + f2(DISTS[sh.dist] * m.cap) + ' in)' + (m.isPrint ? ', ' + sh.strength + ' strength (' + Math.round(STRENGTHS[sh.strength] * 100) + '%)' : ''));
    }
    return out.join('\n');
  }

  // The form's fields that say what one piece is.
  var PIECE_FIELDS = ['piece', 'text', 'font', 'size', 'vinyl', 'colors', 'sets', 'letterSpacing', 'alignment', 'documented', 'insideWindow', 'designLink'];
  function pieceFields(d, m) {
    return {
      piece: m.type.label,
      text: d.texts[d.type].replace(/\s+$/, ''),
      font: m.font.name,
      size: f2(m.W) + ' in wide \u00D7 ' + f2(m.H) + ' in tall, capital letters ' + f2(m.cap) + ' in',
      vinyl: MATERIALS[d.material],
      colors: describeColors(m, d),
      sets: String(d.qty),
      letterSpacing: (d.spacing >= 0 ? '+' : '') + Math.round(d.spacing * 100),
      alignment: d.align.charAt(0).toUpperCase() + d.align.slice(1),
      documented: m.documented ? 'Yes' : 'No',
      insideWindow: m.isOther && !m.isPrint && d.inside ? 'Yes' : 'No',
      designLink: designLink(d)
    };
  }

  // Every piece of an order of several, written out with its design link, and what they come to.
  function writtenOrder(items, sums) {
    var blocks = items.map(function (x, i) {
      var f = pieceFields(x.d, x.m);
      return ['Piece ' + (i + 1) + ' of ' + items.length, f.piece + ': ' + f.text, 'Font: ' + f.font, 'Size: ' + f.size, 'Vinyl: ' + f.vinyl, f.colors,
        'Sets: ' + f.sets, 'Letter spacing: ' + f.letterSpacing, 'Alignment: ' + f.alignment, 'Documented: ' + f.documented,
        'Inside window: ' + f.insideWindow, 'Price: ' + x.m.priceBig, 'Design: ' + f.designLink].join('\n');
    });
    var end = sums.saving ? ['Same order: -' + money(sums.saving)] : [];
    end.push('Total: ' + (sums.total || sums.big));
    blocks.push(end.join('\n'));
    return blocks.join('\n\n');
  }

  // Fills the form that is posted when the shop's function cannot take the order.
  function fillHiddenFields() {
    var f = el.form.elements, items = measured();
    if (!items.length) return;
    var sums = orderTotals(items), one = items.length === 1 ? pieceFields(items[0].d, items[0].m) : null;
    var install = S.fulfill === 'install', zip = install ? zipOf() : '', rate = zip ? driveRate(zip) : null;
    var allOther = items.every(function (x) { return x.m.isOther; });
    function put(name, value) { f.namedItem(name).value = value; }
    PIECE_FIELDS.forEach(function (name) { put(name, one ? one[name] : ''); });
    put('order', one ? '' : writtenOrder(items, sums));
    put('request', sums.request);
    put('delivery', FULFILL[S.fulfill]);
    put('price', one ? items[0].m.priceBig : sums.total || sums.big);
    put('shipping', install || allOther ? '' : sums.shipQuote ? 'Quoted for lettering over ' + LIMIT.shipLargeHeight + ' in tall'
      : sums.shipping !== null ? money(sums.shipping) : '');
    put('driving', !zip ? '' : rate === null ? 'Outside our usual area, to be quoted' : money(rate));
    put('measuring', !install ? '' : V.skip ? 'Skipped. Customer confirmed the sizes.' : rate === null ? '' : money(PRICE.measureVisit) + ', driving included');
    put('orderId', V.attempt ? V.attempt.id : '');
  }

  // Phone and ZIP are required for an install.
  function setRequired() {
    var install = S.fulfill === 'install';
    el.sendPhone.required = install;
    el.sendZip.required = install;
    write(el.phoneNeed, install ? '(required)' : '(optional)');
    write(el.zipNeed, install ? '(required)' : '(optional)');
    checkFilled();
  }

  // A required box holding only spaces stops the send with a message.
  function checkFilled() {
    [[el.sendName, 'Enter your name'], [el.sendPhone, 'Enter a phone number']].forEach(function (x) {
      var box = x[0];
      box.setCustomValidity(box.required && box.value && !box.value.trim() ? x[1] : '');
    });
  }

  /* ---------- skipping the measuring visit ---------- */
  // What the confirmation belongs to: every piece that would be sent.
  function signature() { return JSON.stringify(measured().map(function (x) { return pack(x.d, true); })); }

  function openSkip() {
    el.skipList.textContent = '';
    measured().forEach(function (x) {
      el.skipList.appendChild(make('li', '', x.d.texts[x.d.type].trim().replace(/\n+/g, ' / ') + ': ' + f2(x.m.W) + ' in wide x ' + f2(x.m.H) + ' in tall'));
    });
    el.skipOk.checked = false;
    el.skipGo.disabled = true;
    openDialog(el.skip, el.skipBack, null);
  }

  /* ---------- the send window ---------- */
  // The window shows the form until an order has been sent. An order that is paid right away asks for one tick more.
  var paying = false;
  function showForm() {
    write(el.sendTitle, paying ? 'Order and pay' : 'Send your design');
    el.paying.hidden = !paying;
    el.checkOk.required = paying;
    el.checkOk.checked = false;
    el.form.hidden = false;
    el.sendSummary.hidden = false;
    el.done.hidden = true;
    el.send.querySelector('[role="dialog"]').setAttribute('aria-describedby', 'lcSendSummary');
  }

  function openSend() {
    if (!M || el.cta.disabled) return;
    if (S.fulfill === 'install' && V.skip && V.confirmed !== signature()) { openSkip(); return; }
    var items = measured(), sums = orderTotals(items);
    paying = sums.pays;
    releaseSend();
    showForm();
    setRequired();
    el.sendZip.value = V.zip;
    fillHiddenFields();
    write(el.sendSummary, items.length > 1
      ? items.length + ' pieces: ' + sums.big + (sums.total ? ', total ' + sums.total : '')
      : items[0].m.type.label + ', ' + f2(items[0].m.W) + ' \u00D7 ' + f2(items[0].m.H) + ' in' + (items[0].d.qty > 1 ? ', ' + items[0].d.qty + ' sets' : '') + ': ' + items[0].m.priceBig);
    openDialog(el.send, el.sendName, null);
  }

  var SEND_WAIT_MS = 20000, PAY_WAIT_MS = 30000;   // an order that is paid is measured and gets a payment page first
  var PRICE_CHANGED = 'The price changed while this page was open. Please reload the page and check your order again.';
  var NOT_PAID = 'Not paid. ';
  var BLANK_LEFT_OUT = ['phone', 'zip', 'shipping', 'driving', 'measuring', 'message', 'orderId', 'order'].concat(PIECE_FIELDS);
  var sending = 0;   // after the form is posted, the timer that ends the wait
  function setBusy(busy) {
    V.sending = busy;
    [el.sendName, el.sendEmail, el.sendPhone, el.sendZip, el.sendMessage].forEach(function (box) { box.readOnly = busy; });
    el.sendClose.disabled = busy;
    el.checkOk.disabled = busy;
    var button = el.form.querySelector('button[type="submit"]');
    button.setAttribute('aria-disabled', busy ? 'true' : 'false');
    write(button, paying ? 'Continue to payment' : busy ? 'Sending\u2026' : 'Send my design');
    write(el.sending, !busy ? '' : paying ? 'Opening the payment page\u2026' : 'Sending your order\u2026');
  }
  function releaseSend() {
    clearTimeout(sending);
    sending = 0;
    setBusy(false);
    enableFields();
  }
  function enableFields() {
    BLANK_LEFT_OUT.forEach(function (n) { el.form.elements.namedItem(n).disabled = false; });
  }

  function newId() {
    if (window.crypto.randomUUID) return window.crypto.randomUUID();
    var b = window.crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
    return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
  }

  // A short mark of a text, by which the same text is known again without keeping what it says.
  function markOf(text) {
    var a = 5381, b = 52711;
    for (var i = 0; i < text.length; i++) {
      a = (Math.imul(a, 33) ^ text.charCodeAt(i)) >>> 0;
      b = (Math.imul(b, 31) + text.charCodeAt(i)) >>> 0;
    }
    return a.toString(36) + '-' + b.toString(36) + '-' + text.length;
  }

  // The order as the shop's function takes it. The same order keeps its id; a changed one gets a new one.
  function orderBody(items) {
    var f = el.form.elements, install = S.fulfill === 'install';
    var body = { action: 'order', name: f.namedItem('name').value, email: f.namedItem('email').value, phone: f.namedItem('phone').value,
      zip: f.namedItem('zip').value, message: f.namedItem('message').value, fulfill: S.fulfill, skipMeasure: install && V.skip,
      pieces: items.map(function (x) {
        return { design: pack(x.d, true), price: x.m.priceBig, ship: install ? '' : x.m.shipCost !== null ? money(x.m.shipCost) : 'Quote',
          size: sizeText(x.m), capitals: f2(x.m.cap) + ' in' };
      }) };
    if (body.skipMeasure) body.confirmed = body.pieces.map(function (p) { return p.size; });
    if (paying) body.checked = el.checkOk.checked;
    var sig = markOf(JSON.stringify(body));
    if (!V.attempt || V.attempt.sig !== sig) V.attempt = { id: newId(), sig: sig };
    body.id = V.attempt.id;
    return body;
  }

  // The answer of the shop's function: the order's number, or a failure when it says anything else or nothing in time.
  // A refusal for a changed price is marked on the failure, and that order does not go by the form.
  function postOrder(body) {
    var sb = supabaseClient();
    if (!sb) return Promise.reject(new Error('no client'));
    var stop = window.AbortController ? new AbortController() : null, timer = 0;
    var late = new Promise(function (resolve, reject) {
      timer = setTimeout(function () { if (stop) stop.abort(); reject(new Error('no answer')); }, body.checked ? PAY_WAIT_MS : SEND_WAIT_MS);
    });
    var call = Promise.resolve().then(function () {
      return sb.functions.invoke('lettering-order', stop ? { body: body, signal: stop.signal } : { body: body });
    });
    return Promise.race([call, late]).then(function (res) {
      clearTimeout(timer);
      if (!res || res.error || !res.data || typeof res.data.number !== 'number') {
        var refused = new Error('refused');
        refused.priceChanged = !!(body.checked && res && res.error && res.error.context && res.error.context.status === 409);
        throw refused;
      }
      return res.data;
    }, function (e) { clearTimeout(timer); throw e; });
  }

  // After a send the order is empty again; the piece on screen stays.
  function emptyOrder() {
    if (!V.loose && O.list.length) {
      if (!filled(S)) S = O.list.filter(filled).pop() || S;
      O = { list: [], at: 0 };
    }
    V.skip = false;
    V.confirmed = '';
    V.attempt = null;
    el.form.reset();
    render();
    saveDesign();
  }

  function sent(data, body) {
    setBusy(false);
    write(el.sendTitle, 'Thanks, ' + body.name.split(/\s+/)[0] + '.');
    write(el.doneText, 'We have your ' + (data.kind === 'request' ? 'request' : 'order') + ', number L-' + data.number
      + '. A confirmation is on its way to ' + body.email + '.');
    el.form.hidden = true;
    el.sendSummary.hidden = true;
    el.done.hidden = false;
    el.send.querySelector('[role="dialog"]').setAttribute('aria-describedby', 'lcDoneText');
    emptyOrder();
    el.doneClose.focus();
  }

  // Goes on to the payment page. The order stays in the browser until the pay page has seen it paid.
  function toPayment(data) {
    var at = typeof data.pay === 'string' && /^https:\/\//.test(data.pay) ? data.pay
      : typeof data.token === 'string' && /^[A-Za-z0-9_-]+$/.test(data.token) ? 'lettering-pay.html#t=' + data.token : '';
    if (!at) return false;
    V.attempt.number = data.number;
    saveDesign();
    sending = setTimeout(releaseSend, 8000);   // one press while the next page loads
    location.assign(at);
    return true;
  }

  function answered(data, body) {
    if (body.checked && toPayment(data)) return;
    sent(data, body);
  }

  // Posts the form as it stands to the form provider, which shows its own page.
  function sendByForm(e) {
    setBusy(false);
    if (e && e.priceChanged) { write(el.sending, PRICE_CHANGED); return; }
    fillHiddenFields();
    var note = el.form.elements.namedItem('note');
    note.value = (paying ? NOT_PAID : '') + note.value.replace(NOT_PAID, '');
    BLANK_LEFT_OUT.forEach(function (n) { el.form.elements.namedItem(n).disabled = el.form.elements.namedItem(n).value === ''; });
    // one post: further clicks do nothing until the page or the window is shown again, or 8 seconds pass
    sending = setTimeout(releaseSend, 8000);
    el.form.submit();
  }

  function onSubmit(e) {
    e.preventDefault();
    if (V.sending || sending) return;
    var f = el.form.elements;
    ['name', 'email', 'phone', 'zip', 'message'].forEach(function (n) { f.namedItem(n).value = f.namedItem(n).value.trim(); });
    V.zip = zipDigits(f.namedItem('zip').value);
    render();
    var items = measured();
    if (!items.length) return;
    var body = orderBody(items);
    saveDesign();
    setBusy(true);
    postOrder(body).then(function (data) { answered(data, body); }, sendByForm);
  }

  /* ------------------------------------------------------------
     Wiring
     ------------------------------------------------------------ */
  function on(node, type, handler) { node.addEventListener(type, handler); }
  function each(attr, handler) {
    all('[data-' + attr + ']').forEach(function (b) {
      on(b, 'click', function () { handler(b.getAttribute('data-' + attr)); });
    });
  }

  function wireText(box) {
    function take() {
      var type = byId(TYPES, S.type);
      var value = cleanText(type, box.value);
      if (value !== box.value) {
        var caret = box.selectionStart;
        box.value = value;
        box.setSelectionRange(Math.min(caret, value.length), Math.min(caret, value.length));
      }
      S.texts[S.type] = value;
      V.sizeMsg = '';
      render();
    }
    on(box, 'compositionstart', function () { composing = true; });
    on(box, 'compositionend', function () { composing = false; take(); });
    on(box, 'input', function (e) {
      if (composing || e.isComposing) {
        S.texts[S.type] = cleanText(byId(TYPES, S.type), box.value);
        render();
      } else take();
    });
  }

  function buildFonts() {
    el.fontButtons = {};
    FONTS.forEach(function (f) {
      var b = make('button', 'lc-choice lc-font');
      b.type = 'button';
      b.setAttribute('data-font', f.id);
      var sample = make('span', 'lc-font-sample');
      sample.style.fontFamily = '"' + f.family + '", sans-serif';
      sample.style.fontWeight = f.weight;
      var caption = make('span', 'lc-font-name', f.name);
      b.appendChild(sample);
      b.appendChild(caption);
      on(b, 'click', function () { S.font = f.id; V.sizeMsg = ''; render(); });
      el.fonts.appendChild(b);
      el.fontButtons[f.id] = { button: b, sample: sample, caption: caption };
    });
  }

  function buildHulls() {
    HULLS.forEach(function (h) {
      var b = make('button', 'lc-hull');
      b.type = 'button';
      b.setAttribute('aria-label', h.name);
      b.title = h.name;
      b.setAttribute('data-hex', h.hex);
      b.style.background = h.hex;
      on(b, 'click', function () { S.hull = h.hex; render(); });
      el.hulls.appendChild(b);
    });
  }

  function loadFonts() {
    FONTS.forEach(function (f) {
      function failed() { fontState[f.id] = 'failed'; render(); }
      if (!window.FontFace) { failed(); return; }
      var face = new FontFace(f.family, 'url(' + FONT_DIR + f.file + ')', { weight: String(f.weight) });
      face.load().then(function (loaded) {
        document.fonts.add(loaded);
        fontState[f.id] = 'loaded';
        render();
      }, failed);
    });
  }

  // Shows the design a link holds. A link that cannot be read shows the default design and leaves the saved
  // copy as it is until the visitor changes something.
  function takeLink(hash) {
    if (typeof hash !== 'string' || hash.indexOf('#d=') !== 0) return false;
    var linked = designFromHash(hash);
    // a link opens its one piece beside a kept order, which it does not change
    V.loose = O.list.length > 0;
    S = linked || defaultDesign();
    V.hold = !linked;
    V.target = 'fill';
    V.hDraft = V.wDraft = null;
    V.sizeMsg = '';
    saveDesign();
    return true;
  }

  function init() {
    ['docRow', 'documented', 'insideRow', 'inside', 'rule', 'textHelp', 'textMultiRow', 'textMultiLabel', 'textMulti', 'textSingleRow',
      'textSingleLabel', 'textSingle', 'missing', 'fonts', 'spDown', 'spacing', 'spUp', 'align', 'vinylNote', 'colorsHelp', 'outlines', 'addOutline',
      'shadowBody', 'strengthRow', 'shadowNote', 'targets', 'paletteTitle', 'curName', 'legend', 'bad', 'badText', 'fix', 'palette', 'metalBlock',
      'metal', 'pickRow', 'pick', 'height', 'width', 'hDown', 'hUp', 'wDown', 'wUp', 'locked', 'cap', 'capNote', 'min', 'sizeMsg', 'setNote',
      'qDown', 'qty', 'qUp', 'zipBlock', 'zipLabel', 'zip', 'pill', 'stage', 'proof', 'dim', 'backLabel', 'hulls', 'low', 'statCap', 'statArea',
      'statDetail', 'statPieces', 'life', 'piecesTitle', 'pieces', 'priceBig', 'priceLine', 'priceLine2', 'orderNote', 'cta', 'ctaWhy',
      'mini', 'miniStage', 'miniProof', 'miniPrice', 'miniSize', 'miniLine', 'miniCta', 'miniWhy', 'zipNote', 'specs', 'say',
      'confirm', 'confirmTitle', 'confirmBody', 'confirmWarn', 'confirmCancel', 'confirmOk',
      'send', 'sendClose', 'sendSummary', 'form', 'sendName', 'sendPhone', 'sendZip', 'phoneNeed', 'zipNeed',
      'sendTitle', 'sendEmail', 'sendMessage', 'sending', 'done', 'doneText', 'doneClose', 'add', 'miniAdd', 'yours', 'loose', 'back', 'items', 'sums',
      'ctaNote', 'paying', 'checkOk',
      'measureVisit', 'measureSkip', 'visitText', 'shipText', 'installSub', 'skip', 'skipList', 'skipOk', 'skipBack', 'skipGo'].forEach(function (name) {
      el[name] = $('lc' + name.charAt(0).toUpperCase() + name.slice(1));
    });

    // the numbers the page text states come from the price and size blocks
    var stated = {
      capName: inch(LIMIT.capName), capDocumented: inch(LIMIT.capDocumented), capReg: inch(LIMIT.capReg),
      laborPerHour: money(PRICE.laborPerHour), halfDownOver: money(PRICE.halfDownOver), measureVisit: money(PRICE.measureVisit)
    };
    all('[data-lc]').forEach(function (n) { write(n, stated[n.getAttribute('data-lc')]); });

    var saved = savedOrder(), only = null;
    if (saved) {
      V.skip = saved.skip;
      V.confirmed = saved.confirmed;
      V.attempt = saved.attempt;
      if (saved.list.length > 1) { O.list = saved.list; O.at = saved.at; }
      else only = saved.list[0] || null;
    }
    if (!takeLink(window.lcLinkHash)) S = O.list.length ? O.list[O.at] : only || savedDesign() || S;
    var main = el.main = document.querySelector('.lc-main');
    el.review = document.querySelector('.lc-mini-btn');
    ['click', 'input', 'change'].forEach(function (type) {
      main.addEventListener(type, function (e) { if (e.target.closest('button, input, textarea')) V.hold = false; }, true);
    });

    buildFonts();
    buildHulls();

    each('type', function (id) {
      S.type = id;
      if (id === 'reg' && !byId(FONTS, S.font).block) S.font = 'anton';
      V.sizeMsg = '';
      V.hDraft = V.wDraft = null;
      render();
    });
    on(el.documented, 'change', function () { S.documented = el.documented.checked; V.sizeMsg = ''; render(); });
    on(el.inside, 'change', function () { S.inside = el.inside.checked; render(); });
    wireText(el.textMulti);
    wireText(el.textSingle);
    on(el.spDown, 'click', function () { S.spacing = Math.max(-0.06, Math.round((S.spacing - 0.02) * 100) / 100); render(); });
    on(el.spUp, 'click', function () { S.spacing = Math.min(0.4, Math.round((S.spacing + 0.02) * 100) / 100); render(); });
    each('align', function (a) { S.align = a; render(); });
    each('material', function (material) {
      if (material === S.material) return;
      if ((material === 'print') !== (S.material === 'print')) {
        V.pending = material;
        V.want = null;
        render();
        openConfirm();
      } else {
        applyMaterial(material, null);
        render();
      }
    });
    each('fill', function (mode) {
      if (mode === 'gradient' && S.material !== 'print') { askPrint('gradient'); return; }
      S.fillMode = mode;
      if (mode === 'solid' && V.target === 'fill2') V.target = 'fill';
      render();
    });
    on(el.addOutline, 'click', function () {
      if (S.outlines.length >= LIMIT.outlines) return;
      var list = S.material === 'cal' ? STANDARD : S.material === 'print' ? PRINT : SOLID;
      V.target = 'o' + S.outlines.length;
      S.outlines.push({ size: 'medium', color: nearest(S.outlines.length ? '#FFFFFF' : '#C9A227', list) });
      render();
    });
    each('shadow', function (v) {
      S.shadow.on = v === 'on';
      V.target = v === 'on' ? 'shadow' : V.target === 'shadow' ? 'fill' : V.target;
      render();
    });
    each('shstyle', function (style) {
      if (style === 'soft' && S.material !== 'print') { askPrint('soft'); return; }
      S.shadow.style = style;
      render();
    });
    each('shdir', function (v) { S.shadow.dir = v; render(); });
    each('shdist', function (v) { S.shadow.dist = v; render(); });
    each('shstrength', function (v) { S.shadow.strength = v; render(); });
    on(el.fix, 'click', function () {
      var fix = function (h) { return LAYERED_SET[h] ? h : METAL_SET[h] ? nearest(h, LAYERED_METAL) : nearest(h, LAYERED); };
      S.fill = fix(S.fill);
      S.outlines = S.outlines.map(function (o) { return { size: o.size, color: fix(o.color) }; });
      S.shadow.color = fix(S.shadow.color);
      render();
      el.addOutline.disabled ? el.targets.firstChild.focus() : el.addOutline.focus();
    });
    on(el.pick, 'input', function () { setColor(el.pick.value.toUpperCase()); });

    [[el.height, 'hDraft', setByHeight], [el.width, 'wDraft', setByWidth]].forEach(function (x) {
      var box = x[0], draft = x[1], commit = x[2];
      function done() { if (V[draft] !== null) commit(box.value); }
      on(box, 'input', function () { V[draft] = box.value; });
      on(box, 'change', done);
      on(box, 'blur', done);
      on(box, 'keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); done(); } });
    });
    on(el.hDown, 'click', function () { if (M.ready) setByHeight(M.H - (M.cap < 3 ? 0.25 : 0.5)); });
    on(el.hUp, 'click', function () { if (M.ready) setByHeight(M.H + (M.cap < 3 ? 0.25 : 0.5)); });
    on(el.wDown, 'click', function () { if (M.ready) setByWidth(M.W - 1); });
    on(el.wUp, 'click', function () { if (M.ready) setByWidth(M.W + 1); });
    on(el.locked, 'change', function () { S.locked = el.locked.checked; S.sx = 1; V.sizeMsg = ''; render(); });
    on(el.qDown, 'click', function () { S.qty = Math.max(1, S.qty - 1); render(); });
    on(el.qUp, 'click', function () { S.qty = Math.min(LIMIT.sets, S.qty + 1); render(); });
    // install or ship is one choice for every piece of the order
    each('fulfill', function (f) {
      S.fulfill = f;
      if (!V.loose) O.list.forEach(function (d) { d.fulfill = f; });
      render();
    });
    [el.measureVisit, el.measureSkip].forEach(function (radio) {
      on(radio, 'change', function () { V.skip = el.measureSkip.checked; render(); });
    });
    on(el.add, 'click', addPiece);
    on(el.miniAdd, 'click', addPiece);
    on(el.back, 'click', backToOrder);
    on(el.zip, 'input', function () {
      V.zip = zipDigits(el.zip.value);
      el.zip.value = V.zip;
      render();
    });

    on(el.confirmCancel, 'click', closeDialog);
    on(el.confirmOk, 'click', function () {
      applyMaterial(V.pending, V.want);
      closeDialog();
      render();
    });
    on(el.cta, 'click', openSend);
    on(el.miniCta, 'click', openSend);
    on(el.sendClose, 'click', closeDialog);
    [el.confirm, el.send, el.skip].forEach(function (o) { on(o, 'click', function (e) { if (e.target === o) closeDialog(); }); });
    on(el.doneClose, 'click', closeDialog);
    on(el.skipOk, 'change', function () { el.skipGo.disabled = !el.skipOk.checked; });
    on(el.skipBack, 'click', function () {
      V.skip = false;
      V.confirmed = '';
      closeDialog();
      render();
    });
    on(el.skipGo, 'click', function () {
      if (!el.skipOk.checked) return;
      V.confirmed = signature();
      closeDialog();
      saveDesign();
      openSend();
    });
    on(el.sendZip, 'input', function () {
      V.zip = zipDigits(el.sendZip.value);
      el.sendZip.value = V.zip;
      render();
    });
    on(el.form, 'submit', onSubmit);
    on(el.sendName, 'input', checkFilled);
    on(el.sendPhone, 'input', checkFilled);
    on(el.form.querySelector('button[type="submit"]'), 'click', checkFilled);   // runs before the browser checks the form
    on(document, 'keydown', dialogKeys);
    on(window, 'resize', function () { drawProofs(); settle(); });
    window.addEventListener('scroll', settle, { passive: true });
    on(window, 'load', settle);
    new MutationObserver(settle).observe(document.body, { childList: true });   // the chat button is added to the body
    if (window.ResizeObserver) new ResizeObserver(settle).observe(el.mini);

    // A control reached with the Tab key is not left under the bar.
    var tabbing = false;
    on(document, 'keydown', function (e) { if (e.key === 'Tab') tabbing = true; });
    on(document, 'pointerdown', function () { tabbing = false; });
    on(el.main, 'focusin', function (e) {
      if (!tabbing || !el.mini.offsetHeight || el.mini.contains(e.target)) return;
      requestAnimationFrame(function () {
        var edge = el.mini.getBoundingClientRect().bottom, top = e.target.getBoundingClientRect().top;
        if (top < edge) window.scrollBy(0, top - edge - 8);
      });
    });
    on(window, 'pagehide', saveDesign);
    // coming back with the browser's Back button shows the design with an empty, closed form
    on(window, 'pageshow', function (e) {
      releaseSend();
      if (e.persisted) { closeDialog(); el.form.reset(); showForm(); }
    });
    on(window, 'hashchange', function () {
      if (takeLink(location.hash)) {
        history.replaceState(null, '', location.pathname + location.search);
        closeDialog();
        render();
      }
    });

    el.form.reset();
    render();
    loadFonts();
    loadStock();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

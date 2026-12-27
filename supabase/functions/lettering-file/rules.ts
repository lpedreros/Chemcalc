/* ============================================================
   rules.ts: the Lettering Creator's pieces, fonts, colors, limits and choices as lettering.js offers them, and the
   reading of one packed design (the value a design link holds).

   lettering-file/rules.ts and lettering-order/rules.ts are the same file, and tools/verify/lettering_rules.test.mjs
   holds both to the values in testing/lettering.js. No imports.
   ============================================================ */

export const PRICE = { setSaving: 20, shippingSmall: 15, shippingLarge: 25, depositPercent: 50, halfDownOver: 500, measureVisit: 75, driveNear: 25, driveFar: 75 };

export const LIMIT = {
  capName: 3, capPort: 3, capReg: 3, capOther: 0.5, capDocumented: 4, capGreatVibes: 10, fineBelow: 1,
  heightCut: 28, heightPrint: 58, printRoll: 58, shipSmallHeight: 14, shipLargeHeight: 24,
  nameSmallWidth: 36, nameLargeWidth: 48, nameSmallArea: 1.5, nameLargeArea: 2.7, rangeCap: 6,
  stretchMin: 0.6, stretchMax: 1.6, sets: 20, outlines: 3, nameLines: 2, otherLines: 10, lineChars: 28, otherLineChars: 60,
};

// Install area ZIP codes, by the price of the drive to install.
export const DRIVE = {
  near: '32780 32781 32782 32783 32796 32754 32775 32759 32141 32132 32168 32170 32169 32127 32128 32129 32123 32119 32114 32115 32116 32120 32121 32122 32125 32126 32198 32117 32124 32118',
  far: '32174 32173 32175 32176 32927 32959 32926 32922 32923 32953 32954 32952 32920 32931 32932',
};

export interface PieceType { id: string; label: string; min: number; lines: number; chars: number }
export const TYPES: PieceType[] = [
  { id: 'name', label: 'Boat name', min: LIMIT.capName, lines: LIMIT.nameLines, chars: LIMIT.lineChars },
  { id: 'port', label: 'Hailing port', min: LIMIT.capPort, lines: 1, chars: LIMIT.lineChars },
  { id: 'reg', label: 'Registration number', min: LIMIT.capReg, lines: 1, chars: LIMIT.lineChars },
  { id: 'other', label: 'Other lettering', min: LIMIT.capOther, lines: LIMIT.otherLines, chars: LIMIT.otherLineChars },
];

// id, name, weight, block letters, detail level, the characters the font file holds
export const FONT_ROWS: Array<[string, string, number, boolean, string, string]> = [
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
  ['vibes', 'Great Vibes', 400, false, 'fine', '20-7E A0-AC AE-FF 102 131 152-153 2BB-2BC 2C6 2DA 2DC 300-301 303-304 308-309 323 329 2002 2009 200B 2013-2014 2018-201A 201C-201E 2022 2026 2032-2033 2039-203A 2044 20AC 2122 2212 2215'],
];

export interface Font { id: string; name: string; weight: number; block: boolean; tier: string; file: string; minCap: number; ranges: number[][] }
export const FONTS: Font[] = FONT_ROWS.map(([id, name, weight, block, tier, chars]) => ({
  id, name, weight, block, tier,
  file: `${name.toLowerCase().replace(/ /g, '-')}-${weight}.ttf`,
  minCap: id === 'vibes' ? LIMIT.capGreatVibes : 0,
  ranges: chars.split(' ').map((r) => { const [a, b] = r.split('-').map((h) => parseInt(h, 16)); return [a, b ?? a]; }),
}));

// film code, name, screen color
type Swatch = [string, string, string];
export const SOLID: Swatch[] = [
  ['220-10', 'White', '#FFFFFF'], ['220-12', 'Black', '#141414'], ['220-27', 'Navy', '#1B2A4A'], ['220-197', 'Light Navy', '#25385F'],
  ['220-397', 'Dark Blue', '#1E2F6B'], ['220-127', 'Boat Blue', '#1F4E9A'], ['220-87', 'Royal Blue', '#1D4AA8'], ['220-17', 'Vivid Blue', '#0072CE'],
  ['220-57', 'Olympic Blue', '#0B69B4'], ['220-107', 'Light Blue', '#6EA8DC'], ['220-96', 'Teal', '#00857C'], ['220-307', 'Dark Aqua', '#00727A'],
  ['220-357', 'Bermuda Blue', '#00A3AD'], ['220-46', 'Kelly Green', '#00843D'], ['220-56', 'Dark Green', '#1E4D2B'], ['220-66', 'Forest Green', '#23402E'],
  ['220-136', 'Lime Green', '#7AB648'], ['220-15', 'Bright Yellow', '#FFD100'], ['220-25', 'Sunflower', '#FFC20E'], ['220-105', 'Imitation Gold', '#C9A227'],
  ['220-14', 'Bright Orange', '#F26522'], ['220-134', 'Intense Orange', '#FF6A13'], ['220-53', 'Cardinal Red', '#B5121B'], ['220-13', 'Tomato Red', '#E03C31'],
  ['220-93', 'Imperial Red', '#C8102E'], ['220-58', 'Burgundy', '#6D1A2C'], ['220-29', 'Russet Brown', '#6B3A1E'], ['220-39', 'Tan', '#C8A97E'],
  ['220-49', 'Beige', '#D9C9A6'], ['220-100', 'Oyster', '#E6E1D3'], ['220-121', 'Light Grey', '#C8C9C7'], ['220-31', 'Medium Grey', '#8E9090'],
  ['220-41', 'Dark Grey', '#4B4F54'], ['220-48', 'Purple', '#5E2D82'], ['220-103', 'Magenta', '#C2185B'], ['220-22', 'Matte Black', '#222222'],
  ['220-347', 'Powder Blue', '#A7C6ED'],
];
export const METALLIC: Swatch[] = [
  ['220-120', 'Silver metallic', '#B9BCBF'], ['220-131', 'Gold metallic', '#C9A43A'], ['220-249', 'Champagne metallic', '#D8C7A2'],
  ['220-229', 'Copper metallic', '#B36A3C'], ['220-227', 'Bright Blue metallic', '#2C6FB7'], ['220-247', 'Petroleum Blue metallic', '#2E4F5E'],
  ['220-211', 'Charcoal metallic', '#4A4D50'], ['220-201', 'Slate metallic', '#6B7378'], ['220-208', 'Burgundy metallic', '#6E2233'],
  ['220-209', 'Dark Brown metallic', '#4E3426'],
];
export const PRINT: Swatch[] = SOLID.concat([
  ['', 'Hot Pink', '#E91E8C'], ['', 'Sky', '#7FD3F7'], ['', 'Mint', '#8FE3C2'], ['', 'Lavender', '#B9A6E0'],
  ['', 'Coral', '#FF7F6B'], ['', 'Lemon', '#FFF176'], ['', 'Seafoam', '#5FC7B5'], ['', 'Chocolate', '#5A3A29'],
]);
export const STANDARD: Swatch[] = [
  ['', 'White', '#FFFFFF'], ['', 'Black', '#111111'], ['', 'Dark Grey', '#4F5354'], ['', 'Middle Grey', '#8A8D8F'], ['', 'Light Grey', '#C4C6C8'],
  ['', 'Cream', '#F1E6C8'], ['', 'Beige', '#D8C3A0'], ['', 'Golden Yellow', '#F2B700'], ['', 'Yellow', '#FFD500'], ['', 'Orange', '#F07D00'],
  ['', 'Red', '#C8102E'], ['', 'Dark Red', '#8B1A1A'], ['', 'Burgundy', '#6A1B2A'], ['', 'Violet', '#5B2C83'], ['', 'Dark Blue', '#1F2A5C'],
  ['', 'King Blue', '#1D3F8F'], ['', 'Gentian Blue', '#0050A0'], ['', 'Brilliant Blue', '#0071BC'], ['', 'Azure Blue', '#3D8DD0'],
  ['', 'Ice Blue', '#9CC7E6'], ['', 'Turquoise', '#00A0A0'], ['', 'Dark Green', '#1E4A2E'], ['', 'Green', '#00843D'],
  ['', 'Lime-tree Green', '#8DBE3F'], ['', 'Brown', '#5A3A22'], ['', 'Light Brown', '#9A6B3F'],
];
export const EXTRA225: Swatch[] = [
  ['225', 'Sapphire Blue', '#1F4FA0'], ['225', 'Intense Blue', '#003DA5'], ['225', 'Geranium', '#D22630'],
  ['225', 'Deep Mahogany Brown', '#4E2A1E'], ['225', 'Matte White', '#F4F4F2'],
];
export const LAYER_NAMES = ['White', 'Black', 'Matte Black', 'Medium Grey', 'Beige', 'Forest Green', 'Bright Yellow', 'Sunflower', 'Cardinal Red', 'Tomato Red', 'Burgundy', 'Vivid Blue', 'Imitation Gold', 'Navy'];
export const LAYERED: Swatch[] = SOLID.filter((c) => LAYER_NAMES.includes(c[1])).concat(EXTRA225);
export const LAYERED_METAL: Swatch[] = METALLIC.filter((c) => c[1] === 'Silver metallic' || c[1] === 'Gold metallic');
export const CAST_ALL: Swatch[] = SOLID.concat(EXTRA225, METALLIC);

export const HULLS = ['#F3F4F1', '#E8E2D2', '#C9CDCF', '#A9C6DD', '#BFD8CF', '#8E989B', '#1C2B45', '#8E1B1B', '#121516'];
export const SIZES: Record<string, number> = { thin: 0.04, medium: 0.07, thick: 0.1 };
export const DISTS: Record<string, number> = { near: 0.06, mid: 0.1, far: 0.15 };
export const STRENGTHS: Record<string, number> = { dark: 0.75, medium: 0.5, light: 0.25 };
export const DIRS: Record<string, string> = { tl: 'Up and left', tr: 'Up and right', bl: 'Down and left', br: 'Down and right' };
export const MATERIALS: Record<string, string> = { cast: 'Cast vinyl', cal: 'Standard vinyl (ORACAL 651)', print: 'Printed cast vinyl' };
export const FULFILL: Record<string, string> = { install: 'We install it', ship: 'Ship it to me' };

/* ---------- reading a design ---------- */

export interface Design {
  type: PieceType;
  documented: boolean;
  text: string;
  font: Font;
  spacing: number;
  align: string;
  material: string;
  fill: string;
  fill2: string;
  gradient: boolean;
  outlines: Array<{ size: string; color: string }>;
  shadow: { style: string; dir: string; dist: string; strength: string; color: string } | null;
  capIn: number;       // as typed; the drawing raises or lowers it to the limits
  sx: number;
  qty: number;
  fulfill: string;
  inside: boolean;
  mirror: boolean;
  minCap: number;
  maxH: number;
  packed: Record<string, unknown>;   // the design written back from the values read
}

const own = (map: object, key: unknown): key is string => typeof key === 'string' && Object.prototype.hasOwnProperty.call(map, key);
const isBit = (v: unknown) => v === 0 || v === 1;

export function cleanText(type: PieceType, value: string): string {
  let v = String(value).normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '');
  const cut = (line: string) => Array.from(line).slice(0, type.chars).join('');
  if (type.lines === 1) v = cut(v.replace(/\n/g, ' '));
  else v = v.split('\n').slice(0, type.lines).map(cut).join('\n');
  if (type.id === 'reg') v = cut(v.toUpperCase());
  return v;
}

export const covers = (font: Font, code: number) => font.ranges.some((r) => code >= r[0] && code <= r[1]);
export const colorsOf = (material: string): Swatch[] => (material === 'print' ? PRINT : material === 'cal' ? STANDARD : CAST_ALL);
export function colorAllowed(material: string, h: unknown): h is string {
  if (typeof h !== 'string' || !/^#[0-9A-F]{6}$/.test(h)) return false;
  return material === 'print' || colorsOf(material).some((c) => c[2] === h);
}
export function colorName(material: string, h: string): string {
  const found = colorsOf(material).find((c) => c[2] === h);
  return found ? found[1] : `Custom ${h}`;
}
// The film a color of a cut design is cut from: 651, 225 or 220. layered: the design has more than one layer.
export function filmOf(material: string, h: string, layered: boolean): number {
  if (material === 'cal') return 651;
  const found = CAST_ALL.find((c) => c[2] === h);
  if (found && found[0] === '225') return 225;
  return layered && (!found || found[1] !== 'Navy') ? 225 : 220;
}
// The colors of a cut design's layers, one for each layer: letters, outlines, shadow.
export function layerColors(d: Design): string[] {
  return [d.fill].concat(d.outlines.map((o) => o.color), d.shadow ? [d.shadow.color] : []);
}

// The design a packed value holds, or null when any part of it is not something the page offers.
export function readDesign(value: unknown): Design | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const d = value as Record<string, unknown>;
  if (d.v !== 1) return null;
  const type = TYPES.find((t) => t.id === d.t);
  const font = FONTS.find((f) => f.id === d.f);
  if (!type || !font || (type.id === 'reg' && !font.block)) return null;
  if (!isBit(d.d) || !isBit(d.lk) || !isBit(d.in)) return null;
  const text = d.x;
  if (typeof text !== 'string' || !text.trim() || cleanText(type, text) !== text) return null;
  if (Array.from(text).some((ch) => ch !== '\n' && !covers(font, ch.codePointAt(0) as number))) return null;
  const spacing = d.sp;
  if (typeof spacing !== 'number' || !(spacing >= -0.06 && spacing <= 0.4) || Math.abs(Math.round(spacing * 50) - spacing * 50) > 1e-9) return null;
  if (d.al !== 'left' && d.al !== 'center' && d.al !== 'right') return null;
  if (!own(MATERIALS, d.m)) return null;
  const material = d.m;
  if (d.fm !== 'solid' && d.fm !== 'gradient') return null;
  if (d.fm === 'gradient' && material !== 'print') return null;
  // the second color and the shadow color count only when the design uses them
  const colorText = (h: unknown): h is string => typeof h === 'string' && /^#[0-9A-F]{6}$/.test(h);
  if (!colorAllowed(material, d.c) || !(d.fm === 'gradient' ? colorAllowed(material, d.c2) : colorText(d.c2))) return null;
  if (!Array.isArray(d.o) || d.o.length > LIMIT.outlines) return null;
  const outlines: Array<{ size: string; color: string }> = [];
  for (const o of d.o) {
    if (!Array.isArray(o) || !own(SIZES, o[0]) || !colorAllowed(material, o[1])) return null;
    outlines.push({ size: o[0], color: o[1] as string });
  }
  const sh = d.sh;
  if (!Array.isArray(sh) || !isBit(sh[0]) || (sh[1] !== 'hard' && sh[1] !== 'soft') || !own(DIRS, sh[2]) || !own(DISTS, sh[3]) || !own(STRENGTHS, sh[4]) || !(sh[0] === 1 ? colorAllowed(material, sh[5]) : colorText(sh[5]))) return null;
  if (sh[0] === 1 && sh[1] === 'soft' && material !== 'print') return null;
  if (typeof d.hu !== 'string' || !HULLS.includes(d.hu)) return null;
  const capIn = d.cap;
  if (typeof capIn !== 'number' || !(capIn > 0 && capIn <= 1000)) return null;
  let sx = 1;
  if (d.lk === 0) {
    if (typeof d.sx !== 'number' || !(d.sx >= LIMIT.stretchMin && d.sx <= LIMIT.stretchMax)) return null;
    sx = d.sx;
  }
  const qty = d.q;
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > LIMIT.sets) return null;
  if (!own(FULFILL, d.fu)) return null;

  const documented = d.d === 1 && (type.id === 'name' || type.id === 'port');
  const isPrint = material === 'print';
  const shadow = sh[0] === 1 ? { style: sh[1] as string, dir: sh[2] as string, dist: sh[3] as string, strength: sh[4] as string, color: sh[5] as string } : null;
  const design: Design = {
    type, documented, text, font, spacing: Math.round(spacing * 100) / 100, align: d.al, material,
    fill: d.c as string, fill2: d.c2 as string, gradient: d.fm === 'gradient', outlines, shadow,
    capIn, sx, qty, fulfill: d.fu, inside: d.in === 1, mirror: type.id === 'other' && !isPrint && d.in === 1,
    minCap: Math.max(documented ? LIMIT.capDocumented : type.min, isPrint || type.id === 'other' ? 0 : font.minCap),
    maxH: isPrint ? LIMIT.heightPrint : LIMIT.heightCut,
    packed: {
      v: 1, t: type.id, d: d.d, f: font.id, sp: Math.round(spacing * 100) / 100, al: d.al, m: material, c: d.c, c2: d.c2, fm: d.fm,
      o: outlines.map((o) => [o.size, o.color]), sh: [sh[0], sh[1], sh[2], sh[3], sh[4], sh[5]],
      hu: d.hu, cap: capIn, sx, lk: d.lk, q: qty, fu: d.fu, in: d.in, x: text,
    },
  };
  if (material === 'cast' && (outlines.length || shadow) && layerColors(design).some((h) => !LAYERED.concat(LAYERED_METAL).some((c) => c[2] === h))) return null;
  return design;
}

/* ---------- prices ---------- */

// Prices per square foot, per foot and per set.
export const RATES = {
  cutCast: { simple: 27, detailed: 33, fine: 47 },
  cutCast225: { simple: 29, detailed: 35, fine: 49 },
  cutStandard: { simple: 22, detailed: 28, fine: 42 },
  metallicLayers: 1.5,
  printPerFoot: 80,
  orderFee: 60,
  colorFee: 20,
  shipMinimum: 75,
  nameSmall: { simple: 235, detailed: 300, fine: 450 },
  nameLarge: { simple: 400, detailed: 510, fine: 770 },
  regInstalledLow: 100,
  regInstalledHigh: 150,
  portInstalledLow: 50,
  portInstalledHigh: 75,
  roundTo: 5,
};

// A design's size in inches: the whole box, the capital letters, and the width of the letters alone.
export interface Size { width: number; height: number; cap: number; letters: number }
export interface Price { price: string; ship: string }

const dollars = (n: number) => '$' + Math.round(n).toLocaleString('en-US');
const rounded = (n: number) => RATES.roundTo * Math.round(n / RATES.roundTo);
type Detail = keyof typeof RATES.cutCast;

// The price text the lettering page shows for a design at a size, and its shipping when it is shipped.
export function priceOf(d: Design, size: Size): Price {
  const isPrint = d.material === 'print', isCast = d.material === 'cast', install = d.fulfill === 'install';
  const hexes = [d.fill].concat(d.outlines.map((o) => o.color), d.shadow ? [d.shadow.color] : []);
  const layers = isPrint ? 1 : hexes.length;
  const metals = isPrint || !isCast ? 0 : hexes.filter((h) => METALLIC.some((c) => c[2] === h)).length;
  const pieces = (d.type.id === 'reg' ? 2 : 1) * d.qty;
  const detail = (size.cap < LIMIT.fineBelow ? 'fine' : d.font.tier) as Detail;
  const rate = isPrint ? 0 : (d.material === 'cal' ? RATES.cutStandard : isCast && layers > 1 ? RATES.cutCast225 : RATES.cutCast)[detail];
  const units = layers - metals + RATES.metallicLayers * metals;
  const cutTotal = units * (size.width * size.height / 144) * rate * pieces;

  let pkg: { price: Record<Detail, number>; sqft: number } | null = null;
  if (install && d.type.id === 'name') {
    if (size.letters <= LIMIT.nameSmallWidth) pkg = { price: RATES.nameSmall, sqft: LIMIT.nameSmallArea };
    else if (size.letters <= LIMIT.nameLargeWidth) pkg = { price: RATES.nameLarge, sqft: LIMIT.nameLargeArea };
  }
  const rangeType = install && (d.type.id === 'reg' || d.type.id === 'port');
  const rangeInstall = rangeType && +size.cap.toFixed(2) <= LIMIT.rangeCap;
  const quoteInstall = (install && d.type.id === 'name' && !pkg) || (rangeType && !rangeInstall);
  const usedIn = size.width <= LIMIT.printRoll ? Math.min(size.width, size.height) : size.width;
  const printTotal = usedIn * pieces / 12 * RATES.printPerFoot;
  const forSets = (one: number) => one * d.qty - PRICE.setSaving * (d.qty - 1);
  const oneSet = (isPrint ? printTotal : cutTotal) / d.qty;

  let price: string;
  if (quoteInstall || d.type.id === 'other') price = 'Custom quote';
  else if (pkg) {
    const standard = rounded(pkg.price[detail] - pkg.sqft * (RATES.cutCast[detail] - RATES.cutStandard[detail]));
    const one = isPrint ? pkg.price.simple : (d.material === 'cal' ? standard : pkg.price[detail]) * units;
    price = dollars(d.qty > 1 ? rounded(forSets(one)) : one);
  } else if (rangeInstall) {
    const [low, high] = d.type.id === 'port' ? [RATES.portInstalledLow, RATES.portInstalledHigh] : [RATES.regInstalledLow, RATES.regInstalledHigh];
    price = `${dollars(low * units * d.qty)} to ${dollars(high * units * d.qty)}`;
  } else if (install) price = dollars(oneSet * d.qty) + ' + install';
  else price = dollars(forSets(Math.max(RATES.shipMinimum, rounded(oneSet + RATES.orderFee + RATES.colorFee * (layers - 1)))));

  const ship = install ? '' : size.height <= LIMIT.shipSmallHeight ? dollars(PRICE.shippingSmall)
    : size.height <= LIMIT.shipLargeHeight ? dollars(PRICE.shippingLarge) : 'Quote';
  return { price, ship };
}

// How far a size measured from the font file may stand from the size the page measured.
export const SIZE_PLAY = 0.005;

// Whether a price and a shipping the page shows are what a design costs at its measured size: each is what the rules give
// for the size half a percent smaller or half a percent larger, or lies between the two.
export function pricedAs(d: Design, size: Size, shown: Price): boolean {
  const limited = size.cap < Math.max(d.capIn, d.minCap) - 1e-9;
  const at = (f: number) => priceOf(d, { width: size.width * f, height: size.height * f, letters: size.letters * f, cap: limited ? size.cap * f : size.cap });
  const low = at(1 - SIZE_PLAY), high = at(1 + SIZE_PLAY);
  const amount = (s: string) => (/^\$\d{1,3}(?:,\d{3})*$/.test(s) ? Number(s.replace(/[$,]/g, '')) : null);
  return (['price', 'ship'] as const).every((key) => {
    if (shown[key] === low[key] || shown[key] === high[key]) return true;
    const x = amount(shown[key]), a = amount(low[key]), b = amount(high[key]);
    return x !== null && a !== null && b !== null && x >= Math.min(a, b) && x <= Math.max(a, b);
  });
}

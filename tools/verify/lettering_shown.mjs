// node tools/verify/lettering_shown.mjs     pieces as the lettering page sent them, a JSON list on standard input
// What the server finds for each: the size and capital height measured from the site's font files against those shown, and
// the price rules against the price and shipping shown. Prints {"bad": [...], "worst": the largest size difference in percent}.
import { readFileSync } from 'node:fs';
import * as R from '../../supabase/functions/lettering-order/rules.ts';
import { measurePiece } from '../../supabase/functions/lettering-file/draw.mjs';

const font = (file) => new Uint8Array(readFileSync(new URL('../../testing/vendor/lettering-fonts/' + file, import.meta.url)));
const near = (shown, measured) => Math.abs(shown - measured) <= measured * R.SIZE_PLAY + 0.01;
const bad = [];
let worst = 0;
for (const p of JSON.parse(readFileSync(0, 'utf8'))) {
  const design = R.readDesign(p.design), size = measurePiece(font(design.font.file), design);
  const [width, height] = p.size.replace(' in', '').split(' x ').map(Number);
  worst = Math.max(worst, Math.abs(width - size.width) / size.width * 100, Math.abs(height - size.height) / size.height * 100);
  const sized = near(width, size.width) && near(height, size.height) && near(parseFloat(p.capitals), size.cap);
  if (!sized || !R.pricedAs(design, size, { price: p.price, ship: p.ship })) {
    bad.push(`${p.label}: page ${p.size}, ${p.price}; file ${size.width.toFixed(2)} x ${size.height.toFixed(2)} in, ${R.priceOf(design, size).price}`);
  }
}
console.log(JSON.stringify({ bad, worst }));

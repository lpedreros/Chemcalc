// Runs the real snapshot bodies of the PDF spike through the estimate-pdf sanitizer and leak check, before and after the snapshot contract.
//   ESTIMATE_PDF_CORPUS=<folder with jobs_*.json>  node tools/verify/estimate_pdf_corpus_check.mjs
// The bodies stay in scratch (they hold real estimate pages); nothing here writes them anywhere.
// Prints one row per body: the raw verdict, the verdict after applyContract, depth and element count of the cleaned page,
// then the total deletions the contract makes. Exit 1 if any cleaned body is still refused.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadCorpus, applyContract } from './estimate_pdf_corpus_lib.mjs';

const dir = process.env.ESTIMATE_PDF_CORPUS;
if (!dir) { console.error('Set ESTIMATE_PDF_CORPUS to the folder with the spike jobs_*.json files.'); process.exit(2); }

const handlerPath = new URL('../../supabase/functions/estimate-pdf/handler.ts', import.meta.url);
const H = await import(handlerPath.href);
// a copy with the two shape caps lifted, only to MEASURE the corpus (the real caps are derived from what this prints)
const tmp = mkdtempSync(join(tmpdir(), 'epdf-'));
const lifted = join(tmp, 'handler.ts');
writeFileSync(lifted, readFileSync(handlerPath, 'utf8').replace(/export const MAX_DEPTH = \d+;/, 'export const MAX_DEPTH = 1e9;').replace(/export const MAX_ELEMENTS = \d+;/, 'export const MAX_ELEMENTS = 1e9;'));
const M = await import(pathToFileURL(lifted).href);

const verdict = (fn) => { try { fn(); return 'ok'; } catch (e) { return `${e.code}/${e.reason || '-'}`; } };
const rows = []; const stats = {};
let maxDepth = 0; let maxEls = 0;
for (const it of loadCorpus(dir)) {
  const raw = verdict(() => H.checkSnapshot(it.view, it.html));
  const st = {};
  const cleaned = applyContract(it.html, it.view, st);
  for (const [k, v] of Object.entries(st)) stats[k] = (stats[k] || 0) + v;
  const after = verdict(() => H.checkSnapshot(it.view, cleaned));
  let a = null; try { a = M.checkSnapshot(it.view, cleaned); } catch { /* refused: depth and elements are unknown */ }
  if (a) { maxDepth = Math.max(maxDepth, a.maxDepth); maxEls = Math.max(maxEls, a.elementCount); }
  rows.push({ body: it.name, view: it.view, chars: it.html.length, raw, afterContract: after, depth: a?.maxDepth ?? '-', elements: a?.elementCount ?? '-', cleanedChars: cleaned.length });
}
console.table(rows);
console.log('\nContract deletions across all bodies:');
for (const [k, v] of Object.entries(stats).sort((x, y) => y[1] - x[1])) console.log(String(v).padStart(8), k);
console.log(`\nmax depth ${maxDepth}, max elements ${maxEls}  ->  MAX_DEPTH = max(64, ${maxDepth}*4) = ${Math.max(64, maxDepth * 4)}, MAX_ELEMENTS = max(20000, ${maxEls}*4) = ${Math.max(20000, maxEls * 4)}`);
console.log(`current handler constants: MAX_DEPTH ${H.MAX_DEPTH}, MAX_ELEMENTS ${H.MAX_ELEMENTS}`);
rmSync(tmp, { recursive: true, force: true });
const bad = rows.filter((r) => r.afterContract !== 'ok');
if (bad.length) { console.error(`\n${bad.length} cleaned bodies are still refused.`); process.exit(1); }

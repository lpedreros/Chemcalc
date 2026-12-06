# Snapshot contract for `estimate-pdf` (what the browser must send)

Status: written in Stage 2 from the real spike bodies; **the client that obeys it is Stage 3**. Nothing here is deployed. Revised 2026-12-06 (Stage 2b): finding 1 is now a requirement and the CSS text rule was added.

The function never repairs anything. It refuses a page that breaks a rule (`unsafe_html`, `external_resource`, `unsupported_image`, `leak_check`, `view_mismatch`, `non_print_content`), so the client has to send a page that is already clean. `tools/verify/estimate_pdf_corpus_lib.mjs` (`applyContract`) is a small stand-in for that client, working on the serialized text; the real client does the same on the live DOM and the CSSOM, and must give the same result.

## What was measured

14 request bodies of the PDF spike (`jobs_s1.json` 8 bodies, `jobs_s1b.json` 6 bodies: QA Summary, Itemized and Internal Copy, long-names Itemized and Internal, Free Summary, a P&L Summary, a 20-page Itemized), 539,000 to 717,000 characters each. Run `ESTIMATE_PDF_CORPUS=<folder> node tools/verify/estimate_pdf_corpus_check.mjs` (the bodies stay in scratch, they are not in the repository).

| Body set | Raw page through the function | After the contract |
|---|---|---|
| all 14 | refused (`unsafe_html`, first reason `attr_not_allowed`) | **14 of 14 pass** |

After the contract the largest page nests **11** deep and holds **1,168** elements. The two caps are derived as the corpus maximum x 4 with the dispatch's floors: depth max(64, 44) = **64**, elements max(20,000, 4,672) = **20,000**. These are the named constants `MAX_DEPTH` and `MAX_ELEMENTS` in `handler.ts`.

## DELETE (the page must not contain these)

Counts are the totals over the 14 bodies; in brackets, one QA body (S1b QA Summary / Itemized / Internal Copy).

| What | Total | QA | Why |
|---|---|---|---|
| every `data-*` attribute | 740 | 7 / 77 / 77 | banned (rule b) |
| every `on*` attribute, `srcset`, `srcdoc`, `ping`, `poster`, `background`, `action`, `formaction`, `xlink:href` | 0 in the corpus | 0 | banned (rule b); the client must still never emit them |
| `<meta>` other than `<meta charset>` (viewport, og:, twitter:, http-equiv, ...) | 182 | 13 each | tag allows only `charset` |
| attributes outside the allowlist: `min` 880, `step` 852, `max` 168, `focusable` 14, `maxlength` 14, `aria-live` 12, `aria-atomic` 12 | 1,952 | (3,1,2,1,1) / (63,61,2,1,1) / (133,131,37,1,1) | default deny; none has any effect on the printed page |
| extension-injected custom elements (seen: `<grammarly-desktop-integration>`) | 7 | 0 | not in the tag allowlist; any tag containing a hyphen goes |
| `<script>`, `<noscript>`, `<link>`, `<base>`, `<template>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<button>` | 0 in the corpus | 0 | the client already omitted them in the spike; kept in the list so a regression is caught |
| CSS: `@import`, `@charset`, `@namespace` statements | 14 | 1 | at-rules allowed: `media`, `page`, `keyframes`, `supports` only |
| CSS: `@starting-style` blocks (and any other at-rule outside the four) | 28 | 2 | same |
| CSS: every declaration whose `url()` is not a base64 png/jpeg/gif/webp data image or a `#fragment` (Bootstrap's SVG data-URI form arrows, `images/*.jpg` hero and gallery backgrounds) | 406 | 29 | rule g; all are screen-only decoration |
| nodes the print CSS leaves hidden: `d-print-none`, `modal*`, `help-popover`, `hidden`, and a `d-none` that print does not override | 0 in the corpus (the spike client already dropped them) | 0 | refused as `non_print_content`, so they must be gone, not hidden |
| the Summary/Itemized cost columns' **content**: see EMPTY below | | | |

## REWRITE

| What | Total | Why |
|---|---|---|
| CSS backslash escapes decoded to the character itself (`content:"\25B8"` becomes `content:"▸"`; the same for `\2713`, `\1F512`) | 56 | rule g refuses any backslash |
| `d-none` removed from a node that **print CSS forces visible** | 18 (14 `.print-header-block`, 4 `#customerSummary` in Summary) | see "Findings" 1 |
| the three contractor-only columns in a **customer** view (Summary, Itemized): every `th`/`td` with class `col-cost`, `col-markup` or `col-retail` is **emptied** (children and class removed) and given an inline zero-width box | 492 | see "Findings" 2 |

The inline box for an emptied cell is exactly: `display:table-cell !important; width:0 !important; min-width:0 !important; max-width:0 !important; padding:0 !important; border:0 !important; font-size:0 !important; line-height:0 !important; overflow:hidden !important`, keeping any `colspan`/`rowspan`.

## KEEP (and what the client must make true)

- The whole `<style>` content (after the CSS clean-up above), `class`, `id`, `style` (same CSS rules), `lang`, `dir`, `role`, `title`, `aria-hidden`, `aria-label`.
- Embedded raster images: `<img src="data:image/(png|jpeg|gif|webp);base64,...">` up to 400,000 characters each (the logo is one). External or `//` addresses are refused as `external_resource`, other types (SVG, HTML) as `unsupported_image`.
- Links: `https:`, `http:`, `mailto:`, `tel:`, `#` only.
- Form fields as they print: `input` (types text, number, date, email, tel, checkbox) with `value`, `placeholder`, `checked`, `disabled`, `readonly`, `size`; `textarea` with `rows`, `cols`, `placeholder`; `select`/`option` with `value`, `selected`. **The client must write the current value into the `value` attribute (and a textarea's text) before it serializes**; `outerHTML` does not.
- `<body>` carries **exactly one** of `print-summary`, `print-itemized`, `print-internal`, and it equals `print-<view>` of the request (other classes such as `mp-canvas est-page fmt-internal pro-user` are fine).
- Internal view: the visible text `INTERNAL COPY` inside an element with class `print-internal-label`. In Summary and Itemized that class must not appear at all.
- Entities: only `&amp; &lt; &gt; &quot; &apos; &nbsp;` and numeric references (`&#...;`); serialize everything else as the character.
- Well-formed: a doctype, one `<html>`, every element closed, no comments with `-->` tricks, no CDATA, no processing instructions.
- CSS text: every quoted string closes on its own line, and there is no slash-star inside an unquoted url( ... ). Real comments are fine; the function removes them the way a browser does, skipping quoted strings (Stage 2b).

## Findings that change the Stage 3 plan

1. d-none and d-print-none say what the screen does, not what print does. REQUIREMENT for Stage 3: (a) a node that print SHOWS must reach the function without its d-none or d-print-none token; (b) a node that print HIDES must not be sent at all (delete it; the function refuses a page that still carries d-none, d-print-none, modal, modal-dialog, modal-backdrop, help-popover or hidden). Two nodes in the current estimate.html are shown on paper although they carry d-none (Sentinel, Verified in Chromium print emulation, 2026-12-06): .print-header-block (estimate.html line 143; style.css forces display:grid !important in print) in all three views, and #customerSummary (line 556) in the Summary view only (body.print-summary #customerSummary { display:flex !important }). Sentinel found no node with d-print-none, hidden, modal, modal-dialog, modal-backdrop or help-popover that print shows, in any view. The mechanism is the client's choice and is NOT fixed here. The earlier instruction to ask the browser with getComputedStyle under print media does not work on the live page: a page in screen media reports the screen display value (Atlas Verified in headless Chromium, 2026-12-06: none on screen, grid only when print media is emulated). Whatever mechanism Stage 3 chooses needs a before and after test for all three views: print the original page and the cleaned page in the same browser and compare page count and text. A mistake that deletes a visible node is not caught by the function (the first version of this contract lost the QA Summary's category totals and the ESTIMATE TOTAL line that way).
2. **The three cost columns cannot be deleted from the Itemized table.** `style.css` keeps them in the grid at zero width so that the five-column subtotal row still ends in the Line Total column. Deleting the header cells moved the grid: the QA Itemized page went from 4 to 5 pages (measured in headless Edge, and on Cloudflare through the function). Emptying the cells and writing the zero-width box inline keeps 4 pages and identical text. (An inline plain `display:none` was also tried and gave 5 pages.)
3. The raw spike pages are refused first for `attr_not_allowed`, so a client that only strips scripts and links is not enough.
4. The snapshot carries `<body class="... pro-user">` / `free-user`: the Free footer line printed in Stage 1b survives the contract.

## Allowlist additions made because of the corpus

| Addition | Why | Evidence |
|---|---|---|
| tags `main`, `aside` | structural wrappers of the estimate page; harmless; removing them would drop their content | 14 of 14 bodies refused with `tag_not_allowed` until added |
| attribute `placeholder` on `input` and `textarea` | the print CSS hides empty fields with `:placeholder-shown` (`style.css` "Hide the whole scope card if its textarea is placeholder-only", "Hide input fields that show only their placeholder"); without the attribute the selector never matches and the empty boxes would print | 382 `placeholder` attributes in the corpus; read from `style.css`, not rendered both ways |
| global attribute `hidden` | not for the page: so that a node carrying it is refused with its own answer (`non_print_content`, reason `hidden`) instead of a generic `unsafe_html` attribute error | test T44 |

No rule was loosened to pass the corpus: every refusal was settled by changing what the client sends, except the three additions above.

## Checks done

- Corpus: 14 of 14 bodies pass after the contract (`estimate_pdf_corpus_check.mjs`); test T68 (when `ESTIMATE_PDF_CORPUS` is set) sends every body in the folder through the whole function twice, cleaned (must be 200 and reach Cloudflare unchanged) and raw (must be refused), and also checks that `testing/estimate.html` with its scripts, links and `onerror` left in is refused.
- Local Edge print, original against cleaned, the six spike-1b bodies: pages 2/4/4/4/4/2 before and after, text identical in all six.
- Cloudflare, through the real function code (fake database, real Cloudflare), QA Summary: 200, 2 pages, text identical to the earlier uncleaned render. QA Itemized with the earlier delete-the-cells variant gave 5 pages against 4: that variant is gone (finding 2). **The final contract was not re-sent to Cloudflare for Itemized or Internal** (the five-request allowance of Stage 2 was used up); the local Edge comparison is the evidence.
- Not covered: pages with images other than the logo, a client with a name or scope text that needs an entity outside the allowed six (the client must emit the character), and the live DOM client itself (Stage 3).

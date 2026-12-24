// material-selection.js
// Shared tag-driven materials-suggestion engine for MEKP, ClothCalc, and
// Awlgrip. One selection function driven by affiliate_materials' tags[] and
// grit columns; renderGroupedMaterialLinks() renders the chosen keys as
// grouped sections. Plain globals, called directly by name.

function gritPhaseBucket(grit, isResinJob) {
  if (grit == null) return null;
  if (grit <= 180) return ['filling-and-fairing'];
  if (grit <= 400) {
    const buckets = ['prep-and-masking'];
    if (isResinJob && grit === 400) buckets.push('finishing');
    return buckets;
  }
  if (grit === 800) return isResinJob ? ['finishing'] : [];
  return ['finishing'];
}

// Rows tagged 'spray'/'tool' (spray-application hardware) or
// 'filling-and-fairing' (Awlgrip's Awlfair line) are excluded from the
// identityTags match. The 'universal' and bare-'resin' clauses are not
// affected by this exclusion.
const NON_IDENTITY_CONTEXT_TAGS = ['spray', 'tool', 'filling-and-fairing'];

function isSelected(itemTags, job) {
  const isIdentityContext = !NON_IDENTITY_CONTEXT_TAGS.some(t => itemTags.includes(t));
  return itemTags.includes('universal')
      || (job.isResinJob && itemTags.includes('resin'))
      || (isIdentityContext && job.identityTags.some(t => itemTags.includes(t)));
}

// Grit/phase-based selection: when job.phase is set, a row is selected if
// one of its gritPhaseBucket() buckets matches it. Returns false when
// job.phase is not set.
function isSelectedGritRow(row, job) {
  if (!job.phase) return false;
  const buckets = gritPhaseBucket(row.grit, job.isResinJob);
  return buckets && buckets.length > 0 && buckets.includes(job.phase);
}

function selectMaterialKeys(candidateRows, job) {
  const keys = new Set();
  candidateRows.forEach(row => {
    if (isSelected(row.tags, job) || isSelectedGritRow(row, job)) {
      keys.add(row.aff_key);
    }
  });
  // job.keys / job.cleanupKeys / job.respiratorKey: hardcoded aff_key
  // arrays, not tag-driven.
  if (job.keys) job.keys.forEach(k => keys.add(k));
  if (job.cleanupKeys) job.cleanupKeys.forEach(k => keys.add(k));
  if (job.respiratorKey) keys.add(job.respiratorKey);
  return keys;
}

// ── Phase-bucket grouping for the materials display ──
// Groups an already-selected key list into "Your Materials" (role:'base'
// items -- the computed paint/resin/catalyst, never bucketed by tag)
// plus phase-bucket sections, each populated by matching role:'suggestion'
// items against their affiliate_materials.tags. A suggestion item
// matching none of the 6 buckets (or matching only a bucket this
// calculator excludes via allowedBucketLabels) falls into
// MATERIALS_FALLBACK_LABEL.
const MATERIAL_BUCKETS = [
  { label: 'PPE', tags: ['ppe'] },
  { label: 'Prep & Masking', tags: ['prep', 'clean-and-prep', 'masking', 'sanding'] },
  { label: 'Filling & Fairing', tags: ['filling-and-fairing'] },
  { label: 'Mixing', tags: ['mixing'] },
  { label: 'Application', tags: ['spray', 'roll', 'brush'] },
  { label: 'Finishing', tags: ['buff-and-polish', 'sealant'] }
];
const MATERIALS_FALLBACK_LABEL = 'Materials & Supplies';
const APPLICATION_TAGS = ['spray', 'roll', 'brush'];

// Dual-tag tie-break: an item carrying both a Mixing tag and an
// Application tag renders in Application only.
function bucketLabelForTags(tags) {
  const hasApplicationTag = APPLICATION_TAGS.some(t => tags.includes(t));
  for (const bucket of MATERIAL_BUCKETS) {
    if (bucket.label === 'Mixing' && hasApplicationTag) continue;
    if (bucket.tags.some(t => tags.includes(t))) return bucket.label;
  }
  return MATERIALS_FALLBACK_LABEL;
}

// Renders `keys` (the Set/array already returned by selectMaterialKeys)
// into listEl, grouped under section headings in a fixed order: "Your
// Materials", then whichever of the 6 phase buckets this calculator
// allows (in MATERIAL_BUCKETS order), then the fallback section. A
// section with zero items is not rendered at all, and neither is a section
// none of whose keys has a usable link (no heading over an empty list).
function renderGroupedMaterialLinks(listEl, keys, baseKeys, allowedBucketLabels) {
  listEl.innerHTML = '';
  // draws nothing while the list is empty
  if (typeof affiliateLinksData === 'undefined' || Object.keys(affiliateLinksData).length === 0) return false;
  const baseKeySet = new Set(baseKeys);
  const sectionOrder = ['Your Materials']
    .concat(MATERIAL_BUCKETS.filter(function (b) { return allowedBucketLabels.indexOf(b.label) !== -1; }).map(function (b) { return b.label; }))
    .concat([MATERIALS_FALLBACK_LABEL]);
  const sections = {};
  sectionOrder.forEach(function (label) { sections[label] = []; });

  keys.forEach(function (key) {
    if (baseKeySet.has(key)) {
      sections['Your Materials'].push(key);
      return;
    }
    const row = (typeof affiliateLinksData !== 'undefined') ? affiliateLinksData[key] : null;
    const tags = (row && row.tags) || [];
    const label = bucketLabelForTags(tags);
    const target = (allowedBucketLabels.indexOf(label) !== -1) ? label : MATERIALS_FALLBACK_LABEL;
    sections[target].push(key);
  });

  let hasDisplayedLinks = false;
  sectionOrder.forEach(function (label) {
    const sectionKeys = sections[label];
    if (!sectionKeys || sectionKeys.length === 0) return;
    // Build the section's links first; the heading goes in only if at least one of them is real.
    const items = [];
    sectionKeys.forEach(function (key) {
      const linkData = (typeof affiliateLinksData !== 'undefined') ? affiliateLinksData[key] : null;
      if (!linkData || !linkData.url || !linkData.name) {
        console.warn('Attempted to render link for key but not found in affiliateLinksData: ' + key);
        return;
      }
      const li = document.createElement('li');
      li.setAttribute('data-aff', key);
      const a = document.createElement('a');
      a.href = linkData.url;
      a.textContent = linkData.name;
      a.target = '_blank';
      a.rel = 'noopener noreferrer sponsored';
      li.appendChild(a);
      items.push(li);
    });
    if (items.length === 0) return;
    const heading = document.createElement('li');
    heading.className = 'mp-affiliate-section-heading';
    heading.textContent = label;
    listEl.appendChild(heading);
    items.forEach(function (li) { listEl.appendChild(li); });
    hasDisplayedLinks = true;
  });
  return hasDisplayedLinks;
}

// candidateRows source: affiliateLinksData (affiliate_links.js's Supabase
// fetch against affiliate_materials, including tags and grit alongside
// id/name/url). A row not yet in affiliateLinksData is not a candidate.
function getCandidateRows() {
  if (typeof affiliateLinksData === 'undefined') return [];
  return Object.keys(affiliateLinksData).map(function (key) {
    var row = affiliateLinksData[key];
    return {
      aff_key: key,
      tags: row.tags || [],
      grit: (row.grit === undefined) ? null : row.grit
    };
  });
}

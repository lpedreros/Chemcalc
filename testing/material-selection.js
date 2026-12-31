// material-selection.js
// Shared tag-driven materials-suggestion engine for the calculators. The selection
// is driven by affiliate_materials' tags[] and grit columns, and the chosen keys are
// rendered by renderGroupedMaterialLinks() as sections that open and close.
// Plain globals, called directly by name.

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

// Renders `keys` (the Set/array already returned by selectMaterialKeys) into listEl as sections that open and close,
// all closed at first, in a fixed order: "Your Materials", then whichever of the 6 phase buckets this calculator
// allows (in MATERIAL_BUCKETS order), then the fallback section. A section with no usable link is not drawn.
// listEl._open holds the sections the visitor opened. A list that would read the same is left as it stands; a rebuilt
// one gives the focus back to the same button or link.
const ALL_MATERIAL_BUCKETS = MATERIAL_BUCKETS.map(function (b) { return b.label; });
const SECTION_ARROW = '<svg class="mp-affiliate-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
  ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

function materialSections(keys, baseKeys, allowedBucketLabels) {
  const baseKeySet = new Set(baseKeys);
  const order = ['Your Materials']
    .concat(MATERIAL_BUCKETS.filter(function (b) { return allowedBucketLabels.indexOf(b.label) !== -1; }).map(function (b) { return b.label; }))
    .concat([MATERIALS_FALLBACK_LABEL]);
  const found = {};
  order.forEach(function (label) { found[label] = []; });

  keys.forEach(function (key) {
    const linkData = (typeof affiliateLinksData !== 'undefined') ? affiliateLinksData[key] : null;
    if (!linkData || !linkData.url || !linkData.name) {
      console.warn('Attempted to render link for key but not found in affiliateLinksData: ' + key);
      return;
    }
    let target = 'Your Materials';
    if (!baseKeySet.has(key)) {
      const label = bucketLabelForTags(linkData.tags || []);
      target = (allowedBucketLabels.indexOf(label) !== -1) ? label : MATERIALS_FALLBACK_LABEL;
    }
    found[target].push({ key: key, name: linkData.name, url: linkData.url });
  });
  return order.filter(function (label) { return found[label].length; }).map(function (label) { return { label: label, links: found[label] }; });
}

function materialSection(listEl, section) {
  const id = 'aff-section-' + section.label.toLowerCase().replace(/[^a-z]+/g, '-');
  const open = listEl._open.has(section.label);
  const holder = document.createElement('li');
  holder.className = 'mp-affiliate-section';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mp-affiliate-toggle';
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
  button.setAttribute('aria-controls', id);
  button.setAttribute('data-section', section.label);
  button.innerHTML = '<span class="mp-affiliate-section-name"></span> <span class="mp-affiliate-count"></span>' + SECTION_ARROW;
  button.firstChild.textContent = section.label;
  const count = button.querySelector('.mp-affiliate-count');
  count.textContent = section.links.length;
  const unit = document.createElement('span');
  unit.className = 'sr-only';
  unit.textContent = section.links.length === 1 ? ' link' : ' links';
  count.appendChild(unit);
  const links = document.createElement('ul');
  links.className = 'mp-affiliate-sublist';
  links.id = id;
  links.hidden = !open;
  section.links.forEach(function (link) {
    const li = document.createElement('li');
    li.setAttribute('data-aff', link.key);
    const a = document.createElement('a');
    a.href = link.url;
    a.textContent = link.name;
    a.target = '_blank';
    a.rel = 'noopener noreferrer sponsored';
    li.appendChild(a);
    links.appendChild(li);
  });
  button.addEventListener('click', function () {
    const opening = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', opening ? 'true' : 'false');
    links.hidden = !opening;
    if (opening) listEl._open.add(section.label);
    else listEl._open.delete(section.label);
  });
  holder.appendChild(button);
  holder.appendChild(links);
  return holder;
}

// What holds the focus inside the list, as a selector that finds it again after a rebuild.
function materialFocus(listEl) {
  const at = document.activeElement;
  if (!at || !listEl.contains(at)) return null;
  const section = at.getAttribute('data-section');
  if (section) return '[data-section="' + section + '"]';
  const item = at.closest('li[data-aff]');
  return item ? 'li[data-aff="' + item.getAttribute('data-aff') + '"] a' : null;
}

function renderGroupedMaterialLinks(listEl, keys, baseKeys, allowedBucketLabels) {
  const loaded = typeof affiliateLinksData !== 'undefined' && Object.keys(affiliateLinksData).length > 0;
  const sections = loaded ? materialSections(keys, baseKeys, allowedBucketLabels) : [];
  const signature = JSON.stringify(sections);
  if (!listEl._open) listEl._open = new Set();
  if (sections.length && listEl.firstChild && listEl._signature === signature) return true;

  const focused = materialFocus(listEl);
  listEl._signature = signature;
  listEl.innerHTML = '';
  sections.forEach(function (section) { listEl.appendChild(materialSection(listEl, section)); });
  const again = focused && listEl.querySelector(focused);
  if (again) again.focus({ preventScroll: true });
  return sections.length > 0;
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

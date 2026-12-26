/* ============================================================
   materials_library.js
   Saved Materials Library for Pro users
   Reads/writes from 'custom_materials' table in Supabase.
   ============================================================ */
var _matLib = [];          // in-memory cache
var _matLibLoaded = false;
/* HTML escaping */
function _libEscHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
/* A markup to save: 0 stays 0; a blank or unreadable value is 40. */
function _libMarkup(value) {
  var n = parseFloat(value);
  return isNaN(n) ? 40 : n;
}
/* ── Load library from Supabase ──────────────────────────── */
async function loadMaterialsLibrary() {
  if (!_sb) return;
  var { data, error } = await _sb
    .from('custom_materials')
    .select('*')
    .order('name', { ascending: true });
  if (error) { console.warn('Library load error:', error.message); return; }
  _matLib.length = 0;
  (data || []).forEach(function(item) { _matLib.push(item); });
  _matLibLoaded = true;
  renderLibraryTable();
  // Re-attach typeahead on all existing rows
  document.querySelectorAll('#materialsBody .item-name-input, #paintBody .item-name-input')
    .forEach(function(input) {
      delete input.dataset.typeaheadAttached;
      attachTypeahead(input);
    });
}
/* ── Save a new item ─────────────────────────────────────── */
async function saveLibraryItem(item) {
  var { data: { session } } = await _sb.auth.getSession();
  if (!session) return null;
  var payload = {
    user_id:      session.user.id,
    name:         item.name.trim(),
    unit:         item.unit || 'each',
    cost:         parseFloat(item.cost) || 0,
    markup:       _libMarkup(item.markup),
    source:       item.affiliate_id ? 'affiliate' : 'custom',
    url:          item.url ? item.url.trim() : null,
    affiliate_id: item.affiliate_id || null
  };
  var { data, error } = await _sb.from('custom_materials').insert(payload).select().single();
  if (error) { console.warn('Library save error:', error.message); return null; }
  _matLib.push(data);
  _matLib.sort((a, b) => a.name.localeCompare(b.name));
  renderLibraryTable();
  return data;
}
/* ── Delete an item ──────────────────────────────────────── */
async function deleteLibraryItem(id) {
  var { error } = await _sb.from('custom_materials').delete().eq('id', id);
  if (error) { console.warn('Library delete error:', error.message); return; }
  var idx = _matLib.findIndex(i => i.id === id);
  if (idx > -1) _matLib.splice(idx, 1);
  renderLibraryTable();
}
/* ── Update an item ──────────────────────────────────────── */
async function updateLibraryItem(id, fields) {
  var { data, error } = await _sb
    .from('custom_materials')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) { console.warn('Library update error:', error.message); return null; }
  var idx = _matLib.findIndex(i => i.id === id);
  if (idx > -1) _matLib[idx] = data;
  _matLib.sort((a, b) => a.name.localeCompare(b.name));
  renderLibraryTable();
  return data;
}
/* ── Render the library manager table ────────────────────── */
function renderLibraryTable() {
  var tbody = document.getElementById('libTableBody');
  if (!tbody) return;
  if (_matLib.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#888;padding:1rem;">No saved items yet. Add your first item below.</td></tr>';
    return;
  }
  tbody.innerHTML = _matLib.map(item => `
    <tr data-lib-id="${item.id}">
      <td><input class="est-input lib-edit" data-field="name" aria-label="Name, ${_libEscHtml(item.name)}" value="${_libEscHtml(item.name)}" /></td>
      <td>
        <select class="est-input lib-edit" data-field="source" aria-label="Type, ${_libEscHtml(item.name)}">
          <option value="custom"    ${item.source==='custom'   ?'selected':''}>Custom</option>
          <option value="affiliate" ${item.source==='affiliate'?'selected':''}>Affiliate</option>
        </select>
      </td>
      <td><input class="est-input lib-edit" data-field="cost" aria-label="Cost, ${_libEscHtml(item.name)}" type="number" min="0" step="0.01" value="${item.cost}" /></td>
      <td><input class="est-input lib-edit" data-field="markup" aria-label="Markup %, ${_libEscHtml(item.name)}" type="number" min="0" step="1" value="${item.markup}" /></td>
      <td><input class="est-input lib-edit" data-field="url" aria-label="Buy URL, ${_libEscHtml(item.name)}" value="${_libEscHtml(item.url || '')}" placeholder="https://..." /></td>
      <td class="lib-actions-cell">
        <button class="btn-lib-save" onclick="commitLibEdit('${item.id}')" title="Save changes" aria-label="Save changes, ${_libEscHtml(item.name)}">&#10003;</button>
        <button class="btn-lib-del"  onclick="confirmDeleteLib('${item.id}')" title="Delete" aria-label="Delete, ${_libEscHtml(item.name)}">&#10005;</button>
      </td>
    </tr>
  `).join('');
}
/* ── Commit inline edit ──────────────────────────────────── */
async function commitLibEdit(id) {
  var tr = document.querySelector(`[data-lib-id="${id}"]`);
  if (!tr) return;
  var fields = {};
  tr.querySelectorAll('.lib-edit').forEach(el => {
    fields[el.dataset.field] = el.tagName === 'SELECT' ? el.value : el.value;
  });
  fields.cost   = parseFloat(fields.cost)   || 0;
  fields.markup = _libMarkup(fields.markup);
  fields.url    = fields.url ? fields.url.trim() : null;
  var saved = await updateLibraryItem(id, fields);
  if (saved) showLibStatus('Saved.', 'ok');
  else showLibStatus('Couldn’t save your change. Please try again.', 'error');
}
/* ── Confirm + delete ────────────────────────────────────── */
function confirmDeleteLib(id) {
  var item = _matLib.find(i => String(i.id) === String(id));
  if (item && confirm('Delete "' + item.name + '" from your library?')) {
    deleteLibraryItem(item.id);
  }
}
/* ── Add new item from the "Add Item" form ───────────────── */
async function addLibraryItemFromForm() {
  var name   = document.getElementById('libNewName')?.value?.trim();
  var type   = document.getElementById('libNewType')?.value;
  var unit   = document.getElementById('libNewUnit')?.value?.trim() || 'each';
  var cost   = document.getElementById('libNewCost')?.value;
  var markup = document.getElementById('libNewMarkup')?.value;
  var buyUrl = document.getElementById('libNewUrl')?.value?.trim() || null;
  if (!name) { showLibStatus('Name is required.', 'error'); return; }
  var result = await saveLibraryItem({ name, unit, cost, markup, url: buyUrl, affiliate_id: (type === 'affiliate' ? null : null) });
  if (result) {
    document.getElementById('libNewName').value   = '';
    document.getElementById('libNewCost').value   = '';
    document.getElementById('libNewUnit').value   = 'each';
    document.getElementById('libNewMarkup').value = '40';
    document.getElementById('libNewUrl').value    = '';
    showLibStatus('Item added to library.', 'ok');
  }
}
function showLibStatus(msg, type, elId, ms) {
  var el = document.getElementById(elId || 'libStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = 'lib-status ' + (type === 'ok' ? 'lib-ok' : 'lib-error');
  clearTimeout(el._statusTimer);
  el._statusTimer = setTimeout(() => { el.textContent = ''; el.className = 'lib-status'; }, ms || 3000);
}
/* ── Save row item to library (from estimator row) ───────── */
async function saveRowToLibrary(btn) {
  if (!window.isPro || !window.isPro()) { openModal('upgradeModal'); return; }
  var tr = btn.closest('tr');
  if (!tr) return;
  var name   = tr.querySelector('.item-name-input')?.value?.trim();
  var cost   = tr.querySelector('.cost-input')?.value;
  var markup = tr.querySelector('.markup-row-input')?.value;
  if (!name) { alert('Enter an item name before saving to library.'); return; }
  // Get affiliate info from the row
  var affKey = tr.getAttribute('data-affkey') || null;
  var buyUrl = null;
  var affiliateId = null;
  if (affKey && typeof affiliateLinksData !== 'undefined' && affiliateLinksData[affKey]) {
    buyUrl = affiliateLinksData[affKey].url || null;
    affiliateId = affiliateLinksData[affKey].id || null;
  }
  if (!buyUrl) {
    var buyAnchor = tr.querySelector('.buy-link');
    buyUrl = (buyAnchor && buyAnchor.href && !buyAnchor.href.endsWith('#')) ? buyAnchor.href : null;
  }
  var existing = _matLib.find(i => i.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    if (!confirm('"' + name + '" is already in your library. Update it?')) return;
    var updated = await updateLibraryItem(existing.id, { cost: parseFloat(cost)||0, markup: _libMarkup(markup), url: buyUrl });
    if (!updated) { alert('Couldn’t save to your library. Please try again.'); return; }
    btn.title = 'Updated in library!';
  } else {
    var created = await saveLibraryItem({ name, cost, markup, unit: 'each', url: buyUrl, affiliate_id: affiliateId });
    if (!created) { alert('Couldn’t save to your library. Please try again.'); return; }
    btn.title = 'Saved to library!';
  }
  btn.style.color = '#7ed47e';
  clearTimeout(btn._flashTimer);
  btn._flashTimer = setTimeout(() => { btn.style.color = ''; btn.title = 'Save to My Library'; }, 2000);
}
/* ── Typeahead: attach to a name input ───────────────────── */
function attachTypeahead(input) {
  if (!input || input.dataset.typeaheadAttached) return;
  input.dataset.typeaheadAttached = '1';
  var dropdown = document.createElement('ul');
  dropdown.className = 'lib-typeahead-dropdown';
  input.parentNode.style.position = 'relative';
  input.parentNode.appendChild(dropdown);
  function showSuggestions(query) {
    dropdown.innerHTML = '';
    if (!query || query.length < 1) {
      dropdown.style.display = 'none';
      return;
    }
    var q = query.toLowerCase();
    var matches = _matLib.filter(i => i.name.toLowerCase().includes(q)).slice(0, 8);
    if (matches.length === 0) { dropdown.style.display = 'none'; return; }
    matches.forEach(item => {
      var li = document.createElement('li');
      li.className = 'lib-typeahead-item';
      li.innerHTML =
        '<span class="lib-ta-name">' + _libEscHtml(item.name) + '</span>' +
        '<span class="lib-ta-meta">' + _libEscHtml(item.source) + ' &bull; ' + _libEscHtml(item.unit) + ' &bull; $' + item.cost.toFixed(2) + '</span>';
      li.addEventListener('mousedown', function(e) {
        e.preventDefault();
        fillRowFromLibrary(input, item);
        dropdown.style.display = 'none';
      });
      dropdown.appendChild(li);
    });
    dropdown.style.display = 'block';
  }
  input.addEventListener('input', () => showSuggestions(input.value));
  input.addEventListener('focus', () => showSuggestions(input.value));
  input.addEventListener('blur',  () => setTimeout(() => { dropdown.style.display = 'none'; }, 150));
  input.addEventListener('keydown', e => typeaheadKeydown(e, dropdown));
}
/* ── Typeahead: arrow keys, Enter and Escape on a suggestion list ── */
function typeaheadKeydown(e, dropdown) {
  if (dropdown.style.display === 'none') return;
  var items = dropdown.querySelectorAll('.lib-typeahead-item');
  var active = dropdown.querySelector('.lib-typeahead-item.active');
  var idx = Array.from(items).indexOf(active);
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (active) active.classList.remove('active');
    var next = items[idx + 1] || items[0];
    if (next) next.classList.add('active');
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (active) active.classList.remove('active');
    var prev = items[idx - 1] || items[items.length - 1];
    if (prev) prev.classList.add('active');
  } else if (e.key === 'Enter' && active) {
    e.preventDefault();
    active.dispatchEvent(new MouseEvent('mousedown'));
  } else if (e.key === 'Escape') {
    dropdown.style.display = 'none';
  }
}
/* ── Fill row fields from a library item ─────────────────── */
function fillRowFromLibrary(nameInput, item) {
  var tr = nameInput.closest('tr');
  if (!tr) return;
  nameInput.value = item.name;
  var costInput   = tr.querySelector('.cost-input');
  var markupInput = tr.querySelector('.markup-row-input');
  var buyCell     = tr.querySelector('td:has(.buy-link, .buy-link-none)') ||
                    tr.querySelector('.buy-link')?.closest('td') ||
                    tr.querySelector('.buy-link-none')?.closest('td');
  if (costInput)   costInput.value   = item.cost;
  if (markupInput) markupInput.value = item.markup;
  // Populate the Buy link if the item has a URL
  if (buyCell) {
    if (item.url) {
      buyCell.innerHTML = '<a href="' + _libEscHtml(item.url) + '" target="_blank" rel="noopener" class="buy-link">Buy</a>';
    } else {
      buyCell.innerHTML = '<span class="buy-link-none">&mdash;</span>';
    }
  }
  // Trigger recalc
  if (costInput) costInput.dispatchEvent(new Event('input'));
}
/* ── Attach typeahead to all existing rows + observe new ones */
function initTypeaheadObserver() {
  function attachAll() {
    document.querySelectorAll('#materialsBody .item-name-input, #paintBody .item-name-input')
      .forEach(attachTypeahead);
  }
  attachAll();
  var observer = new MutationObserver(attachAll);
  ['materialsBody', 'paintBody'].forEach(id => {
    var el = document.getElementById(id);
    if (el) observer.observe(el, { childList: true });
  });
}

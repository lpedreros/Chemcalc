// A thin strip with the amounts of a calculator, shown while its answer is off screen. It reads what the results panel
// shows and calculates nothing.
(function () {
  'use strict';
  var split = document.querySelector('main.mp-calc-app .mp-split');
  var panel = split && split.querySelector('.mp-results-panel');
  if (!panel) return;
  var header = document.querySelector('header.header');
  var twoColumns = window.matchMedia('(min-width: 992px)');
  var CAUTION = 'Caution: see the result';

  function byId(id) { return document.getElementById(id); }
  function seen(el) { return !!el && el.getClientRects().length > 0; }

  // The element's own text: the smaller second line a value may carry (its mL, its weights) stays out.
  function own(el) {
    var copy = el.cloneNode(true);
    Array.prototype.slice.call(copy.children).forEach(function (child) { copy.removeChild(child); });
    return copy.textContent.replace(/\s*\([^)]*\)/g, '').trim();
  }

  function short(text) {
    return text.replace(/\bGallons?\b/, 'gal').replace(/\bQuarts?\b/, 'qt').replace(/\bLiters?\b/, 'L');
  }

  // One part of the answer, or nothing when the element holds no amount.
  function part(label, el, unit) {
    if (!seen(el)) return null;
    var value = short(own(el));
    return /^(< )?\d/.test(value) ? { label: label, value: unit ? value + ' ' + unit : value, at: el } : null;
  }

  // What each page's panel holds: the parts that get poured and whether the panel carries a warning about them.
  var READERS = {
    cloth: function () {
      if (panel.classList.contains('is-waiting')) {
        var line = byId('cloth-missing');
        return seen(line) ? { line: line.textContent.trim(), at: [line] } : null;
      }
      var pair = byId('hardener-amount'), parts;
      if (seen(pair) && / : /.test(own(pair))) {
        parts = own(pair).split(' : ').map(function (value, i) { return { label: i ? 'Hardener' : 'Resin', value: short(value), at: pair }; });
      } else {
        parts = [part('Resin', byId('resin-volume')), part('MEKP', byId('mekp-ccs'))];
      }
      // The headline figure is the answer here; the MEKP and hardener boxes sit further down the panel.
      return { parts: parts, at: [byId('resin-volume')] };
    },
    paint: function () {
      var named = function (slot, plain) {
        var own = (byId(slot + 'Label') || {}).textContent || '';
        return /Activator/.test(own) ? 'Activator' : /^Curing/.test(own) ? 'Curing Solution' : plain;
      };
      var guidance = ['reducerChoiceNote', 'resultRangeNote'].some(function (id) { var el = byId(id); return seen(el) && !!el.textContent.trim(); });
      var gap = byId('resultReducerNote');
      return {
        parts: [part('Base', byId('resultPaint')), part(named('resultConverter', 'Converter'), byId('resultConverter')),
                part(named('resultReducer', 'Reducer'), byId('resultReducer')), part('Accelerator', byId('resultAccelerator'))],
        caution: guidance || (seen(gap) && gap.hasAttribute('data-caution'))
      };
    },
    mekp: function () {
      var recommended = byId('mekpCompareRecommended'), status = byId('mekpStatusPill');
      return {
        parts: [part('MEKP', byId('mekpHeroValue'), 'cc'), part('Drops', byId('mekpHeroDrops'))],
        caution: /Caution/.test(recommended.textContent) || status.classList.contains('is-off')
      };
    },
    epifanes: function () {
      return { parts: [part('Component A', byId('resultBase')), part('Component B', byId('resultHardener'))] };
    }
  };
  var read = byId('resin-volume') ? READERS.cloth : byId('resultPaint') ? READERS.paint
    : byId('mekpHeroValue') ? READERS.mekp : byId('resultBase') ? READERS.epifanes : null;
  if (!read) return;

  var strip = document.createElement('button');
  strip.type = 'button';
  strip.className = 'mp-answer-strip d-print-none';
  strip.hidden = true;
  strip.innerHTML = '<span class="sr-only">Show the full answer: </span><span class="mp-answer-parts"></span>' +
    '<span class="mp-answer-more" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
    ' stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span>';
  split.parentNode.insertBefore(strip, split);
  var list = strip.querySelector('.mp-answer-parts');
  var drawn = '';

  function span(className, text) {
    var el = document.createElement('span');
    el.className = className;
    el.textContent = text;
    return el;
  }

  function draw(answer) {
    var key = JSON.stringify([answer.line, answer.caution, (answer.parts || []).map(function (p) { return [p.label, p.value]; })]);
    if (key === drawn) return;
    drawn = key;
    list.textContent = '';
    if (answer.line) list.appendChild(span('mp-answer-line', answer.line));
    (answer.parts || []).forEach(function (p) {
      var item = span('mp-answer-part', '');
      item.appendChild(span('mp-answer-label', p.label));
      item.appendChild(document.createTextNode(' '));
      item.appendChild(span('mp-answer-value', p.value));
      list.appendChild(item);
      list.appendChild(document.createTextNode(' '));
    });
    if (answer.caution) list.appendChild(span('mp-answer-caution', CAUTION));
  }

  // On screen: any of the elements that hold the answer shows inside the window.
  function onScreen(elements) {
    return elements.some(function (el) {
      var box = el.getBoundingClientRect();
      return box.bottom > 0 && box.top < window.innerHeight;
    });
  }

  function update() {
    var answer = read();
    if (answer && answer.parts) answer.parts = answer.parts.filter(Boolean);
    if (answer && !answer.line && !answer.parts.length) answer = null;
    // The strip waits for the site menu to leave the window, and goes when the calculator does.
    var show = !!answer && (!header || header.getBoundingClientRect().bottom <= 0) &&
      split.getBoundingClientRect().bottom > (strip.offsetHeight || 56) &&
      !onScreen(answer.at || answer.parts.map(function (p) { return p.at; }));
    if (answer) draw(answer);
    strip.hidden = !show;
    if (show && twoColumns.matches) {
      var column = panel.getBoundingClientRect();
      strip.style.left = column.left + 'px';
      strip.style.width = column.width + 'px';
    } else {
      strip.style.left = strip.style.width = '';
    }
  }

  var queued = false;
  function soon() {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(function () { queued = false; update(); });
  }

  strip.addEventListener('click', function () {
    var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    panel.setAttribute('tabindex', '-1');
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  });
  window.addEventListener('scroll', soon, { passive: true });
  window.addEventListener('resize', soon);
  new MutationObserver(soon).observe(panel, { childList: true, subtree: true, characterData: true, attributes: true });
  if (window.ResizeObserver) new ResizeObserver(soon).observe(split);
  soon();
})();

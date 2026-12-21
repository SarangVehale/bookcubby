// Progressive enhancement only: every page reads fully without it.
(() => {
  const side = document.getElementById('side');
  if (side) {
    const wide = matchMedia('(min-width: 62rem)');
    const sync = () => {
      side.open = wide.matches;
    };
    wide.addEventListener('change', sync);
    sync();
  }

  for (const pre of document.querySelectorAll('pre')) {
    if (!navigator.clipboard) break;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy';
    button.textContent = 'Copy';
    button.addEventListener('click', async () => {
      await navigator.clipboard.writeText(pre.querySelector('code').textContent);
      button.textContent = 'Copied';
      setTimeout(() => {
        button.textContent = 'Copy';
      }, 1500);
    });
    pre.append(button);
  }

  // Point the hero button at the visitor's own platform.
  const primary = document.getElementById('primary-download');
  if (primary && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)) {
    primary.textContent = 'Download for Linux';
    primary.href = 'download.html#linux';
  }

  // E-ink mode, the same idea as the app's: flat, black on white, 1px borders.
  const eink = document.getElementById('eink');
  if (eink) {
    const stored = () => {
      try {
        return localStorage.getItem('eink') === '1';
      } catch {
        return false;
      }
    };
    const apply = (on) => {
      document.documentElement.toggleAttribute('data-eink', on);
      eink.checked = on;
      try {
        localStorage.setItem('eink', on ? '1' : '0');
      } catch {
        /* private mode */
      }
    };
    eink.closest('label').hidden = false;
    apply(stored());
    eink.addEventListener('change', () => apply(eink.checked));
  }

  // The sample page on the front: a real reader in miniature.
  const stage = document.querySelector('[data-reader]');
  if (!stage) return;
  const book = stage.querySelector('.window');
  const flow = document.getElementById('flow');
  const mirror = document.getElementById('mirror');
  const folio = document.getElementById('folio');
  const folio2 = document.getElementById('folio2');
  const mark = document.getElementById('mark');
  const sync = document.getElementById('sync');

  // Every word gets a number, so two differently sized pages can share a place.
  let n = 0;
  for (const el of flow.querySelectorAll('h2, p')) {
    const parts = el.textContent.split(/(\s+)/);
    el.textContent = '';
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        const gap = document.createElement('span');
        gap.dataset.gap = String(n);
        gap.textContent = part;
        el.append(gap);
        continue;
      }
      const word = document.createElement('span');
      word.dataset.w = String(n++);
      word.textContent = part;
      el.append(word);
    }
  }
  mirror.innerHTML = flow.innerHTML;
  const words = [...flow.querySelectorAll('[data-w]')];
  const copies = [...mirror.querySelectorAll('[data-w]')];
  const highlight = (from, to) => {
    for (let i = from; i <= to; i++) {
      words[i].classList.add('hl');
      copies[i].classList.add('hl');
    }
    // The spaces between them, so a highlight reads as one stroke.
    for (const box of [flow, mirror])
      for (let i = from + 1; i <= to; i++)
        box.querySelector(`[data-gap="${i}"]`)?.classList.add('hl');
  };
  const first = words.findIndex((w) => w.textContent === 'Call');
  highlight(first, first + 2);

  stage.classList.add('live', 'paged');
  for (const el of stage.querySelectorAll('[hidden]')) if (el !== mark) el.hidden = false;

  // The exact width: a rounded one drifts a little further on every page.
  const step = (box) =>
    box.getBoundingClientRect().width + parseFloat(getComputedStyle(box).columnGap || '0');
  const pages = (box) =>
    Math.max(1, Math.round((box.scrollWidth - box.clientWidth) / step(box)) + 1);
  const pageOf = (box, word) =>
    Math.floor(
      (word.getBoundingClientRect().left - box.getBoundingClientRect().left + box.scrollLeft + 1) /
        step(box),
    );
  let page = 0;
  let anchor = 0;

  let mirrored = 0; // the word the phone was last opened at
  const showMirror = (at = anchor) => {
    mirrored = at;
    const p = Math.max(0, pageOf(mirror, copies[at]));
    mirror.scrollLeft = p * step(mirror);
    folio2.textContent = `Page ${p + 1} of ${pages(mirror)}`;
  };
  const show = (next) => {
    const total = pages(flow);
    page = Math.min(Math.max(next, 0), total - 1);
    flow.scrollLeft = page * step(flow);
    folio.textContent = `Page ${page + 1} of ${total}`;
    for (const b of stage.querySelectorAll('[data-turn]'))
      b.disabled = b.dataset.turn === '-1' ? page === 0 : page === total - 1;
    mark.hidden = true;
  };
  const turn = (by) => {
    show(page + by);
    const found = words.findIndex((w) => pageOf(flow, w) >= page);
    anchor = Math.max(0, found);
    if (sync.checked) showMirror();
  };
  const relayout = () => {
    show(pageOf(flow, words[anchor]));
    if (sync.checked) showMirror();
  };

  for (const b of stage.querySelectorAll('[data-turn]'))
    b.addEventListener('click', () => turn(Number(b.dataset.turn)));
  flow.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (by) {
      e.preventDefault();
      turn(by);
    }
  });
  let startX = null;
  flow.addEventListener('pointerdown', (e) => {
    startX = e.pointerType === 'touch' ? e.clientX : null;
  });
  flow.addEventListener('pointercancel', () => {
    startX = null;
  });
  flow.addEventListener('pointerup', (e) => {
    if (startX !== null && Math.abs(e.clientX - startX) > 40) turn(e.clientX < startX ? 1 : -1);
  });

  let size = 0;
  for (const b of stage.querySelectorAll('[data-size]'))
    b.addEventListener('click', () => {
      size = Math.min(Math.max(size + Number(b.dataset.size), -2), 4);
      flow.style.fontSize = `${1.125 + size * 0.1}rem`;
      relayout();
    });
  const swatches = [...stage.querySelectorAll('.swatch')];
  for (const b of swatches)
    b.addEventListener('click', () => {
      for (const other of swatches) other.setAttribute('aria-pressed', String(other === b));
      for (const w of stage.querySelectorAll('.window')) {
        w.classList.remove(...swatches.map((s) => `t-${s.dataset.theme}`));
        // The default follows the page's own light or dark colours.
        if (b.dataset.theme === 'default') delete w.dataset.paper;
        else {
          w.dataset.paper = '';
          w.classList.add(`t-${b.dataset.theme}`);
        }
      }
    });
  swatches[0].setAttribute('aria-pressed', 'true');

  // Select words to highlight them.
  let chosen = null;
  document.addEventListener('selectionchange', () => {
    const sel = getSelection();
    if (
      !sel ||
      sel.isCollapsed ||
      !flow.contains(sel.anchorNode) ||
      !flow.contains(sel.focusNode)
    ) {
      mark.hidden = true;
      return;
    }
    const range = sel.getRangeAt(0);
    const hit = words.filter((w) => range.intersectsNode(w) && pageOf(flow, w) === page);
    if (!hit.length) return;
    chosen = [Number(hit[0].dataset.w), Number(hit.at(-1).dataset.w)];
    const box = range.getBoundingClientRect();
    const host = book.getBoundingClientRect();
    mark.hidden = false;
    // Below the selection, but never down over the page controls.
    const floor = flow.parentElement.getBoundingClientRect().bottom - mark.offsetHeight - 6;
    mark.style.top = `${Math.min(box.bottom + 8, floor) - host.top}px`;
    mark.style.left = `${Math.min(Math.max(box.left - host.left, 8), host.width - 130)}px`;
  });
  mark.addEventListener('pointerdown', (e) => e.preventDefault());
  mark.addEventListener('click', () => {
    if (chosen) highlight(...chosen);
    getSelection().removeAllRanges();
    mark.hidden = true;
  });

  const state = document.getElementById('syncstate');
  sync.addEventListener('change', () => {
    state.textContent = sync.checked
      ? 'The phone follows the page'
      : 'Off. The phone stays where it was';
    if (sync.checked) showMirror();
  });
  new ResizeObserver(relayout).observe(flow);
  // With sync off the phone keeps its own place, also when its size changes.
  new ResizeObserver(() => showMirror(mirrored)).observe(mirror);
  document.fonts.ready.then(relayout);
})();

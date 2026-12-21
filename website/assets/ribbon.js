// The bookmark: it starts at the highlighted line, follows you down the page
// through each screen, ends at Download, and remembers where you stopped.
(() => {
  'use strict';
  const main = document.getElementById('main');
  if (!main || !document.querySelector('.stage .window')) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const NS = 'http://www.w3.org/2000/svg';
  const make = (name, cls, parent) => {
    const el = document.createElementNS(NS, name);
    el.setAttribute('class', cls);
    parent.append(el);
    return el;
  };
  // The ribbon lies under the page, so it never covers a word.
  const svg = make('svg', 'ribbon', main);
  svg.setAttribute('aria-hidden', 'true');
  const [silk, sheen, tip] = [
    make('path', 'silk', svg),
    make('path', 'fold', svg),
    make('path', 'tip', svg),
  ];
  const shots = [...document.querySelectorAll('.screens img')];
  const tags = ['on your computer', 'on the unfolded phone', 'on your phone'].map((text) => {
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = text;
    tag.setAttribute('aria-hidden', 'true');
    main.append(tag);
    return tag;
  });

  let length = 0;
  let hanging = 0; // the tail that shows below the book before any scrolling
  let marks = []; // [y, length along the path]

  const rect = (el) => {
    const a = el.getBoundingClientRect();
    const b = main.getBoundingClientRect();
    return {
      x: a.left - b.left,
      y: a.top - b.top,
      w: a.width,
      h: a.height,
      r: a.right - b.left,
      b: a.bottom - b.top,
    };
  };
  // Straight runs joined by soft corners.
  const route = (pts) => {
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [px, py] = pts[i - 1];
      const [x, y] = pts[i];
      const [nx, ny] = pts[i + 1];
      const r = Math.min(22, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
      const toward = (ax, ay) => {
        const l = Math.hypot(ax - x, ay - y) || 1;
        return [x + ((ax - x) / l) * r, y + ((ay - y) / l) * r];
      };
      const a = toward(px, py);
      const b = toward(nx, ny);
      d += ` L${a[0]} ${a[1]} Q${x} ${y} ${b[0]} ${b[1]}`;
    }
    const last = pts.at(-1);
    return `${d} L${last[0]} ${last[1]}`;
  };

  const measure = () => {
    const book = rect(document.querySelector('.stage .window'));
    const stage = rect(document.querySelector('.stage'));
    const sync = rect(document.getElementById('sync-how'));
    const card = rect(document.querySelector('.group.narrow .boxed'));
    const r = shots.map(rect);
    const narrow = main.clientWidth < 640;
    // The side lanes keep clear of the text: out in the page margin when there is one.
    const left = narrow ? 7 : main.getBoundingClientRect().left >= 24 ? -8 : 8;
    const right = main.clientWidth - left;
    const spine = book.r - (narrow ? 40 : 110);
    // Across the page just below the screenshots.
    const y = Math.max(...r.map((shot) => shot.b)) + (narrow ? 14 : 22);
    const tail = stage.b + 34;
    const tuck = card.x + (narrow ? 26 : 60);
    const d = [
      `M${spine} ${book.b - 40}`,
      `L${spine} ${tail - 14}`,
      `Q${spine} ${tail} ${spine - 24} ${tail}`,
      `L${left + 24} ${tail}`,
      `Q${left} ${tail} ${left} ${tail + 24}`,
      `L${left} ${y - 24}`,
      `Q${left} ${y} ${left + 24} ${y}`,
      `L${right - 24} ${y}`,
      `Q${right} ${y} ${right} ${y + 24}`,
      `L${right} ${sync.y - 60}`,
      `Q${right} ${sync.y - 36} ${right - 24} ${sync.y - 36}`,
      `L${left + 24} ${sync.y - 36}`,
      `Q${left} ${sync.y - 36} ${left} ${sync.y - 12}`,
      `L${left} ${card.y + 6}`,
      `Q${left} ${card.y + 30} ${left + 24} ${card.y + 30}`,
      `L${tuck - 18} ${card.y + 30}`,
      `Q${tuck} ${card.y + 30} ${tuck} ${card.y + 52}`,
      `L${tuck} ${card.b + 40}`,
    ].join(' ');
    for (const p of [silk, sheen]) p.setAttribute('d', d);

    length = silk.getTotalLength();
    marks = [];
    for (let l = 0; l <= length; l += 12) marks.push([silk.getPointAtLength(l).y, l]);
    marks.push([silk.getPointAtLength(length).y, length]);
    hanging = tail - (book.b - 40);
    r.forEach((shot, i) => {
      // A tag wider than its picture stays inside the page.
      tags[i].style.left = `${Math.min(shot.x + 14, main.clientWidth - tags[i].offsetWidth - 4)}px`;
      tags[i].style.top = `${shot.y - 2}px`;
    });
    draw();
  };

  const draw = () => {
    let shown = length;
    // The ribbon moves only as far as the reader scrolls, so it follows even where the system
    // asks for less motion. E-ink mode shows it whole.
    if (!document.documentElement.hasAttribute('data-eink')) {
      const eye = innerHeight * 0.72 - main.getBoundingClientRect().top;
      const hit = marks.find(([y]) => y > eye);
      shown = hit ? Math.max(hit[1], hanging) : length;
      if (scrollY + innerHeight >= document.documentElement.scrollHeight - 4) shown = length;
    }
    const at = silk.getPointAtLength(shown);
    const before = silk.getPointAtLength(Math.max(0, shown - 2));
    const angle = (Math.atan2(at.y - before.y, at.x - before.x) * 180) / Math.PI - 90;
    const w = main.clientWidth < 640 ? 3.5 : 8;
    for (const p of [silk, sheen]) p.style.strokeDasharray = `${shown} ${length + 1}`;
    tip.setAttribute('d', `M${-w} 0 L${-w} ${w * 2.4} L0 ${w * 1.2} L${w} ${w * 2.4} L${w} 0 Z`);
    tip.setAttribute('transform', `translate(${at.x} ${at.y}) rotate(${angle})`);
  };

  // Keep the reader's place on this page, only in their own browser.
  const sections = [...main.querySelectorAll('section.group')];
  const KEY = 'bookcubby-place';
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY));
    } catch {
      return null;
    }
  };
  const saved = read();
  if (saved && saved.i > 0 && sections[saved.i] && scrollY < 200) {
    const bar = document.createElement('div');
    bar.className = 'resume';
    const text = document.createElement('span');
    text.textContent = `You stopped at “${sections[saved.i].querySelector('h2').textContent}”`;
    const go = document.createElement('button');
    go.className = 'button contrast';
    go.textContent = 'Continue';
    const no = document.createElement('button');
    no.className = 'button flat';
    no.textContent = 'Dismiss';
    go.addEventListener('click', () => {
      sections[saved.i].scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
      bar.remove();
    });
    no.addEventListener('click', () => bar.remove());
    bar.append(text, go, no);
    main.prepend(bar);
  }
  let waiting = false;
  addEventListener(
    'scroll',
    () => {
      if (waiting) return;
      waiting = true;
      requestAnimationFrame(() => {
        waiting = false;
        draw();
        const i = sections.reduce(
          (best, s, n) => (s.getBoundingClientRect().top < innerHeight * 0.5 ? n : best),
          -1,
        );
        if (i >= 0)
          try {
            localStorage.setItem(KEY, JSON.stringify({ i }));
          } catch {
            /* private mode */
          }
      });
    },
    { passive: true },
  );
  new ResizeObserver(() => requestAnimationFrame(measure)).observe(main);
  document.getElementById('eink')?.addEventListener('change', () => requestAnimationFrame(measure));
  document.fonts.ready.then(measure);
  setTimeout(measure, 600);
})();

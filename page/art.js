// art.js — the page's pictures: the icons, the counting numbers and the prompt sky.
// All of it is canvas and SVG drawn here: the helper's security policy allows no image
// files, no web fonts and no internet.
(function (root) {
  'use strict';
  const STILL = window.matchMedia('(prefers-reduced-motion: reduce)');
  const DARK = window.matchMedia('(prefers-color-scheme: dark)');
  const PAD = 14;         // space around the stars
  const GUTTER = 34;      // room for the hours on the left
  const COLOURS = 8;      // --c0 to --c7 in style.css
  const ICONS = {
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    resume: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
    open_log: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
    show_folder: 'M3 6h6l2 2h10v11H3z',
    only_folder: 'M4 5h16l-6 7v6l-4 2v-8z',
    only_session: 'M4 6h16M4 12h11M4 18h7'
  };

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.appendChild(path);
    return svg;
  }

  // Counts from the number on show to the new one.
  function countUp(node, value) {
    const from = Number(node.dataset.value || 0);
    node.dataset.value = value;
    const show = function (n) { node.textContent = Math.round(n).toLocaleString('en-GB'); };
    if (STILL.matches || document.hidden || from === value) return show(value);
    let start = 0;
    requestAnimationFrame(function frame(t) {
      if (Number(node.dataset.value) !== value) return;  // a newer number has taken over
      start = start || t;
      const done = Math.min(1, (t - start) / 900);
      show(from + (value - from) * (1 - Math.pow(1 - done, 3)));
      if (done < 1) requestAnimationFrame(frame);
    });
  }

  // opts: canvas, tip, ring, onPick(id), describe(rec) -> [title, when, text]
  // It draws only when something changes, so an open page costs next to nothing.
  function createSky(opts) {
    const canvas = opts.canvas;
    const stage = canvas.parentElement;
    const ctx = canvas.getContext('2d');
    const month = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
    let records = [], colours = new Map(), lit = new Set(), selected = '', points = [], revealed = false, frame = 0;

    function draw(progress) {
      const width = stage.clientWidth, height = stage.clientHeight;
      if (!width || !height) return;  // hidden
      const ratio = window.devicePixelRatio || 1;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const css = getComputedStyle(document.documentElement);
      const value = function (name) { return css.getPropertyValue(name).trim(); };
      const palette = [];
      for (let i = 0; i < COLOURS; i++) palette.push(value('--c' + i));
      const colour = function (rec) { return palette[colours.get((rec.cwd || '').toLowerCase()) || 0]; };
      const layout = Logic.sky(records, width - GUTTER, height - 16, PAD);  // 16: room for the dates
      points = layout.points;
      points.concat(layout.ticks).forEach(function (p) { p.x += GUTTER; });

      // hour lines and dates
      ctx.font = '11px ' + value('--ui');
      ctx.fillStyle = value('--muted');
      ctx.strokeStyle = value('--line');
      ctx.lineWidth = 1;
      (height < 110 ? [12] : [6, 12, 18]).forEach(function (hour) {  // a short sky has room for noon only
        const y = Math.round(PAD + hour / 24 * (height - 16 - 2 * PAD)) + 0.5;
        ctx.beginPath();
        ctx.setLineDash([2, 6]);
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillText((hour < 10 ? '0' : '') + hour + ':00', 4, y - 3);
      });
      layout.ticks.forEach(function (tick, i) {
        ctx.textAlign = i === 0 ? 'left' : i === layout.ticks.length - 1 ? 'right' : 'center';
        ctx.fillText(month.format(tick.time), tick.x, height - 4);
      });
      ctx.textAlign = 'left';

      const edge = progress * width;
      // constellations: the prompts of one session, joined in the order they were typed
      const sessions = new Map();
      points.forEach(function (p) {
        if (!p.rec.sid) return;
        if (!sessions.has(p.rec.sid)) sessions.set(p.rec.sid, []);
        sessions.get(p.rec.sid).push(p);
      });
      sessions.forEach(function (stars) {
        stars.sort(function (a, b) { return a.x - b.x; });
        for (let i = 1; i < stars.length; i++) {
          const a = stars[i - 1], b = stars[i];
          if (b.x > edge) break;
          // not across midnight: that line would cross the whole sky
          if (new Date(a.rec.time).toDateString() !== new Date(b.rec.time).toDateString()) continue;
          ctx.globalAlpha = lit.has(a.rec.id) && lit.has(b.rec.id) ? 0.45 : 0.07;
          ctx.strokeStyle = colour(b.rec);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      });

      ctx.globalCompositeOperation = DARK.matches ? 'lighter' : 'source-over';
      points.forEach(function (p) {
        if (p.x > edge) return;
        const on = lit.has(p.rec.id);
        ctx.fillStyle = colour(p.rec);
        if (on) {  // the halo
          ctx.globalAlpha = DARK.matches ? 0.16 : 0.09;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * 3, 0, 2 * Math.PI);
          ctx.fill();
        }
        ctx.globalAlpha = on ? 0.95 : 0.16;
        ctx.beginPath();
        ctx.arc(p.x, p.y, on ? p.r : p.r * 0.8, 0, 2 * Math.PI);
        ctx.fill();
      });
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      placeRing();
    }

    function placeRing() {
      const p = points.find(function (q) { return q.rec.id === selected; });
      opts.ring.hidden = !p || !lit.has(selected);
      if (p) Object.assign(opts.ring.style, { left: p.x + 'px', top: p.y + 'px' });
    }

    // The first time, the stars come out from left to right.
    function reveal() {
      let start = 0;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(function step(t) {
        start = start || t;
        const done = Math.min(1, (t - start) / 1400);
        draw(done < 1 ? done : Infinity);
        frame = done < 1 ? requestAnimationFrame(step) : 0;
      });
    }

    function nearest(e) {
      const box = canvas.getBoundingClientRect();
      const x = e.clientX - box.left, y = e.clientY - box.top;
      let best = null, reach = 100;  // within 10px
      points.forEach(function (p) {
        const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
        if (d < reach && lit.has(p.rec.id)) { best = p; reach = d; }
      });
      return best;
    }

    function hover(e) {
      const p = nearest(e);
      opts.tip.hidden = !p;
      canvas.classList.toggle('pointing', !!p);
      if (!p) return;
      opts.describe(p.rec).forEach(function (text, i) { opts.tip.children[i].textContent = text; });
      const half = opts.tip.offsetWidth / 2;
      const below = p.y < stage.clientHeight / 2;
      opts.tip.classList.toggle('above', !below);
      Object.assign(opts.tip.style, { left: Math.max(half, Math.min(stage.clientWidth - half, p.x)) + 'px',
                                      top: (p.y + (below ? 12 : -12)) + 'px' });
    }

    canvas.addEventListener('pointermove', hover);
    canvas.addEventListener('pointerleave', function () { opts.tip.hidden = true; });
    canvas.addEventListener('click', function (e) {
      const p = nearest(e);
      if (p) opts.onPick(p.rec.id);
    });
    const redraw = function () { if (!frame) draw(Infinity); };
    new ResizeObserver(redraw).observe(stage);
    DARK.addEventListener('change', redraw);

    return {
      draw: function (all, tints, shown, id) {
        records = all;
        colours = tints;
        lit = shown;
        selected = id;
        opts.tip.hidden = true;
        if (!revealed && all.length && !STILL.matches && !document.hidden) reveal();
        else redraw();
        revealed = revealed || !!all.length;
      },
      select: function (id) { selected = id; placeRing(); }
    };
  }

  root.Art = { icon: icon, hasIcon: function (name) { return Object.prototype.hasOwnProperty.call(ICONS, name); },
               countUp: countUp, createSky: createSky, COLOURS: COLOURS };
})(window);

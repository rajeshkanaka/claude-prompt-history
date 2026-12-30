// logic.js — the page's rules with no DOM in them, so `node logic.test.js` can check them.
// Search rules match `ccp`: every word must appear in the prompt, in any order, any
// letter case; "quoted words" must appear together. The folder path is NOT searched:
// with a folder named Notes, the word "notes" matched every prompt under it.
(function (root) {
  'use strict';

  function parseQuery(q) {
    const terms = [];
    const re = /"([^"]+)"|(\S+)/g;
    let m;
    while ((m = re.exec(q || ''))) {
      const term = (m[1] || m[2]).replace(/"/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (term) terms.push(term);
    }
    return terms;
  }

  // The folder itself, plus everything below it unless deep is false.
  // Letter case is ignored, like the macOS file system.
  function inFolder(cwd, folder, deep) {
    if (!folder) return true;
    const c = (cwd || '').toLowerCase();
    const f = folder.toLowerCase();
    return c === f || (deep !== false && c.startsWith(f.endsWith('/') ? f : f + '/'));
  }

  // Calendar days in the browser's own time zone: the log stores UTC, people think in local days.
  function range(when, now) {
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const day = 86400000;
    if (when === 'today') return { from: midnight, to: Infinity };
    if (when === 'yesterday') return { from: midnight - day, to: midnight };
    const n = parseInt(when, 10);
    if (n > 0) return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).getTime(), to: Infinity };
    return { from: -Infinity, to: Infinity };
  }

  // Adds the fields filtering needs once, instead of on every keystroke.
  function prepare(rec) {
    rec.time = Date.parse(rec.ts) || 0;
    rec.hay = rec.prompt.toLowerCase().replace(/\s+/g, ' ');  // a phrase may span a line break
    rec.words = rec.hay.trim() ? rec.hay.trim().split(' ').length : 0;
    return rec;
  }

  function dayStart(time, back) {
    const d = new Date(time);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (back || 0)).getTime();
  }

  // The numbers at the top of the page. A streak is days in a row with a prompt; a day that
  // has no prompt yet does not break it until the day is over.
  function totals(records, now) {
    const folders = new Set();
    const days = new Set();
    let words = 0;
    records.forEach(function (rec) {
      if (rec.cwd) folders.add(rec.cwd.toLowerCase());
      days.add(dayStart(rec.time));
      words += rec.words;
    });
    const today = (now || new Date()).getTime();
    let back = days.has(dayStart(today)) ? 0 : 1;
    let streak = 0;
    while (days.has(dayStart(today, back++))) streak++;
    return { prompts: records.length, words: words, folders: folders.size, streak: streak };
  }

  // A colour number for each folder. A folder keeps the colour it has (kept), so nothing changes
  // colour under your eyes. New ones take the least used colour, busiest first.
  function folderColours(records, size, kept) {
    const counts = new Map();
    records.forEach(function (rec) {
      const key = (rec.cwd || '').toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const colours = new Map(kept || []);
    const used = new Array(size).fill(0);
    colours.forEach(function (n) { used[n]++; });
    Array.from(counts.keys()).sort(function (a, b) {
      return counts.get(b) - counts.get(a) || (a < b ? -1 : 1);
    }).forEach(function (key) {
      if (colours.has(key)) return;
      const n = used.indexOf(Math.min.apply(null, used));
      colours.set(key, n);
      used[n]++;
    });
    return colours;
  }

  // Where each prompt sits in the sky: left to right is the date, top to bottom the local time
  // of day. A young log still spans two weeks, so its first prompts are not stretched apart.
  function sky(records, width, height, pad, now) {
    let from = (now || new Date()).getTime();
    let to = from;
    records.forEach(function (rec) {
      if (!rec.time) return;
      from = Math.min(from, rec.time);
      to = Math.max(to, rec.time);
    });
    from = Math.min(dayStart(from), dayStart(to, 13));
    const x = function (time) { return pad + (time - from) / (to - from || 1) * (width - 2 * pad); };
    const points = records.filter(function (rec) { return rec.time; }).map(function (rec) {
      const d = new Date(rec.time);
      const minutes = d.getHours() * 60 + d.getMinutes();
      return { rec: rec, x: x(rec.time), y: pad + minutes / 1440 * (height - 2 * pad),
               r: 1.4 + Math.min(3, Math.log10(1 + rec.prompt.length)) * 0.8 };
    });
    const ticks = [0, 0.25, 0.5, 0.75, 1].map(function (at) {
      const time = from + at * (to - from);
      return { time: time, x: x(time) };
    });
    return { points: points, ticks: ticks };
  }

  function filter(records, f, now) {
    const terms = parseQuery(f.q);
    const r = range(f.when, now || new Date());
    return records.filter(function (rec) {
      if (f.session && rec.sid !== f.session) return false;
      if (f.kind === 'prompts' && rec.skill) return false;
      if (f.kind === 'commands' && !rec.skill) return false;
      if (rec.time < r.from || rec.time >= r.to) return false;
      if (!inFolder(rec.cwd, f.folder, f.deep)) return false;
      return terms.every(function (t) { return rec.hay.indexOf(t) !== -1; });
    });
  }

  function tilde(path, home) {
    if (home && path === home) return '~';
    return home && path.startsWith(home + '/') ? '~' + path.slice(home.length) : path;
  }

  // Dropdown entries: every folder a prompt was run in, plus the folders above it,
  // each with the number of prompts in it and below. Sorted so children follow parents.
  function folderOptions(records, home) {
    const counts = new Map();   // keyed without letter case: Part3 and part3 are one folder on a Mac
    const spelling = new Map();
    const homeKey = (home || '').toLowerCase();
    records.forEach(function (rec) {
      if (!rec.cwd || rec.cwd[0] !== '/') return;
      const stop = inFolder(rec.cwd, home) ? homeKey : rec.cwd.toLowerCase();  // outside home: the folder itself only
      let p = rec.cwd;
      for (;;) {
        const key = p.toLowerCase();
        counts.set(key, (counts.get(key) || 0) + 1);
        if (!spelling.has(key)) spelling.set(key, p);
        const up = p.slice(0, p.lastIndexOf('/'));
        if (key === stop || !up) break;
        p = up;
      }
    });
    const parts = function (p) { return tilde(p, home).toLowerCase().split('/'); };
    return Array.from(spelling.values()).sort(function (a, b) {
      const x = parts(a), y = parts(b);
      if ((x[0] === '~') !== (y[0] === '~')) return x[0] === '~' ? -1 : 1;  // home tree first
      for (let i = 0; i < Math.min(x.length, y.length); i++) {
        if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
      }
      return x.length - y.length;
    }).map(function (p) {
      const shown = tilde(p, home);
      const under = shown[0] === '~';
      return { path: p, count: counts.get(p.toLowerCase()),
               depth: under ? shown.split('/').length - 1 : 0,
               name: under ? (shown === '~' ? 'Home folder' : shown.slice(shown.lastIndexOf('/') + 1)) : shown };
    });
  }

  // The line above the list, in plain words.
  function summary(count, folders, folder, deep, home) {
    const n = count.toLocaleString('en-GB') + (count === 1 ? ' prompt' : ' prompts');
    if (!folder) return n + ' in ' + folders.toLocaleString('en-GB') + (folders === 1 ? ' folder' : ' folders');
    const name = tilde(folder, home) === '~' ? 'your home folder' : tilde(folder, home);
    return deep === false ? n + ' typed in ' + name + ' itself' : n + ' from ' + name + ' and the folders inside it';
  }

  // Splits text into [string, isMatch] pieces so matches can be marked without building HTML.
  function pieces(text, terms) {
    if (!terms.length) return [[text, false]];
    // A pattern, not indexOf on a lower-cased copy: some letters change length in lower case
    // and would shift every mark after them. A space in a phrase matches any white space.
    const pattern = new RegExp(terms.map(function (t) {
      return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
    }).join('|'), 'gi');
    const out = [];
    let pos = 0;
    let m;
    while ((m = pattern.exec(text))) {
      if (!m[0]) { pattern.lastIndex++; continue; }
      if (m.index > pos) out.push([text.slice(pos, m.index), false]);
      out.push([m[0], true]);
      pos = m.index + m[0].length;
    }
    if (pos < text.length) out.push([text.slice(pos), false]);
    return out.length ? out : [[text, false]];
  }

  // Codex puts generated text first ("# Files mentioned by the user", browser state) and the
  // typed request after a "## My request" heading. The preview should show the request.
  const REQUEST = /\n## My request[^\n]*\n/;

  // One-line preview for the list. Starts near the first match when that is not already in view.
  function snippet(prompt, terms, max) {
    const req = REQUEST.exec(prompt);
    let start = req ? req.index + req[0].length : 0;
    if (terms.length) {
      const low = prompt.toLowerCase();
      const hits = terms.map(function (t) { return low.indexOf(t); }).filter(function (i) { return i >= 0; });
      const first = hits.length ? Math.min.apply(null, hits) : -1;
      if (first >= 0 && (first < start || first > start + max * 0.6)) start = Math.max(0, first - 40);
    }
    const cut = prompt.slice(start, start + max).replace(/\s+/g, ' ').trim();
    return (start > 0 ? '… ' : '') + cut + (start + max < prompt.length ? ' …' : '');
  }

  const api = { parseQuery: parseQuery, inFolder: inFolder, range: range, prepare: prepare, filter: filter,
                tilde: tilde, folderOptions: folderOptions, summary: summary, pieces: pieces, snippet: snippet,
                totals: totals, folderColours: folderColours, sky: sky };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(typeof window !== 'undefined' ? window : globalThis);

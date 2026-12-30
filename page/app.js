// app.js — draws the page. Prompt text is only ever placed with textContent, never as HTML:
// real prompts contain tags, and this page has buttons that act on the Mac.
// Nothing you type is written into the address bar: Chrome keeps every address in its history.
(function () {
  'use strict';
  const $ = function (id) { return document.getElementById(id); };
  const el = function (tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  const PAGE = 200;  // rows drawn at a time; "Show more" adds the next batch
  const NO_KEY = 'This browser does not hold the key for this page yet. Open "My Prompts" from your Desktop and it will work here. If it still does not, tell Claude: "recreate the My Prompts shortcut".';
  const state = { records: [], rows: [], home: '', health: {}, error: '', session: '', selected: '',
                  shown: PAGE, loadedAt: 0, stamp: '', started: false, down: false, colours: new Map() };
  const LOST = 'This page lost contact with its helper on this Mac. It will try again by itself. If this stays, tell Claude: "check the prompts page".';
  const SKY_KEY = 'prompts-page-sky';  // remembers only whether the sky is hidden
  const sky = Art.createSky({ canvas: $('stars'), tip: $('tip'), ring: $('ring'), onPick: select,
                              describe: function (rec) {
                                const when = new Date(rec.time);
                                return [shortFolder(rec.cwd), DAY.format(when) + ', ' + TIME.format(when),
                                        Logic.snippet(rec.prompt, Logic.parseQuery($('q').value), 110)];
                              } });

  function filters() {
    return { q: $('q').value, folder: $('folder').value, deep: $('deep').checked, when: $('when').value,
             kind: $('kind').value, session: state.session };
  }
  function current() { return state.rows.find(function (r) { return r.id === state.selected; }); }
  function tint(cwd) { return 'c' + (state.colours.get((cwd || '').toLowerCase()) || 0); }
  function mark(node, text, terms) {
    Logic.pieces(text, terms).forEach(function (p) {
      node.appendChild(p[1] ? el('mark', '', p[0]) : document.createTextNode(p[0]));
    });
  }

  function toast(message, bad) {
    const t = $('toast');
    t.textContent = message;
    t.className = 'toast on' + (bad ? ' bad' : '');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.className = 'toast'; }, 2600);
  }

  // keepDetail: a background refresh leaves the prompt you are reading alone.
  function render(keepDetail) {
    const terms = Logic.parseQuery($('q').value);
    const before = state.selected;
    state.rows = Logic.filter(state.records, filters());
    if (!current()) state.selected = state.rows.length ? state.rows[0].id : '';
    $('deep').disabled = !$('folder').value;
    renderCount();
    renderList(terms);
    if (!(keepDetail && before && state.selected === before)) renderDetail(terms);
    renderLegend();
    drawSky();
  }

  function drawSky() {
    sky.draw(state.records, state.colours, new Set(state.rows.map(function (r) { return r.id; })), state.selected);
  }

  // The busiest folders, each in its colour. A click shows that folder; another shows them all.
  function renderLegend() {
    const box = $('legend');
    const counts = new Map();
    state.records.forEach(function (r) {
      const key = r.cwd.toLowerCase();
      if (!key) return;
      if (!counts.has(key)) counts.set(key, { cwd: r.cwd, n: 0 });
      counts.get(key).n++;
    });
    const picked = $('folder').value.toLowerCase();
    box.textContent = '';
    Array.from(counts.values()).sort(function (a, b) { return b.n - a.n; }).slice(0, 6).forEach(function (f) {
      const chip = el('button', 'chip ' + tint(f.cwd), shortFolder(f.cwd));
      chip.type = 'button';
      chip.dataset.do = 'pick_folder';
      chip.dataset.path = f.cwd;
      chip.title = Logic.tilde(f.cwd, state.home) + ': ' + f.n.toLocaleString('en-GB') + (f.n === 1 ? ' prompt' : ' prompts');
      chip.setAttribute('aria-pressed', String(f.cwd.toLowerCase() === picked));
      box.appendChild(chip);
    });
  }

  function renderStats() {
    const totals = Logic.totals(state.records);
    ['prompts', 'words', 'folders', 'streak'].forEach(function (k) { Art.countUp($('stat-' + k), totals[k]); });
  }

  function renderCount() {
    const box = $('count');
    const f = filters();
    box.textContent = '';
    if (state.error) { box.textContent = 'The prompt log could not be read: ' + state.error; return; }
    const folders = new Set(state.rows.map(function (r) { return r.cwd; })).size;
    box.appendChild(document.createTextNode(Logic.summary(state.rows.length, folders, f.folder, f.deep, state.home)));
    if (state.session) {
      box.appendChild(document.createTextNode('. One session only. '));
      box.appendChild(action('Show all sessions', 'all_sessions', '', false, 'link'));
    }
  }

  function shortFolder(cwd) {
    const shown = Logic.tilde(cwd, state.home);
    return shown === '~' ? 'Home folder' : shown.split('/').slice(-2).join('/');
  }

  function renderList(terms) {
    const list = $('list');
    list.textContent = '';
    if (!state.rows.length) {
      list.appendChild(el('p', 'hint', state.records.length
        ? 'No prompts match. Try fewer words, a longer time, or All folders.'
        : 'No prompts have been saved yet.'));
      return;
    }
    let lastDay = '';
    state.rows.slice(0, state.shown).forEach(function (rec) {
      const when = new Date(rec.time);
      const day = DAY.format(when);
      if (day !== lastDay) { list.appendChild(el('h2', 'day', day)); lastDay = day; }
      const row = el('button', (rec.skill ? 'row cmd ' : 'row ') + tint(rec.cwd));
      row.type = 'button';
      row.dataset.id = rec.id;
      if (rec.id === state.selected) row.setAttribute('aria-current', 'true');
      row.appendChild(el('span', 'time', TIME.format(when)));
      row.appendChild(el('span', 'where', shortFolder(rec.cwd)));
      const snip = el('span', 'snip');
      mark(snip, Logic.snippet(rec.prompt, terms, 220), terms);
      row.appendChild(snip);
      list.appendChild(row);
    });
    const left = state.rows.length - state.shown;
    if (left > 0) {
      list.appendChild(action('Show ' + Math.min(PAGE, left) + ' more (' + left.toLocaleString('en-GB') + ' left)', 'more', '', false, 'more'));
    }
  }

  function action(label, name, off, primary, cls) {
    const b = el('button', primary ? 'primary' : cls || '', label);
    b.type = 'button';
    b.dataset.do = name;
    if (Art.hasIcon(name)) b.prepend(Art.icon(name));
    if (off) { b.disabled = true; b.title = off; }
    return b;
  }

  function renderDetail(terms) {
    const box = $('detail');
    box.textContent = '';
    const rec = current();
    const fresh = !rec || box.dataset.id !== rec.id;  // animate a newly picked prompt, not every keystroke
    box.dataset.id = rec ? rec.id : '';
    if (!rec) { box.appendChild(el('p', 'hint', 'Pick a prompt in the list to read it in full.')); return; }
    const when = new Date(rec.time);
    const sheet = box.appendChild(el('div', 'sheet ' + tint(rec.cwd) + (fresh ? ' enter' : '')));
    sheet.appendChild(el('p', 'eyebrow', shortFolder(rec.cwd)));
    sheet.appendChild(el('h2', 'when', DAY.format(when) + ', ' + TIME.format(when)));
    sheet.appendChild(el('p', 'path', Logic.tilde(rec.cwd, state.home)));
    const facts = sheet.appendChild(el('p', 'facts'));
    facts.appendChild(el('span', '', rec.words.toLocaleString('en-GB') + (rec.words === 1 ? ' word' : ' words')));
    if (rec.branch) facts.appendChild(el('span', '', 'branch ' + rec.branch));
    if (rec.skill) facts.appendChild(el('span', '', 'slash command'));
    const gone = rec.dir ? '' : 'This folder no longer exists.';
    const acts = el('div', 'actions');
    acts.appendChild(action('Copy prompt', 'copy', '', true));
    acts.appendChild(action('Reopen this session', 'resume', gone || (rec.live ? '' : 'Claude Code has no saved session for this prompt.')));
    acts.appendChild(action('Open folder log', 'open_log', gone || (rec.log ? '' : 'This folder has no user_prompt.md.')));
    acts.appendChild(action('Show folder in Finder', 'show_folder', gone));
    acts.appendChild(action('Only this folder', 'only_folder', ''));
    if (rec.sid && !state.session) acts.appendChild(action('Only this session', 'only_session', ''));
    sheet.appendChild(acts);
    const notes = [];
    if (gone) notes.push('This folder no longer exists, so its buttons are off.');
    else if (!rec.live) notes.push('Reopen is off: Claude Code has no saved session for this prompt. It keeps sessions for about 30 days, and prompts typed in Codex were never Claude sessions.');
    if (rec.cut) notes.push('This prompt was very long. Only the first part was saved.');
    notes.forEach(function (n) { sheet.appendChild(el('p', 'note', n)); });
    mark(sheet.appendChild(el('div', rec.skill ? 'prompt cmd' : 'prompt')), rec.prompt, terms);
    box.scrollTop = 0;
  }

  function renderHealth() {
    const box = $('health');
    const h = state.health;
    box.textContent = '';
    box.className = 'health';
    if (!h.registered) {
      box.classList.add('bad');
      box.textContent = 'New prompts are not being saved: the logger is missing from Claude Code\'s settings. Tell Claude: "restore the prompt logger".';
    } else if (h.error) {
      box.classList.add('bad');
      box.appendChild(document.createTextNode('The logger reported a problem: ' + h.error + ' '));
      box.appendChild(action('Mark as seen', 'mark_errors_seen', '', false, 'link'));
    } else if (state.records.length) {
      const last = new Date(Math.max.apply(null, state.records.map(function (r) { return r.time; })));
      const today = DAY.format(last) === DAY.format(new Date());
      box.textContent = 'Saving is on. Latest prompt: ' + (today ? 'today' : DAY.format(last)) + ' at ' + TIME.format(last);
    }
  }

  function fillFolders() {
    const select = $('folder');
    const keep = select.value;
    select.textContent = '';
    select.appendChild(new Option('All folders (' + state.records.length.toLocaleString('en-GB') + ')', ''));
    Logic.folderOptions(state.records, state.home).forEach(function (o) {
      select.appendChild(new Option('\u00A0\u00A0\u00A0'.repeat(o.depth) + o.name + '  (' + o.count + ')', o.path));
    });
    setFolder(keep);
  }

  // Accepts a folder that is not in the dropdown (a link, or a folder with no prompts of its own).
  function setFolder(path) {
    const select = $('folder');
    if (path && path[0] === '~') path = state.home + path.slice(1);
    select.value = path || '';
    if (path && select.value !== path) {
      select.appendChild(new Option(Logic.tilde(path, state.home), path));
      select.value = path;
    }
  }

  // A link may open the page on a search: /?q=unit+3&folder=~/Study/Notes&when=45&deep=0
  function readUrl() {
    const p = new URLSearchParams(location.search);
    ['q', 'when', 'kind'].forEach(function (k) { $(k).value = p.get(k) || ''; });
    setFolder(p.get('folder') || '');
    $('deep').checked = p.get('deep') !== '0';
    Object.assign(state, { session: p.get('session') || '', selected: p.get('id') || '' });
  }

  function select(id) {
    const i = state.rows.findIndex(function (r) { return r.id === id; });
    if (i < 0) return;
    const terms = Logic.parseQuery($('q').value);
    state.selected = id;
    if (i >= state.shown) {  // a star, or the arrow keys, may reach past the rows drawn so far
      state.shown = Math.ceil((i + 1) / PAGE) * PAGE;
      renderList(terms);
    }
    document.querySelectorAll('.row[aria-current]').forEach(function (r) { r.removeAttribute('aria-current'); });
    const row = document.querySelector('.row[data-id="' + id + '"]');
    if (row) { row.setAttribute('aria-current', 'true'); row.scrollIntoView({ block: 'nearest' }); }
    renderDetail(terms);
    sky.select(id);
  }
  function step(by) {
    const i = state.rows.findIndex(function (r) { return r.id === state.selected; }) + by;
    if (i >= 0 && i < state.rows.length) select(state.rows[i].id);
  }

  async function copy(text) {
    const ok = await Helper.copy(text);
    toast(ok ? 'Copied the prompt' : 'Could not copy. Select the text and copy it yourself.', !ok);
  }

  async function send(name, id) {
    const res = await Helper.act(name, id);
    if (res.status === 403) toast(NO_KEY, true);
    else if (!res.body) toast('This page lost contact with its helper. Reload the page.', true);
    else toast(res.body.message, !res.body.ok);
  }

  function clearFilters() {
    ['q', 'folder', 'when', 'kind'].forEach(function (id) { $(id).value = ''; });
    $('deep').checked = true;
    state.session = '';
  }

  function onClick(e) {
    const row = e.target.closest('.row');
    if (row) return select(row.dataset.id);
    const b = e.target.closest('[data-do]');
    if (!b || b.disabled) return;
    const rec = current();
    const name = b.dataset.do;
    if (name === 'more') { state.shown += PAGE; render(); }
    else if (name === 'all_sessions') { state.session = ''; state.shown = PAGE; render(); }
    else if (name === 'mark_errors_seen') send(name).then(load);
    else if (name === 'pick_folder') {
      setFolder(b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.path);
      state.shown = PAGE;
      render();
    }
    else if (!rec) return;
    else if (name === 'copy') copy(rec.prompt);
    else if (name === 'only_folder') { setFolder(rec.cwd); $('deep').checked = false; state.shown = PAGE; render(); }
    else if (name === 'only_session') { clearFilters(); state.session = rec.sid; state.shown = PAGE; render(); }
    else send(name, rec.id);
  }

  // Enter deliberately does nothing: pressing it after typing a search must not overwrite the clipboard.
  function onKey(e) {
    const tag = e.target.tagName;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (tag === 'SELECT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      step(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === '/' && tag !== 'INPUT' && tag !== 'SELECT') {
      e.preventDefault();
      $('q').focus();
    }
  }

  function stopped(message) {
    state.stamp = '';  // so the next good answer redraws and clears this message
    ['count', 'health', 'list', 'detail', 'legend'].forEach(function (id) { $(id).textContent = ''; });
    $('detail').dataset.id = '';
    document.body.classList.add('stopped');  // hides the sky and the numbers
    $('list').appendChild(el('p', 'hint', message));
  }

  function showSky(shown) {
    $('sky').classList.toggle('closed', !shown);
    $('sky-toggle').textContent = shown ? 'Hide sky' : 'Show sky';
    $('sky-toggle').setAttribute('aria-expanded', String(shown));
  }

  async function load() {
    const res = await Helper.getPrompts();
    if (res.status === 403) return stopped(NO_KEY);
    if (!res.body || !res.body.records) {
      if (!state.started || state.stamp === '') return stopped(LOST);
      state.down = true;  // one missed refresh must not wipe what you are reading: say so and keep it
      Object.assign($('health'), { textContent: LOST, className: 'health bad' });
      return;
    }
    const data = res.body;
    state.loadedAt = Date.now();
    if (state.down) { state.down = false; renderHealth(); }
    // A background refresh that found nothing new must not redraw: it would lose your place.
    const stamp = data.records.length + (data.records[0] || {}).id + JSON.stringify(data.health) + data.error;
    if (stamp === state.stamp) return;
    const background = state.started && state.stamp !== '';
    const records = data.records.map(Logic.prepare);
    Object.assign(state, { records: records, home: data.home, health: data.health,
                           error: data.error, stamp: stamp,
                           colours: Logic.folderColours(records, Art.COLOURS, state.colours) });
    document.body.classList.remove('stopped');
    // Keep the row you are on where it is, even when new rows arrive above it.
    const rowTop = function () { const r = document.querySelector('.row[aria-current]'); return r ? r.getBoundingClientRect().top : null; };
    const place = [$('list').scrollTop, $('detail').scrollTop, rowTop()];
    if (document.activeElement !== $('folder')) fillFolders();  // not while the list of folders is open
    const first = !state.started;
    if (first) { readUrl(); state.started = true; }
    render(background);
    renderHealth();
    renderStats();
    if (first) {  // the list slides in once, not at every keystroke
      $('list').classList.add('intro');
      setTimeout(function () { $('list').classList.remove('intro'); }, 900);
    }
    if (background) {
      $('list').scrollTop = place[0];
      if (place[2] !== null && rowTop() !== null) $('list').scrollTop += rowTop() - place[2];
      $('detail').scrollTop = place[1];
    }
  }
  function refresh() { if (!document.hidden && Date.now() - state.loadedAt > 5000) load(); }

  ['q', 'folder', 'deep', 'when', 'kind'].forEach(function (id) {
    $(id).addEventListener('input', function () { state.shown = PAGE; render(); });
  });
  $('filters').addEventListener('submit', function (e) { e.preventDefault(); });
  $('reset').addEventListener('click', function () { clearFilters(); state.shown = PAGE; render(); $('q').focus(); });
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  // New prompts appear by themselves: on coming back to the page, and once a minute while it is in view.
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  setInterval(refresh, 60000);
  $('sky-toggle').addEventListener('click', function () {
    const shown = $('sky').classList.contains('closed');
    showSky(shown);
    try { localStorage.setItem(SKY_KEY, shown ? '' : 'hidden'); } catch (e) { /* storage blocked */ }
  });
  try { showSky(localStorage.getItem(SKY_KEY) !== 'hidden'); } catch (e) { showSky(true); }
  Helper.takeKey(load);
  load();
})();

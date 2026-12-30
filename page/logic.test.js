// Run: node ~/.claude/prompts-page/logic.test.js
const assert = require('assert');
const L = require('./logic.js');

const HOME = '/Users/me';
const rec = (ts, cwd, prompt, extra) => L.prepare(Object.assign({ ts, cwd, prompt, sid: 's1', skill: false }, extra));
const NOW = new Date(2026, 11, 20, 15, 0, 0);          // 20 Dec 2026, 15:00 local
const local = (y, m, d, h, min) => new Date(y, m - 1, d, h, min).toISOString();

const data = [
  rec(local(2026, 12, 20, 14, 26), HOME, '/ultrathink', { skill: true, sid: 's9' }),
  rec(local(2026, 12, 11, 0, 22), HOME + '/Study/Notes/Course/Unit3', 'prepare markdown for Unit 3 notes as per syllabus'),
  rec(local(2026, 12, 10, 20, 37), HOME + '/Study/Notes/Course/Unit3', 'prepare the answer bank'),
  rec(local(2026, 10, 2, 9, 0), HOME + '/Study/Notes/Course-old', 'unit 3 old notes'),
  rec(local(2026, 12, 19, 23, 59), '/usr/local/bin', '<b onclick="x()">tag</b> Unit 3'),
];
const ids = (f) => L.filter(data, Object.assign({ q: '', folder: '', deep: true, when: '', kind: '', session: '' }, f), NOW).map((r) => data.indexOf(r));

// query: words in any order, quoted phrase, case ignored, stray quote ignored
assert.deepStrictEqual(L.parseQuery('  Notes "Unit 3" '), ['notes', 'unit 3']);
assert.deepStrictEqual(L.parseQuery('"unit'), ['unit']);
assert.deepStrictEqual(ids({ q: 'notes unit 3' }), [1, 3]);
assert.deepStrictEqual(ids({ q: '"unit 3 notes"' }), [1]);
assert.deepStrictEqual(ids({ q: 'NOTES zzz' }), []);
assert.deepStrictEqual(ids({ q: 'unit3 bank' }), [], 'folder names are not searched');
assert.deepStrictEqual(ids({ q: 'notes' }), [1, 3], 'a folder called Notes must not match the word notes');

// folder: subtree, case-insensitive, no prefix collision (Course must not match Course-old)
assert.deepStrictEqual(ids({ folder: HOME + '/Study/Notes/Course' }), [1, 2]);
assert.deepStrictEqual(ids({ folder: HOME + '/study/notes/course' }), [1, 2]);
assert.deepStrictEqual(ids({ folder: HOME + '/Study/Notes' }), [1, 2, 3]);
assert.strictEqual(L.inFolder('/', '/'), true);
// "Include folders inside it" switched off: only prompts typed in that very folder
assert.deepStrictEqual(ids({ folder: HOME, deep: false }), [0]);
assert.deepStrictEqual(ids({ folder: HOME + '/Study/Notes', deep: false }), []);
assert.deepStrictEqual(ids({ folder: HOME + '/study/notes/course/unit3', deep: false }), [1, 2]);

// dates are local days: a prompt at 00:22 on the 11th belongs to the 11th
assert.deepStrictEqual(ids({ when: 'today' }), [0]);
assert.deepStrictEqual(ids({ when: 'yesterday' }), [4]);
assert.deepStrictEqual(ids({ when: '9' }), [0, 1, 4], '9 days back = from 11 Dec 00:00 local');
assert.deepStrictEqual(ids({ when: '10' }), [0, 1, 2, 4]);
assert.deepStrictEqual(ids({ when: '' }).length, 5);

// kind and session
assert.deepStrictEqual(ids({ kind: 'commands' }), [0]);
assert.deepStrictEqual(ids({ kind: 'prompts' }), [1, 2, 3, 4]);
assert.deepStrictEqual(ids({ session: 's9' }), [0]);

// folder dropdown: parents before children, counts include everything below
const opts = L.folderOptions(data, HOME);
assert.deepStrictEqual(opts.map((o) => [o.name, o.depth, o.count]), [
  ['Home folder', 0, 4], ['Study', 1, 3], ['Notes', 2, 3],
  ['Course', 3, 2], ['Unit3', 4, 2], ['Course-old', 3, 1],
  ['/usr/local/bin', 0, 1],
]);

// highlighting: pieces rebuild the exact text, overlaps merge, tags stay plain text
const p = L.pieces('Unit 3 notes, unit 3', ['unit 3', 'it 3 n']);
assert.strictEqual(p.map((x) => x[0]).join(''), 'Unit 3 notes, unit 3');
assert.strictEqual(p.filter((x) => x[1]).map((x) => x[0]).join('|'), 'Unit 3|unit 3');
assert.deepStrictEqual(L.pieces('<b>x</b>', []), [['<b>x</b>', false]]);

// preview: jumps to a late match, flattens line breaks
const long = 'a'.repeat(500) + '\nneedle here';
assert.ok(L.snippet(long, ['needle'], 220).includes('needle'));
assert.ok(L.snippet(long, ['needle'], 220).startsWith('… '));
assert.strictEqual(L.snippet('one\n\ntwo', [], 220), 'one two');
// Codex prompts: the preview shows the typed request, not the generated text before it
const codex = '# Files mentioned by the user:\n\n## a.pdf: /x/a.pdf\n\n## My request for Codex:\nwhy is the build slow?';
assert.strictEqual(L.snippet(codex, [], 220), '… why is the build slow?');
assert.ok(L.snippet(codex, ['a.pdf'], 220).includes('a.pdf'), 'a match in the generated part is still shown');

// the line above the list
assert.strictEqual(L.summary(2396, 160, '', true, HOME), '2,396 prompts in 160 folders');
assert.strictEqual(L.summary(1, 1, '', true, HOME), '1 prompt in 1 folder');
assert.strictEqual(L.summary(16, 3, HOME + '/Study/Notes/Course', true, HOME), '16 prompts from ~/Study/Notes/Course and the folders inside it');
assert.strictEqual(L.summary(166, 1, HOME, false, HOME), '166 prompts typed in your home folder itself');

assert.strictEqual(L.tilde(HOME + '/x', HOME), '~/x');
assert.strictEqual(L.tilde('/Users/meow/x', HOME), '/Users/meow/x');
// reviewer findings, 20 Dec: line breaks inside a phrase, letters that change length in lower case, folder case
const broken = [rec(local(2026, 12, 1, 9, 0), HOME + '/x', 'Unit\n3   notes here'), rec(local(2026, 12, 1, 8, 0), HOME + '/x', 'unit 30')];
assert.strictEqual(L.filter(broken, { q: '"unit 3 notes"', folder: '', when: '', kind: '', session: '' }, NOW).length, 1, 'a phrase matches across line breaks and extra spaces');
assert.strictEqual(L.pieces('Unit\n3   notes', ['unit 3 notes']).filter((x) => x[1]).map((x) => x[0]).join('|'), 'Unit\n3   notes');
assert.strictEqual(L.pieces('İİİ notes (a+b)', ['notes', '(a+b)']).filter((x) => x[1]).map((x) => x[0]).join('|'), 'notes|(a+b)');
const cased = [rec(local(2026, 12, 2, 9, 0), HOME + '/Part3', 'a'), rec(local(2026, 12, 1, 9, 0), HOME + '/part3', 'b'), rec(local(2026, 12, 1, 8, 0), HOME + '/part3/sub', 'c')];
assert.deepStrictEqual(L.folderOptions(cased, HOME).map((o) => [o.name, o.count]), [['Home folder', 3], ['Part3', 3], ['sub', 1]], 'one entry per folder, whatever the letter case');

// the numbers at the top: a day without a prompt yet does not end the streak, a missed day does
const days = (...list) => list.map((d) => rec(local(2026, 12, d, 9, 0), HOME + '/x', 'two words'));
assert.deepStrictEqual(L.totals(days(20, 19, 18, 16), NOW), { prompts: 4, words: 8, folders: 1, streak: 3 });
assert.strictEqual(L.totals(days(19, 18), NOW).streak, 2);
assert.strictEqual(L.totals(days(18), NOW).streak, 0);
assert.strictEqual(L.totals([], NOW).streak, 0);

// colours: the busiest folders differ, letter case is one folder, the rest stay within the palette
const tinted = L.folderColours(cased.concat(days(1, 2, 3)), 2);
assert.deepStrictEqual([tinted.get((HOME + '/x').toLowerCase()), tinted.get((HOME + '/part3').toLowerCase())], [0, 1]);
assert.ok(tinted.get((HOME + '/part3/sub').toLowerCase()) < 2);
const later = L.folderColours(cased.concat(cased, cased, days(1)), 2, tinted);
assert.deepStrictEqual(Array.from(later), Array.from(tinted), 'a folder keeps its colour when another gets busier');

// the sky: newer is further right, later in the day is lower, and every point is inside it
const sky = L.sky(data, 1000, 200, 10, NOW);
assert.ok(sky.points[0].x > sky.points[3].x, 'newer prompts are to the right');
assert.ok(sky.points[4].y > sky.points[1].y, '23:59 is below 00:22');
assert.ok(sky.points.every((p) => p.x >= 10 && p.x <= 990 && p.y >= 10 && p.y <= 190));
assert.ok(L.sky(days(20), 1000, 200, 10, NOW).points[0].x > 900, 'a one-day log sits at the right edge of two weeks');
assert.deepStrictEqual(L.sky([], 1000, 200, 10, NOW).points, []);

console.log('logic.js: all checks passed');

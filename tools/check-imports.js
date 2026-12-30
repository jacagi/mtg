// node tools/check-imports.js [../mtg-data] — only synthetic rows, no network or saved collection.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const cases = require('./imports.json');
for (const [, script] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new Function(script);
function between(a, b) {
  const start = html.indexOf(a), end = html.indexOf(b, start);
  assert(start >= 0 && end > start);
  return html.slice(start, end);
}
// Exercise the functions shipped by the page, with no browser state.
const read = Function('totalOf', between('  const COLUMNS =', '  const fromTable =') +
  between('  const ROW =', '  // What comes in,') + '\nreturn readExport;')(cards => cards.reduce((n,c) => n+c.qty,0));
const results = cases.map(([, ext, body]) => {
  const parsed = read('sample.' + ext, body);
  return parsed.problem ? null : parsed.cards.map(c =>
    [c.name, c.id, c.set, c.number, c.finish, c.lang, c.condition, c.qty, c.binder, c.kind]);
});
if (process.argv[2]) {
  const cwd = path.resolve(process.argv[2]);
  assert.deepEqual(cases, require(path.join(cwd, 'tests/imports.json')), 'corpus copies must match');
  const python = JSON.parse(execFileSync('python3', ['-B', '-c', `import json, sys
from mtgdata.parse import parse_export
out = []
for _, ext, body, _ in json.load(sys.stdin):
    cards, _, error = parse_export('sample.' + ext, body.encode())
    out.append(None if error else [
        [c.name, c.scryfall_id, c.set_code, c.collector_number, c.finish, c.language, c.condition,
         c.quantity, c.binder, c.binder_type] for c in cards])
print(json.dumps(out))`], {cwd, input: JSON.stringify(cases)}));
  assert.deepEqual(results, python, 'web and Python holdings or rejections');
}
cases.forEach(([name, , , want], i) => {
  const total = results[i] && results[i].reduce((n, row) => n + row[7], 0);
  assert.equal(total, want, name);
});
console.log(cases.length + ' collection imports passed');

// Exercise the shipped transfer rules without a document, a token or GitHub.
const {planTransfers, reviewTransfers} = Function(
  ['RAW', 'scanNumber', 'slotKey'].map(name => between('  const ' + name + ' =', '\n')).join('\n') +
  between('  const scanCSV =', '  const validScan =') +
  between('  const printingKey =', '  const renderTransfers =') +
  '\nreturn {planTransfers, reviewTransfers};')();
const [, , csv] = cases.find(([name]) => name === 'multi-set scans');
const [a, b] = read('scan.csv', csv).cards;
const idA = '33333333-3333-4333-8333-333333333333', pathA = 'data/raw/scan_' + idA + '.csv';
const idB = '44444444-4444-4444-8444-444444444444', pathB = 'data/raw/scan_' + idB + '.csv';
const batch = (path, ...cards) => ({scan: true, path, cards});
const sources = [batch(pathA, a, b), batch(pathB, {...a}), {scan: false, path: 'data/raw/manual_test.csv', cards: [a]}];
const plan = (incoming, rows = sources, known = new Map()) => planTransfers(rows, incoming, known);
const limits = p => p.choices.map(({path, max}) => [path, max]);
const original = JSON.stringify(sources);
const shared = plan([{...a, id: ''}]); // unique slot without an ID, shared by two batches
assert.deepEqual(limits(shared), [[pathA, 2], [pathB, 2]]);
for (const bad of ['', ' ', '01', '-1', '1.0', '1e0', '3']) assert.equal(reviewTransfers(shared, [bad, '0']), null);
assert.equal(reviewTransfers(shared, ['1', '2']), null);
const zero = reviewTransfers(shared, ['0', '0']);
assert.deepEqual(zero, {count: 0, kept: [a, b, a], edits: {}});
const split = reviewTransfers(shared, ['1', '1']);
const line = '"1","A","tst","7a","' + a.id + '","en","nonfoil","near_mint","';
const header = csv.split('\n')[0] + '\n';
assert.deepEqual(split.edits, {
  [pathA]: header + line + idA + '"\n' +
    '"1","A","zzz","7a","' + b.id + '","es","foil","lightly_played","' + idA + '"\n',
  [pathB]: header + line + idB + '"\n',
});
assert.deepEqual(split.kept.map(c => c.qty), [1, 1, 1]);
assert.equal(split.count, 2);
assert.deepEqual(reviewTransfers(shared, ['0', '2']).edits, {[pathB]: null});
assert.deepEqual(reviewTransfers(shared, ['0', '0']), zero);
assert.deepEqual(reviewTransfers(plan([a, a, b]), ['2', '1', '2']), {count: 5, kept: [], edits: {[pathA]: null, [pathB]: null}});
assert.deepEqual(limits(plan([b])), [[pathA, 1]]); // same name and number, different set
for (const change of [{number: '007A'}, {lang: 'es'}, {finish: 'foil'}, {condition: 'good'}, {detail: false}, {kind: 'list'}])
  assert.deepEqual(limits(plan([{...a, id: '', ...change}])), [[pathA, 0], [pathB, 0]]);
assert.deepEqual(limits(plan([{...a, id: b.id}])), [[pathA, 0], [pathA, 0], [pathB, 0]]);
assert.deepEqual(limits(plan([{...a, id: ''}], [batch(pathA, a, {...a, id: b.id})])), [[pathA, 0], [pathA, 0]]);
assert.deepEqual(limits(plan([{...a, number: ''}])), [[pathA, 0], [pathB, 0]]);
assert.deepEqual(limits(plan([a], [batch(pathA, a, {...a, number: '8'})])), [[pathA, 0], [pathA, 0]]);
const translated = {...a, set: 'other', id: 'translated'};
assert.deepEqual(limits(plan([translated])), []);
assert.deepEqual(limits(plan([translated], sources, new Map([['translated', {set: a.set, collector_number: a.number}]]))),
  [[pathA, 0], [pathB, 0]]);
assert.equal(JSON.stringify(sources), original);
console.log('Scanner transfer limits, shared copies and exact CSV edits passed');

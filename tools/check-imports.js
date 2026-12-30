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

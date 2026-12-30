// node tools/check-github.js — exercise the page's actual client without a DOM or network.
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const start = html.indexOf('const failure = (status, message)');
const end = html.indexOf('const repo = githubClient(', start);
assert(start >= 0 && end > start);
const client = Function(html.slice(start, end) + '\nreturn githubClient;')();

async function check() {
  const calls = [], root = 'https://api.github.com/repos/jacagi/mtg-data/';
  let credential = 'first', status = 200;
  const bytes = Uint8Array.of(239, 187, 191, 65, 13, 10);
  const repo = client(async (url, options) => {
    calls.push({url, ...options});
    if (!status) throw new Error('connection lost');
    return new Response(options.headers.Accept.includes('.raw') ? bytes : '{"message":"test"}', {status});
  }, () => credential);

  const response = await repo.collection('candidate');
  assert.equal(await response.text(), 'A\r\n');
  assert.equal(calls[0].url, root + 'contents/docs/collection.js?ref=master');
  assert.equal(calls[0].headers.Authorization, 'Bearer candidate');
  assert.equal(calls[0].cache, 'no-cache');
  assert.deepEqual(await repo.blobBytes('sample'), bytes); // preserve the BOM and CRLF
  assert.equal(calls[1].headers.Authorization, 'Bearer first');
  credential = 'second';
  await repo.deck('A #2.txt');
  assert.equal(calls[2].url, root + 'contents/data/decks/A%20%232.txt?ref=master');
  assert.equal(calls[2].headers.Authorization, 'Bearer second');

  // Even a conflict must reach its owner before another attempt is considered.
  for (status of [0, 401, 403, 404, 409, 422, 429, 503]) {
    for (const send of [() => repo.head(), () => repo.writeWants({sha: 'old'}),
      () => repo.writeDeck('DELETE', 'A.txt', {sha: 'old'}), () => repo.createBlob('QQ=='),
      () => repo.publish('prepared')]) {
      const before = calls.length;
      await assert.rejects(send, {status});
      assert.equal(calls.length, before + 1);
    }
    assert.deepEqual(calls.slice(-5).map(c => c.method), ['GET', 'PUT', 'DELETE', 'POST', 'PATCH']);
    assert.deepEqual(JSON.parse(calls.at(-1).body), {sha: 'prepared', force: false});
  }
  assert(calls.every(c => c.url.startsWith(root)));
  assert(calls.slice(1).every(c => c.cache === 'no-store'));
  console.log('GitHub credentials, raw bytes, cache modes and single attempts passed');
}
check().catch(err => { console.error(err); process.exitCode = 1; });

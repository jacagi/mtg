// node tools/check-scryfall.js — the page's queue with a fake network and clock.
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const start = html.indexOf('const scryfallClient ='), end = html.indexOf('const scryfall = scryfallClient(', start);
assert(start >= 0 && end > start);
const failure = status => Object.assign(new Error(), {status});
const makeClient = Function('failure', 'setTimeout', 'clearTimeout', html.slice(start, end) + '\nreturn scryfallClient;');
const client = makeClient(failure, setTimeout, clearTimeout);
const list = '/cards/collection', named = '/cards/named?exact=Example';
const suggest = '/cards/autocomplete?q=Ex', rules = '/cards/example/rulings';
const batch = {identifiers: [{name: 'Example'}]};

async function check() {
  let time = Date.UTC(2026, 0, 1), hidden = false, active = 0;
  const calls = [], replies = [];
  const send = async (url, options) => {
    calls.push({url, options, time});
    assert.equal(++active, 1);
    try {
      await Promise.resolve();
      return replies.length ? await replies.shift()(options) : new Response('{}');
    } finally { active--; }
  };
  const api = client(send, () => time, async ms => { time += ms; }, () => hidden);
  const startTime = time;
  await Promise.all([api(named), api(suggest), api(rules), api(list, batch), api(list, batch)]);
  assert.deepEqual(calls.map(c => c.time - startTime), [0, 120, 240, 550, 1100]);
  assert.equal(calls[3].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[3].options.body), batch);

  for (const [status, after, wait] of [[429, '', 30], [429, 'bad', 30], [429, '1', 30],
    [429, '62', 62], [429, 'date', 90], [503, '12', 12]]) {
    time = Math.ceil((time + 1000) / 1000) * 1000; // HTTP dates have whole seconds
    const n = calls.length;
    replies.push(() => new Response('', {status, headers: {'Retry-After': after === 'date'
      ? new Date(time + wait * 1000).toUTCString() : after}}));
    await Promise.all([assert.rejects(api(suggest), {status}), assert.rejects(api(list, batch), {status})]);
    time += wait * 1000 - 1;
    await assert.rejects(api(rules), {status});
    assert.equal(calls.length, n + 1);
    time++;
    await api(named);
    assert.equal(calls.length, n + 2);
  }

  // Abort a running autocomplete and a queued one. Neither may hold up a later search.
  const first = new AbortController(), second = new AbortController();
  let began;
  const started = new Promise(resolve => { began = resolve; });
  replies.push(({signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
    began();
  }));
  const n = calls.length;
  const aborted = signal => assert.rejects(api(suggest, null, signal), {name: 'AbortError'});
  const done = Promise.all([aborted(first.signal), aborted(second.signal), api(rules)]);
  await started;
  second.abort();
  first.abort();
  await done;
  assert.equal(calls.length, n + 2);
  hidden = true;
  await assert.rejects(api(named), {name: 'AbortError'});
  assert.equal(calls.length, n + 2);
  hidden = false;
  replies.push(() => { throw new Error('offline'); }, () => new Response('{'));
  await assert.rejects(api(named), /offline/);
  await assert.rejects(api(rules), SyntaxError);
  await api(suggest);
  // A stalled request times out once, releases its timer and lets the next call run.
  let deadline, cleared = 0;
  const timed = makeClient(failure, (fn, ms) => {
    assert.equal(ms, 12000);
    deadline = fn;
    return 1;
  }, id => { assert.equal(id, 1); cleared++; })(send, () => time, async ms => { time += ms; }, () => false);
  replies.push(({signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
    deadline();
  }));
  await Promise.all([assert.rejects(timed(suggest), {name: 'AbortError'}), timed(rules)]);
  assert.equal(cleared, 2);

  replies.push(() => new Response('', {status: 403}));
  await assert.rejects(api(named), {status: 403});
  const stopped = calls.length;
  time += 86400000;
  await assert.rejects(api(suggest), {status: 403});
  assert.equal(calls.length, stopped);
  for (const {url, options} of calls) {
    assert(url.startsWith('https://api.scryfall.com/cards/'));
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Accept, 'application/json');
    assert(!new Headers(options.headers).has('authorization'));
  }
  console.log('Scryfall pacing, cooldowns, cancellation and recovery passed');
}
check().catch(err => { console.error(err); process.exitCode = 1; });

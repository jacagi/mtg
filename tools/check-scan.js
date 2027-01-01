// node tools/check-scan.js <staged site directory>
// A fictitious collection, catalog and camera. Serve the built worker unchanged.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const site = path.resolve(process.argv[2]);
const root = 'https://jacagi.github.io/mtg/';
const api = 'https://api.github.com/repos/jacagi/mtg-data/contents/docs/';
const art = 'https://cards.scryfall.io/normal/front/example.jpg';
const uuid = n => '11111111-1111-4111-8111-' + n.padStart(12, '0');
const card = (n, name) => ({id: uuid(n), name, set: 'msh', set_name: 'Marvel Super Heroes',
  collector_number: n, colors: [], type_line: 'Artifact', rarity: 'rare', image: art, lang: 'en', prices: {}});
const catalog = {version: 1, code: 'msh', name: 'Marvel Super Heroes',
  cards: [card('253', 'Silver Kite'), card('253a', 'Silver Kite'), card('7', 'Morning // Midnight')]};
const data = {cards: [{...card('253', 'Silver Kite'), lang: 'es', printed_name: 'Translated copy'}],
  items: [{card: uuid('253'), qty: 1, lang: 'es', finish: 'foil'}], decks: [], deckCards: []};
const headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Accept'};

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({viewport: {width: 390, height: 844}, locale: 'en-US', isMobile: true, hasTouch: true});
    const errors = [], assets = new Set();
    let indexes = 0, extras = 0, reads = 0, priceReads = 0, failReader = false;
    await context.route('**/*', route => {
      const req = route.request(), url = req.url(), auth = req.headers().authorization;
      if (!['GET', 'OPTIONS'].includes(req.method()) || req.postData() || url.includes('scanner-test')
          || (auth && !url.startsWith(api))) errors.push('Unexpected data sent');
      if (req.method() === 'OPTIONS') return route.fulfill({headers, status: 204});
      if (url.startsWith(api) && auth !== 'Bearer scanner-test') errors.push('Missing authorization');
      if (url === api + 'collection.js?ref=master')
        return route.fulfill({headers, body: 'window.COLLECTION = ' + JSON.stringify(data) + ';'});
      if (url === api + 'sets?ref=master') {
        indexes++;
        return route.fulfill({headers, json: ['msh.json', '9xx.json', 'bad.json', 'slow.json', '_retry.json', '../x.json'].map(name => ({name, type: 'file'}))});
      }
      if (url === api + 'sets/9xx.json?ref=master') {
        extras++;
        const alternate = (n, id) => ({...card(n, 'Silver Kite'), id: uuid(id), set: '9xx', faces: [
          {name: 'Silver Kite', image: art}, {name: 'Reverse Face', image: art.replace('front', 'back')}]});
        return route.fulfill({headers, json: {version: 1, code: '9xx', name: 'Another printing',
          cards: [alternate('253', '881'), alternate('253†', '882'), alternate('253★', '883'), alternate('A-17', '884')]}});
      }
      if (url === api + 'sets/slow.json?ref=master')
        return new Promise(resolve => setTimeout(() => resolve(route.fulfill({headers, json: {
          version: 1, code: 'slow', name: 'Delayed', cards: [{...card('253', 'Wrong set'), set: 'slow'}],
        }})), 500));
      if (url === api + 'sets/bad.json?ref=master')
        return route.fulfill({headers, json: {version: 1, code: 'bad', name: 'Broken',
          cards: ['1', '2'].map(n => ({...card(n, 'Broken'), id: uuid('001'), set: 'bad'}))}});
      if (url === api + 'sets/msh.json?ref=master')
        return route.fulfill({headers, status: ++reads === 1 ? 404 : 200, json: catalog});
      if (url === api + 'set-prices.json?ref=master') {
        const cards = [[uuid('253'), 125, 250, null], [uuid('253a'), null, 200, null]];
        return route.fulfill({headers, status: ++priceReads === 1 ? 503 : 200, json: {version: 1, date: '2026-01-02', cards}});
      }
      if (url === root) return route.fulfill({path: path.join(site, 'index.html')});
      if (url.startsWith(root + 'icons/') || url.startsWith('https://fonts.googleapis.com/css2?'))
        return route.fulfill({contentType: 'text/css', body: ''});
      if ([art, art.replace('normal', 'large'), art.replace('normal/front', 'large/back')].includes(url) || /^https:\/\/svgs\.scryfall\.io\/card-symbols\/[WUBRGC]\.svg$/.test(url)) return route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>'});
      const file = url.slice(root.length);
      if (url.startsWith(root) && /^ocr\/6\.0\.1\/(core\.js|worker\.min\.js|eng\.traineddata\.gz)$/.test(file)) {
        assets.add(file);
        if (failReader) return route.abort();
        return route.fulfill({path: path.join(site, file), contentType: file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'});
      }
      errors.push('Unexpected request to ' + new URL(url).origin);
      return route.abort();
    });
    const p = await context.newPage();
    p.setDefaultTimeout(15000);
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (/violates .*security policy/i.test(m.text())) errors.push('CSP violation'); });
    const navigate = async section => {
      await p.tap('#menu-toggle');
      await p.tap('#tab-' + section);
      assert.equal(await p.getAttribute('#menu-toggle', 'aria-expanded'), 'false');
      assert.equal(await p.getAttribute('#tab-' + section, 'aria-current'), 'page');
    };
    const click = name => p.getByRole('button', {name, exact: true}).click();
    const see = (sel, text, timeout = 8000) => p.locator(sel).filter({hasText: text}).first().waitFor({timeout});
    const result = text => see('.scan-result', text);
    const storage = () => p.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    const fit = async () => assert(await p.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.scanner section, .scan-entry, .scan-summary')]
        .every(e => e.scrollWidth <= e.clientWidth + 1)), 'Scanner exceeds the viewport');
    const find = async (name, number, code = 'MSH') => {
      await p.fill('#scan-name', name);
      await p.fill('#scan-number', number);
      await p.fill('#scan-code', code);
      await click('Find printing');
    };
    await p.addInitScript(() => {
      window.liveReaders = window.starts = 0;
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args);
          window.starts++;
          window.liveReaders++;
        }
        terminate() { window.liveReaders--; super.terminate(); }
      };
    });
    await p.goto(root);
    await p.fill('#token', 'scanner-test');
    await p.press('#token', 'Enter');
    await p.waitForSelector('#to-update');
    const unchanged = await storage();
    for (const width of [320, 375, 390, 430]) {
      await p.setViewportSize({width, height: 740});
      await p.tap('#menu-toggle');
      assert.equal(await p.getAttribute('#menu-toggle', 'aria-expanded'), 'true');
      await p.touchscreen.tap(8, 120);
      assert.equal(await p.getAttribute('#menu-toggle', 'aria-expanded'), 'false');
      assert.equal(p.url(), root);
    }
    await p.setViewportSize({width: 390, height: 844});
    await p.tap('#to-update');
    await p.waitForSelector('.update .dropbox');
    assert.equal(await p.locator('#results a[href="#scan"], #scan-set').count(), 0);
    assert.equal(indexes, 0);
    assert.equal(await storage(), unchanged);
    await navigate('scan');
    await p.waitForSelector('#scan-name');
    const before = await storage();
    await p.waitForSelector('#scan-set option[value=msh]', {state: 'attached'});
    assert.equal(await p.inputValue('#scan-set'), '');
    assert.equal(await p.locator('#scan-set option').count(), 5);
    await find('Silver Kite', '253', '');
    await result('Choose a set');
    await find('Silver Kite', '0253');
    await result('Choose a set');
    assert.equal(reads + extras, 0);
    await click('Search MSH');
    await result('catalog unavailable');
    await click('Find printing');
    await result('Manual match');
    await result('MSH #253');
    await result('Other numbers for this name · #253a');
    assert.doesNotMatch(await p.innerText('.scan-item'), /Translated copy|foil/i);
    assert.equal(await p.getAttribute('.scan-item img', 'src'), art);
    for (const width of [320, 375, 390, 1280]) {
      await p.setViewportSize({width, height: 844});
      await fit();
    }
    await p.setViewportSize({width: 320, height: 700});
    await p.fill('#scan-number', '7');
    assert.equal(await p.locator('.scan-item').count(), 0);
    for (const [name, n, set, message] of [
      ['Silver Kite', '7', 'MSH', 'disagree'], ['Silver Kite', '253', 'OTH', 'Set code conflicts'],
      ['Silver Kite', '253b', 'MSH', 'Number not found'], ['xx', '', '', 'No match'],
      ['', '', '', 'Enter a collector'], ['!!!', '253', '', 'unreadable'],
      ['Midnight', '#0007', 'msh', 'MSH #7'], ['Silver Kite', '', '', 'Multiple matches'],
    ]) {
      await find(name, n, set);
      await result(message);
      if (message !== 'MSH #7') assert.equal(await p.locator('.scan-item').count(), 0);
    }
    await click('#253a · Silver Kite');
    await result('MSH #253a');
    await click('Confirm preview');
    await result('Nothing saved');
    await click('Scan another');
    assert.equal(await p.inputValue('#scan-name'), '');
    assert.equal(assets.size, 0);
    console.log('PASS catalog retry, conflicts, variants, manual preview, 320–1280 px');

    await p.evaluate(() => Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true, writable: true, value: async () => { throw new DOMException('', 'NotAllowedError'); },
    }));
    await click('Use camera');
    await see('#scan-status', 'denied');
    const samples = await p.evaluate(() => {
      const c = document.createElement('canvas'), ctx = c.getContext('2d');
      c.width = 976;
      c.height = 1360;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = 'black';
      ctx.font = 'bold 42px Arial';
      ctx.fillText('Silver Kite', 80, 121);
      ctx.fillRect(0, 1200, c.width, 160);
      ctx.fillStyle = 'white';
      ctx.font = 'bold 21px Arial';
      ctx.fillText('C 0253', 62, 1290);
      ctx.fillText('MSH', 62, 1314);
      window.mockCamera = () => {
        const stream = c.captureStream(5);
        window.track = stream.getVideoTracks()[0];
        ctx.fillRect(0, 0, 1, 1);
        return stream;
      };
      navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
        window.grant = () => resolve(window.mockCamera());
      });
      const png = c.toDataURL().split(',')[1];
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 1295, 140, 35);
      ctx.fillStyle = 'white';
      ctx.fillText('OTH', 62, 1314);
      const other = c.toDataURL().split(',')[1];
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 1200, c.width, 160);
      ctx.fillStyle = 'white';
      ctx.fillText('MSH', 62, 1314);
      ctx.fillText('L 0253a', 62, 1290);
      return [png, other, c.toDataURL().split(',')[1]];
    });
    await click('Use camera');
    await click('Try again');
    await p.evaluate(() => window.grant());
    await p.waitForFunction(() => window.track.readyState === 'ended');
    await p.evaluate(() => { navigator.mediaDevices.getUserMedia = window.mockCamera; });
    await click('Use camera');
    await p.waitForSelector('video:visible');
    assert(await p.getByRole('button', {name: 'Capture', exact: true})
      .evaluate(b => b.getBoundingClientRect().bottom <= innerHeight));
    await click('Capture');
    assert.equal(await p.evaluate(() => window.track.readyState), 'ended');
    await fit();
    await click('Rotate');
    await p.locator('[aria-label="Zoom"]').fill('2');
    await click('Try again');
    await click('Use camera');
    await p.waitForSelector('video:visible');
    await p.tap('#menu-toggle');
    await p.keyboard.press('Escape');
    assert.equal(await p.evaluate(() => window.track.readyState), 'live');
    await navigate('update');
    await p.waitForFunction(() => window.track.readyState === 'ended');
    await navigate('scan');
    console.log('PASS camera denial, late permission, capture, rotate, zoom, exit');

    const upload = buffer => p.setInputFiles('#scan-file', {name: 'example.png', mimeType: 'image/png', buffer});
    await upload(Buffer.from('broken'));
    await see('#scan-status', 'Could not open');
    await upload(Buffer.from(samples[0], 'base64'));
    await p.waitForSelector('.scan-frame canvas:visible');
    assert(await p.getByRole('button', {name: 'Read card', exact: true})
      .evaluate(b => b.getBoundingClientRect().bottom <= innerHeight));
    await click('Read card');
    await see('#scan-status', /Check the reading|unavailable/, 60000);
    assert.equal(await p.inputValue('#scan-number'), '253');
    assert.equal(await p.inputValue('#scan-code'), 'MSH');
    await result('Strong match');
    await fit();
    assert.equal(assets.size, 3);
    await click('Confirm preview');
    await result('2 cards in batch');
    await click('Scan another');

    await upload(Buffer.from(samples[1], 'base64'));
    await click('Read card');
    await see('.scan-result', 'Set code conflicts', 60000);
    assert.equal(await p.locator('.scan-item').count(), 0);
    await click('Try again');
    await upload(Buffer.from(samples[2], 'base64'));
    await click('Read card');
    await see('#scan-status', 'Check the reading', 60000);
    assert.equal(await p.inputValue('#scan-number'), '253a');
    await result('Already in batch');
    await click('Skip this reading');
    assert.deepEqual(await p.evaluate(() => [window.starts, window.liveReaders]), [1, 1]);
    // Delay one crop until the next worker is running. A failed encode from
    // the discarded card must not terminate the new reader or change its UI.
    await upload(Buffer.from(samples[2], 'base64'));
    await p.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function(callback) {
        HTMLCanvasElement.prototype.toBlob = original;
        window.failOldCrop = () => callback(null);
      };
    });
    await click('Read card');
    await p.waitForFunction(() => !!window.failOldCrop);
    await click('Try again');
    assert.equal(await p.evaluate(() => window.liveReaders), 0);
    await upload(Buffer.from(samples[0], 'base64'));
    await click('Read card');
    await p.evaluate(() => window.failOldCrop());
    await see('.scan-result', 'Strong match', 60000);
    assert.equal(await p.inputValue('#scan-number'), '253');
    assert.deepEqual(await p.evaluate(() => [window.starts, window.liveReaders]), [2, 1]);
    await click('Try again');
    console.log('PASS late crop failure after cancellation leaves the next reader intact');

    await upload(Buffer.from(samples[0], 'base64'));
    await click('Read card');
    await click('Try again');
    assert.equal(await p.inputValue('#scan-number'), '');
    assert.equal(await p.evaluate(() => window.liveReaders), 0);
    failReader = true;
    await upload(Buffer.from(samples[0], 'base64'));
    await click('Read card');
    await see('#scan-status', 'Reader unavailable');
    await find('', '253a');
    await result('Manual match');
    await result('Already in batch · 1 × #253a');
    assert.equal(await p.getByText('Confirm preview', {exact: true}).count(), 0);
    await click('Add another copy');
    await result('3 cards in batch');
    assert(await p.evaluate(() => !document.querySelector('#scan-file').files.length && !document.querySelector('.scan-frame canvas').width));
    assert.equal(priceReads, 0);
    const batch = text => see('.scan-summary', text);
    const entry = n => p.locator('.scan-entry').filter({has: p.getByText('MSH #' + n, {exact: true})});
    const act = (n, action) => entry(n).getByRole('button', {name: action, exact: true}).click();
    const accept = () => p.once('dialog', d => d.accept());
    await click('View batch');
    await batch('3 cards · 2 printings');
    await batch('Prices unavailable');
    assert.equal(await entry('253a').locator('output').innerText(), '2');
    await click('Retry prices');
    await batch('3 of 3 priced');
    await batch('€5.25');
    await batch('2026');
    assert.match(await entry('253a').innerText(), /foil reference/);
    for (const width of [320, 375, 390, 768, 1280]) {
      await p.setViewportSize({width, height: 740});
      await fit();
    }
    await p.setViewportSize({width: 320, height: 700});
    await click('One more MSH #253');
    await batch('€6.50');
    await click('One fewer MSH #253');
    await batch('€5.25');
    await act('253a', 'Rescan one');
    await find('', '7');
    accept();
    await click('Cancel replacement');
    await batch('3 cards · 2 printings');
    await act('253a', 'Rescan one');
    await find('', '7');
    await click('Replace MSH #253a with MSH #7');
    await click('View batch');
    await batch('3 cards · 3 printings');
    await batch('Subtotal €3.25 · 2 of 3 priced');
    assert.match(await entry('7').innerText(), /Price unknown/);
    await act('253', 'Rescan one');
    await find('', '253a');
    await result('Already in batch');
    await click('Replace MSH #253 with MSH #253a');
    await click('View batch');
    await batch('Subtotal €4.00 · 2 of 3 priced');
    await act('253a', 'Remove'); // default dismissal
    await batch('3 cards');
    accept();
    await act('253a', 'Remove');
    await batch('Value unknown · 0 of 1 priced');
    assert.doesNotMatch(await p.innerText('.scan-summary'), /€0/);
    await click('Clear batch'); // default dismissal
    await batch('1 card · 1 printing');
    accept();
    await click('Clear batch');
    await p.waitForSelector('#scan-name');
    assert.equal(await p.getByRole('button', {name: /Review batch/}).count(), 0);
    assert.equal(priceReads, 2);
    console.log('PASS duplicate warning, corrections, quantities, removal, reset and partial weekly prices');

    const choose = code => p.selectOption('#scan-set', code);
    assert.equal(await p.inputValue('#scan-set'), 'msh');
    await find('Silver Kite', '253');
    await result(uuid('253'));
    await click('Confirm preview');
    await click('Scan another');
    await find('Silver Kite', '253', '9XX');
    await result('Set code conflicts');
    assert.equal(extras, 0);
    await click('Search 9XX');
    await result(uuid('881'));
    await click('Confirm preview');
    await click('View batch');
    await batch('2 cards · 2 printings');
    await batch('1 of 2 priced');
    await fit();
    await click('One more 9XX #253');
    assert.equal(await entry('253').locator('output').innerText(), '1');
    await act('253', 'Rescan one');
    assert.equal(await p.inputValue('#scan-set'), 'msh');
    await choose('9xx');
    await find('Reverse Face', '253†', '');
    await result(uuid('882'));
    await click('Turn over');
    assert.equal(await p.getAttribute('.scan-item img', 'src'), art.replace('normal/front', 'large/back'));
    await fit();
    await click('Replace MSH #253 with 9XX #253†');
    await click('View batch');
    await batch('3 cards · 2 printings');
    assert.equal(await entry('253').count(), 0);
    accept();
    await click('Clear batch');
    for (const [n, id] of [['253★', '883'], ['A-17', '884']]) {
      await find('', n, '');
      await result(uuid(id));
    }
    await find('', '253', '');
    await result(uuid('881'));
    const started = p.waitForRequest(api + 'sets/slow.json?ref=master');
    const late = p.waitForResponse(api + 'sets/slow.json?ref=master');
    await choose('slow');
    await started;
    await choose('9xx');
    await result(uuid('881'));
    await (await late).finished();
    await result(uuid('881'));
    await choose('bad');
    await result('Unsupported catalog');
    assert.equal(await p.locator('.scan-item').count(), 0);
    await choose('msh');
    await result(uuid('253'));
    console.log('PASS explicit set choice, reprints, cross-set replacement, back face, suffixes and corrupt IDs');

    failReader = false;
    await p.clock.install();
    await upload(Buffer.from(samples[0], 'base64'));
    await click('Read card');
    await see('.scan-result', 'Strong match', 60000);
    await click('Confirm preview');
    assert.equal(await p.evaluate(() => window.liveReaders), 1);
    await p.clock.fastForward(91000);
    assert.equal(await p.evaluate(() => window.liveReaders), 0);
    await click('Next with camera');
    await p.waitForSelector('video:visible');
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await see('#scan-status', 'Paused');
    assert(await p.evaluate(() => window.track.readyState === 'ended' && !window.liveReaders));
    await click('Review batch · 1 card');
    await batch('€1.25');
    await click('Scan another');
    await upload(Buffer.from(samples[0], 'base64'));
    await click('Read card');
    await see('.scan-result', 'Already in batch', 60000);
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await see('#scan-status', 'Paused');
    assert.equal(await p.evaluate(() => window.liveReaders), 0);
    await upload(Buffer.from(samples[0], 'base64'));
    await click('Read card');
    await navigate('update');
    assert.equal(await p.evaluate(() => window.liveReaders), 0);
    await p.tap('#menu-toggle');
    assert.equal(await p.innerText('#scan-state'), 'Resume batch');
    await p.tap('#tab-scan');
    await click('Review batch · 1 card');
    await batch('1 card · 1 printing');
    accept();
    await click('Clear batch');
    assert.equal(priceReads, 2);
    assert.equal(await storage(), before);
    assert.deepEqual(await p.evaluate(async () => (await indexedDB.databases()).map(d => d.name)), []);
    assert.equal(reads, 2);
    assert.equal(indexes, 1);
    assert.equal(extras, 1);
    // A directory outage still allows a known album. A subsequent retry can
    // discover dormant sets without downloading their catalogs.
    await p.route(api + 'sets?ref=master', route => route.fulfill({headers, status: 503, json: {}}), {times: 1});
    await p.reload();
    await see('.scan-set', 'Index unavailable');
    assert.equal(await p.locator('#scan-set option').count(), 2);
    await choose('msh');
    await find('', '253');
    await result(uuid('253'));
    await navigate('update');
    await navigate('scan');
    await p.waitForSelector('#scan-set option[value="9xx"]', {state: 'attached'});
    assert.equal(await p.inputValue('#scan-set'), 'msh');
    assert.equal(indexes, 2);
    assert.equal(reads, 3);
    assert.equal(extras, 1);
    assert.equal(await storage(), before);
    assert.deepEqual(errors, []);
    console.log('PASS local OCR, cancellation, manual fallback, catalog reuse, storage and network checks');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });

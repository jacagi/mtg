// node tools/check-scan.js <staged site directory>
// A fictitious collection, catalog and camera. Serve the built worker unchanged.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const site = path.resolve(process.argv[2]);
const root = 'https://jacagi.github.io/mtg/';
const api = 'https://api.github.com/repos/jacagi/mtg-data/contents/docs/';
const art = 'https://cards.scryfall.io/normal/front/example.jpg';
const card = (n, name) => ({id: 'example-' + n, name, set: 'msh', set_name: 'Marvel Super Heroes',
  collector_number: n, colors: [], type_line: 'Artifact', rarity: 'rare', image: art, lang: 'en', prices: {}});
const catalog = {version: 1, code: 'msh', name: 'Marvel Super Heroes',
  cards: [card('253', 'Silver Kite'), card('253a', 'Silver Kite'), card('7', 'Morning // Midnight')]};
const data = {cards: [{...card('253', 'Silver Kite'), lang: 'es', printed_name: 'Translated copy'}],
  items: [{card: 'example-253', qty: 1, lang: 'es', finish: 'foil'}], decks: [], deckCards: []};
const headers = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Accept'};

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
    const errors = [], assets = new Set();
    let reads = 0, failReader = false;
    await context.route('**/*', route => {
      const req = route.request(), url = req.url(), auth = req.headers().authorization;
      if (!['GET', 'OPTIONS'].includes(req.method()) || req.postData() || url.includes('scanner-test')
          || (auth && !url.startsWith(api))) errors.push('Unexpected data sent');
      if (req.method() === 'OPTIONS') return route.fulfill({headers, status: 204});
      if (url.startsWith(api) && auth !== 'Bearer scanner-test') errors.push('Missing authorization');
      if (url === api + 'collection.js?ref=master')
        return route.fulfill({headers, body: 'window.COLLECTION = ' + JSON.stringify(data) + ';'});
      if (url === api + 'sets/msh.json?ref=master')
        return route.fulfill({headers, status: ++reads === 1 ? 404 : 200, json: catalog});
      if (url === root) return route.fulfill({path: path.join(site, 'index.html')});
      if (url.startsWith(root + 'icons/') || url.startsWith('https://fonts.googleapis.com/css2?'))
        return route.fulfill({contentType: 'text/css', body: ''});
      if (url === art || /^https:\/\/svgs\.scryfall\.io\/card-symbols\/[WUBRGC]\.svg$/.test(url)) return route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>'});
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
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (/violates .*security policy/i.test(m.text())) errors.push('CSP violation'); });
    const click = name => p.getByRole('button', {name, exact: true}).click();
    const see = (sel, text, timeout = 8000) => p.locator(sel).filter({hasText: text}).first().waitFor({timeout});
    const result = text => see('.scan-result', text);
    const storage = () => p.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    const fit = async () => assert(await p.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.scanner section')]
        .every(e => e.scrollWidth <= e.clientWidth + 1)), 'Scanner exceeds the viewport');
    const find = async (name, number, code = 'MSH') => {
      await p.fill('#scan-name', name);
      await p.fill('#scan-number', number);
      await p.fill('#scan-code', code);
      await click('Find printing');
    };
    await p.goto(root);
    await p.fill('#token', 'scanner-test');
    await p.press('#token', 'Enter');
    await p.click('#to-update');
    await p.click('a[href="#scan"]');
    await p.waitForSelector('#scan-name');
    const before = await storage();
    assert.equal(reads, 0);
    await find('Silver Kite', '0253');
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
      ['Silver Kite', '7', 'MSH', 'disagree'], ['Silver Kite', '253', 'OTH', 'Only MSH'],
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
      return [png, c.toDataURL().split(',')[1]];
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
    await p.click('a[href="#update"]:visible');
    await p.waitForFunction(() => window.track.readyState === 'ended');
    await p.click('a[href="#scan"]');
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
    await click('Try again');

    await upload(Buffer.from(samples[1], 'base64'));
    await click('Read card');
    await see('.scan-result', 'Only MSH', 60000);
    assert.equal(await p.locator('.scan-item').count(), 0);
    await click('Read card');
    await click('Try again');
    assert.equal(await p.inputValue('#scan-number'), '');
    failReader = true;
    await upload(Buffer.from(samples[0], 'base64'));
    await click('Read card');
    await see('#scan-status', 'Reader unavailable');
    await find('', '253a');
    await result('Manual match');
    await click('Confirm preview');
    assert(await p.evaluate(() => !document.querySelector('#scan-file').files.length && !document.querySelector('.scan-frame canvas').width));
    assert.equal(await storage(), before);
    assert.equal(reads, 2);
    assert.deepEqual(errors, []);
    console.log('PASS local OCR, cancellation, manual fallback, catalog reuse, storage and network checks');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });

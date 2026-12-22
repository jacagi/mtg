// Checks the page in a browser before a merge:
//
//   node tools/check-page.js <mtg-data folder, or a collection.js> [folder for the screenshots]
//
// It opens index.html from this repository as if it were https://jacagi.github.io/mtg/, and
// stands in for GitHub's API with the collection of the jacagi/mtg-data checkout it is given
// (or of a docs/collection.js alone). On a computer screen and on a phone screen, it enters
// a token in the form, waits for the collection, opens a card's panel, filters the cards, goes
// to the Decks tab and into the first deck (or finds "No decks yet"), and comes back.
//
// Given a checkout of mtg-data, it also imports lists as other apps write them, makes a deck in
// the deck editor, saves it, exports it for each app and imports that again, changes the deck
// while it changes somewhere else too, and deletes it. That happens in a copy of the
// checkout in a temporary folder: the stand-ins for GitHub's and Scryfall's APIs save there,
// and run mtg-data's build after each save, as its workflow does. It also compares how the
// page and the build read a deck list. Nothing is saved on GitHub, and no real token is needed.
//
// It fails on script errors, Content Security Policy reports, missing files and pages wider
// than the screen, and keeps a screenshot of each step. The screenshots show the collection,
// so they must stay out of this public repository: by default they go into a new temporary
// folder.
//
// Needs Playwright with Chromium, as in Claude Code's cloud sessions, and python3 for the build.
'use strict';
const { chromium } = require('playwright');
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const python = require('util').promisify(execFile).bind(null, 'python3');

const ROOT = path.resolve(__dirname, '..');
const [sourceArg, outArg] = process.argv.slice(2);
if (!sourceArg || !fs.existsSync(sourceArg)) {
  console.error('Usage: node tools/check-page.js <jacagi/mtg-data folder, or its docs/collection.js> [folder for the screenshots]');
  process.exit(2);
}
const SOURCE = path.resolve(sourceArg);
const REPO = fs.statSync(SOURCE).isDirectory();
if (REPO && !fs.existsSync(path.join(SOURCE, 'mtgdata', '__main__.py'))) {
  console.error(`${SOURCE} is not a checkout of jacagi/mtg-data.`);
  process.exit(2);
}
const out = path.resolve(outArg || fs.mkdtempSync(path.join(os.tmpdir(), 'page-check-')));
if ((out + path.sep).startsWith(ROOT + path.sep)) {
  console.error('Put the screenshots outside this repository: they show the collection.');
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });

const READER = 'token-for-the-check'; // reads the collection, and may not save decks
const WRITER = 'token-that-can-write'; // reads the collection, and saves decks
const TYPES = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
// What .github/workflows/pages.yml publishes: keep the two in step.
const PUBLISHED = rel => rel === 'index.html' || rel.startsWith('icons/');

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
const notes = new Set();
const sleep = ms => new Promise(done => setTimeout(done, ms));
const blobSha = bytes => crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
const fold = s => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
const readCollection = file => {
  const text = fs.readFileSync(file, 'utf8');
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
};

// A made-up card that only the stand-in for Scryfall knows, so no collection has it.
const GOLEM = {
  id: '00000000-0000-4000-8000-000000000001', oracle_id: '00000000-0000-4000-8000-000000000002', name: 'Testing Golem',
  lang: 'en', set: 'tst', set_name: 'Check Set', collector_number: '1', rarity: 'common', released_at: '2026-01-01',
  mana_cost: '{3}', cmc: 3, type_line: 'Artifact Creature — Golem', colors: [], color_identity: [], image: '',
  scryfall_uri: 'https://scryfall.com/card/tst/1/testing-golem', oracle_text: 'Vigilance', power: '3', toughness: '3',
  prices: { usd: null, usd_foil: null, usd_etched: null, eur: null, eur_foil: null },
};
// A card as Scryfall's API gives it, from the way mtg-data's build keeps it.
const asScryfall = c => ({
  ...c, image: undefined, faces: undefined, fetched: undefined, object: 'card',
  image_uris: c.image ? { normal: c.image } : undefined,
  prices: Object.fromEntries(Object.entries(c.prices || {}).map(([k, v]) => [k, v == null ? null : String(v)])),
  card_faces: c.faces && c.faces.map(f => ({ ...f, image: undefined, image_uris: f.image ? { normal: f.image } : undefined })),
});

// What the page is given in one run: a copy of mtg-data that saves change, or one collection.js.
class Data {
  constructor(label) {
    this.label = label;
    this.writes = [];
    this.builds = [];
    this.moves = 0; // how many saves to turn down as if the branch had moved meanwhile
    this.building = Promise.resolve();
    if (!REPO) {
      this.collection = SOURCE;
      this.cards = readCollection(SOURCE).cards;
      return;
    }
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtg-data-check-'));
    for (const part of ['mtgdata', 'data', 'docs']) fs.cpSync(path.join(SOURCE, part), path.join(this.dir, part), { recursive: true });
    this.collection = path.join(this.dir, 'docs', 'collection.js');
    const cache = JSON.parse(fs.readFileSync(path.join(this.dir, 'data', 'cards.json'), 'utf8'));
    this.cards = [...Object.values(cache.cards).filter(c => c.lang === 'en'), GOLEM];
  }

  deck(name) { return path.join(this.dir, 'data', 'decks', name); }

  // What mtg-data's workflow does once a deck list changes: the build. It asks Scryfall
  // nothing; the answers the stand-in would give go into the build's own record of them.
  workflow() {
    const answers = `import json, sys
from pathlib import Path
from mtgdata.scryfall import fold
path = Path('data/cards.json')
data = json.loads(path.read_text('utf-8'))
golem = json.loads(sys.argv[1])
data['cards'][golem['id']] = {**golem, 'fetched': '2026-01-01'}
for cid, card in data['cards'].items():
    if card.get('lang') == 'en':
        data['lookups'].setdefault('name:' + fold(card['name'].split('//')[0]), cid)
path.write_text(json.dumps(data), 'utf-8')`;
    this.building = this.building.then(async () => {
      await sleep(1500);
      await python(['-c', answers, JSON.stringify(GOLEM)], { cwd: this.dir });
      this.builds.push((await python(['-m', 'mtgdata', 'build', '--offline'], { cwd: this.dir })).stdout);
    }).catch(e => check(`${this.label}: mtg-data builds after a save`, false, String(e.stderr || e).slice(0, 500)));
  }

  // The cards of deck lists as mtg-data's build reads them.
  async read(...lists) {
    const reader = `import json, sys
from mtgdata.decks import parse_deck
print(json.dumps([sorted([c.board, c.name, c.set_code, c.collector_number, c.finish, c.quantity]
                         for c in parse_deck(text, 'x.txt')[0].cards) for text in json.loads(sys.argv[1])]))`;
    return JSON.parse((await python(['-c', reader, JSON.stringify(lists)], { cwd: this.dir })).stdout);
  }

  remove() { if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true }); }
}

// GitHub's API for the files of mtg-data that the page reads and writes. Like GitHub's, it
// answers 401 to a token it doesn't know, 403 to a save with one that may only read, 422 to a
// new file where there is one, and 409 to a change of a file that has changed since, or when the
// branch moves during the save. For a file that is gone, its documentation doesn't say: 404 here.
function github(route, data) {
  const request = route.request();
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Accept, Content-Type', 'Access-Control-Allow-Methods': 'GET, PUT, DELETE' };
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  const json = (status, body) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });
  const token = (request.headers()['authorization'] || '').replace(/^Bearer /, '');
  if (token !== READER && token !== WRITER) return json(401, { message: 'Bad credentials' });
  const url = new URL(request.url());
  const [, file] = /^\/repos\/jacagi\/mtg-data\/contents\/(.+)$/.exec(url.pathname) || [];
  const [, deck] = /^data\/decks\/([^/]+)$/.exec(decodeURIComponent(file || '')) || [];
  const at = file === 'docs/collection.js' ? data.collection : deck && data.dir ? data.deck(deck) : '';
  const now = at && fs.existsSync(at) ? fs.readFileSync(at) : null;
  if (request.method() === 'GET') {
    if (!now || url.searchParams.get('ref') !== 'master') return json(404, { message: 'Not Found' });
    if ((request.headers()['accept'] || '').includes('raw'))
      return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/vnd.github.raw+json; charset=utf-8' }, body: now });
    return json(200, { path: decodeURIComponent(file), sha: blobSha(now) });
  }
  if (token !== WRITER) return json(403, { message: 'Resource not accessible by personal access token' });
  if (!deck || !data.dir) return json(404, { message: 'Not Found' });
  const body = JSON.parse(request.postData() || '{}');
  if (body.branch !== 'master' || !body.message) return json(422, { message: 'Invalid request.' });
  if (now && !body.sha) return json(422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' });
  if (!now && body.sha) return json(404, { message: 'Not Found' });
  if (now && body.sha !== blobSha(now)) return json(409, { message: `data/decks/${deck} does not match ${body.sha}` });
  if (data.moves && data.moves--) return json(409, { message: 'is at 1111111 but expected 2222222' });
  const write = { method: request.method(), file: deck, message: body.message };
  if (request.method() === 'DELETE') {
    fs.unlinkSync(at);
  } else {
    const bytes = Buffer.from(body.content, 'base64');
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, bytes);
    write.text = bytes.toString('utf8');
    write.sha = blobSha(bytes);
  }
  data.writes.push(write);
  data.workflow();
  return json(now ? 200 : 201, { content: write.sha ? { path: `data/decks/${deck}`, sha: write.sha } : null, commit: { message: body.message } });
}

// Scryfall's API for the deck editor: names that complete what is typed, and cards by name.
function scryfall(route, data) {
  const request = route.request();
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Accept, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' };
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
  const json = (status, body) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });
  const url = new URL(request.url());
  const named = name => data.cards.find(c => [c.name, ...c.name.split(' // ')].some(n => fold(n) === fold(name)));
  if (url.pathname === '/cards/autocomplete') {
    const typed = fold(url.searchParams.get('q') || '');
    const names = [...new Set(data.cards.map(c => c.name))].filter(n => fold(n).includes(typed)).slice(0, 20);
    return json(200, { object: 'catalog', total_values: names.length, data: names });
  }
  if (url.pathname === '/cards/named') {
    const card = named(url.searchParams.get('exact') || '');
    return card ? json(200, asScryfall(card)) : json(404, { object: 'error', status: 404 });
  }
  if (url.pathname === '/cards/collection' && request.method() === 'POST') {
    const asked = JSON.parse(request.postData() || '{}').identifiers || [];
    return json(200, { object: 'list', data: asked.map(i => named(i.name || '')).filter(Boolean).map(asScryfall), not_found: asked.filter(i => !named(i.name || '')) });
  }
  return json(404, { object: 'error', status: 404 });
}

// One run through the page, on one screen: a look at everything, or the deck editor from making a
// deck to deleting it. They have a browser window and a copy of mtg-data each, so they run at once.
async function run(browser, label, options, editing) {
  const data = new Data(label);
  const deckCount = (readCollection(data.collection).decks || []).length;
  const ctx = await browser.newContext({ ...options, deviceScaleFactor: 1, permissions: ['clipboard-read', 'clipboard-write'] });
  // The page as GitHub Pages serves it: only the files the workflow publishes.
  await ctx.route('https://jacagi.github.io/**', route => {
    const url = new URL(route.request().url());
    const rel = url.pathname === '/mtg/' ? 'index.html' : decodeURIComponent(url.pathname.slice('/mtg/'.length));
    const file = path.resolve(ROOT, rel);
    const ok = url.pathname.startsWith('/mtg/') && PUBLISHED(path.relative(ROOT, file).split(path.sep).join('/'))
      && fs.existsSync(file) && fs.statSync(file).isFile();
    if (!ok) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await ctx.route('https://api.github.com/**', route => github(route, data));
  await ctx.route('https://api.scryfall.com/**', route => scryfall(route, data));

  const page = await ctx.newPage();
  const errors = [], csp = [];
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Content Security Policy/.test(text)) csp.push(text.slice(0, 300));
    // Failed loads are reported below: files of the page as errors, other sites as notes.
    else if (!/^Failed to load resource/.test(text)) errors.push(text.slice(0, 300));
  });
  page.on('pageerror', e => errors.push('uncaught: ' + String(e.stack || e).slice(0, 500)));
  page.on('response', r => {
    if (r.status() >= 400 && new URL(r.url()).pathname.startsWith('/mtg/') && r.url().startsWith('https://jacagi.github.io/'))
      errors.push(`${r.status()} for ${r.url()}`);
  });
  page.on('requestfailed', r => {
    const why = (r.failure() || {}).errorText || '';
    if (!/ERR_ABORTED/.test(why)) notes.add(`${new URL(r.url()).host} could not be reached (${why})`); // the page stops asking for what it no longer needs
  });
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  const hash = () => page.evaluate(() => location.hash);
  const shot = async name => {
    await page.waitForTimeout(800); // pictures fade in
    await page.screenshot({ path: path.join(out, `${label}-${name}.png`) });
  };

  const finish = async () => {
    check(`${label}: no script errors or missing files`, errors.length === 0, errors);
    check(`${label}: no Content Security Policy reports`, csp.length === 0, csp);
    await ctx.close();
    await data.building;
    data.remove();
  };

  // The token form, then the collection.
  await page.goto('https://jacagi.github.io/mtg/');
  await page.waitForSelector('#unlock:not([hidden])', { timeout: 15000 }).catch(() => {});
  check(`${label}: without a token, only the token form shows`, await page.isVisible('#unlock') && !(await page.isVisible('#tabs')));
  await shot('01-token');
  await page.fill('#token', READER);
  await page.press('#token', 'Enter');
  const loaded = await page.waitForSelector('#list .tile', { timeout: 20000 }).then(() => true, () => false);
  check(`${label}: with the token, the collection shows`, loaded && await page.isVisible('#tabs'));
  if (loaded && editing) {
    await page.click('#tab-decks');
    await editDecks(page, label, data, { shot, wide, hash });
    return finish();
  }
  check(`${label}: the collection fits the screen`, !(await wide()));
  await shot('02-collection');

  if (loaded) {
    // A card's panel.
    await page.locator('#list .tile').first().click();
    const open = await page.waitForSelector('dialog#card[open]', { timeout: 5000 }).then(() => true, () => false);
    const text = open ? await page.locator('dialog#card').innerText() : '';
    check(`${label}: a click on a card opens its panel, with its copies`, open && /In your collection/.test(text));
    await shot('03-panel');
    const names = await page.locator('#list .tile .name').evaluateAll(all => all.slice(0, 2).map(n => n.textContent));
    await page.keyboard.press('ArrowRight');
    check(`${label}: the arrow keys go on to the next card`, (await page.locator('#card-name').innerText()).toLowerCase() === names[1].toLowerCase(), names);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    check(`${label}: Escape closes the panel`, !(await page.isVisible('dialog#card[open]')));

    // The filters: by color, from the overview or the chips, then all off again.
    const all = await page.locator('#count').innerText();
    if (await page.isVisible('#show-filters')) await page.click('#show-filters');
    await page.locator('#colors .chip').first().click();
    const some = await page.locator('#count').innerText();
    check(`${label}: a color filters the cards, and shows as chosen`, some !== all && /worth/.test(some)
      && (await page.getAttribute('#colors .chip', 'aria-pressed')) === 'true' && (await page.getAttribute('#legend button', 'aria-pressed')) === 'true', { all, some });
    check(`${label}: the filters fit the screen`, !(await wide()));
    await page.click('#clear');
    check(`${label}: Clear filters shows every card again`, (await page.locator('#count').innerText()) === all && !(await page.isVisible('#clear')));
    await page.click('#view-table');
    check(`${label}: the cards show as a list that fits the screen`, (await page.locator('table#list tbody tr').count()) > 1 && !(await wide()));
    await shot('03-table');
    await page.locator('table#list tbody tr .thumb').nth(1).click();
    check(`${label}: a click anywhere on a row of the list opens its card`, await page.isVisible('dialog#card[open]')
      && (await page.locator('#card-name').innerText()).toLowerCase() === names[1].toLowerCase());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await page.click('#view-grid');

    // The decks.
    await page.click('#tab-decks');
    await page.waitForTimeout(500);
    check(`${label}: the Decks tab opens #decks`, (await hash()) === '#decks');
    check(`${label}: the Decks tab has buttons to make a deck and to import one`, await page.isVisible('#results a[href="#decks/new"]')
      && await page.isVisible('#results a[href="#decks/new/import"]'));
    if (deckCount) {
      const boxes = page.locator('#results a.deck');
      check(`${label}: the Decks tab shows every deck`, (await boxes.count()) === deckCount, `${await boxes.count()} of ${deckCount}`);
      check(`${label}: the deck list fits the screen`, !(await wide()));
      await shot('04-decks');
      const name = (await boxes.first().locator('h2').innerText()).trim();
      await boxes.first().click();
      await page.waitForSelector('#deckhero h1', { timeout: 5000 }).catch(() => {});
      const title = (await page.locator('#deckhero h1').innerText().catch(() => '')).trim();
      check(`${label}: a deck opens at its own address, with its name`,
        (await hash()).startsWith('#decks/') && title.toLowerCase() === name.toLowerCase(), `${await hash()} "${title}"`);
      check(`${label}: the deck shows its cards in sections`, (await page.locator('#results .dsec').count()) > 0);
      check(`${label}: the deck fits the screen`, !(await wide()));
      await shot('05-deck');
      await page.goBack();
      await page.waitForTimeout(500);
      check(`${label}: Back returns to the deck list`, (await hash()) === '#decks');
    } else {
      check(`${label}: with no decks, the Decks tab says so`, /No decks yet/.test(await page.locator('#results').innerText()));
      await shot('04-decks');
    }

    if (REPO) await importLists(page, label, data, { shot, wide, hash });

    // Back to the collection.
    await page.click('#tab-collection');
    await page.waitForTimeout(500);
    check(`${label}: the Collection tab shows the collection again`,
      (await hash()) === '' && (await page.locator('#list .tile').count()) > 0);
  }

  await finish();
}

// Imports a list on the Decks tab, as text or as a file, and reads what the editor makes of it.
async function readBack(page, { text, file, how }) {
  const until = (test, arg, timeout = 15000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  if ((await page.evaluate(() => location.hash)) !== '#decks') await page.click('#tab-decks');
  if (how) { // dropped on the list of decks, or pasted there
    await page.evaluate(([how, name, text]) => {
      const data = new DataTransfer();
      if (how === 'drop') data.items.add(new File([text], name)); else data.setData('text/plain', text);
      document.getElementById('results').dispatchEvent(how === 'drop' ? new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true })
        : new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, [how, file || '', text]);
  } else {
    await page.click('#results a[href="#decks/new/import"]');
    if (file) await page.setInputFiles('#im-file', { name: file, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
    else {
      await page.fill('#im-text', text);
      await page.getByRole('button', { name: 'Continue' }).click();
    }
  }
  if (!(await until(() => location.hash === '#decks/new' && !!document.querySelector('#results .erow'), null, 5000)))
    return { list: '', name: '', note: await page.locator('#results').innerText() };
  const note = await page.locator('.note').innerText();
  const name = await page.inputValue('#ed-name');
  await page.getByRole('button', { name: 'As a list' }).click();
  const list = await page.inputValue('#ed-text');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page.getByRole('button', { name: 'Discard them' }).click();
  await until(() => location.hash === '#decks');
  return { list, name, note };
}

// Lists as other apps write them, each with what the page should make of it.
const FOREIGN = [
  { what: 'text with the sideboard after an empty line, as Magic Online writes it', file: 'Deck - Check Burn.txt',
    text: '56 Check Card A\r\n4 Check Card B\r\n\r\n15 Check Card C\r\n',
    list: 'Deck\n56 Check Card A\n4 Check Card B\n\nSideboard\n15 Check Card C\n', name: 'Check Burn', note: /The 15 cards after the empty line went to the sideboard/ },
  { what: 'a Commander deck with its commander after an empty line', text: '99 Check Card A\n\n1 Check Card B\n',
    list: 'Commander\n1 Check Card B\n\nDeck\n99 Check Card A\n', name: 'Check Card B', note: /became the commander/ },
  { what: 'a deck in parts with empty lines between them', text: '20 Check Card A\n\n16 Check Card B\n\n24 Check Card C\n',
    list: 'Deck\n20 Check Card A\n16 Check Card B\n24 Check Card C\n' },
  { what: 'lines with SB: and with the set before the name', text: '4 [TST] Check Card A\n2 Check Card D/Check Card E\nSB: 2 [TST] Check Card B\n',
    list: 'Deck\n4 Check Card A (TST)\n2 Check Card D // Check Card E\n\nSideboard\n2 Check Card B (TST)\n' },
  { what: 'lines with comments, as Deckstats writes them', text: '//Main\n2 [TST#12] Check Card A\n1 [TST#7a] Check Card B # !Commander\n',
    list: 'Commander\n1 Check Card B (TST) 7a\n\nDeck\n2 Check Card A (TST) 12\n' },
  { what: 'lines with categories, as Archidekt writes them, pasted on the decks', how: 'paste',
    text: '1x Check Card A (tst) 12 *F* [Commander{top}]\n2x Check Card B (tst) 5 [Ramp]\n1x Check Card C [Maybeboard{noDeck}{noPrice}]\n',
    list: 'Commander\n1 Check Card A (TST) 12 *F*\n\nDeck\n2 Check Card B (TST) 5\n\nMaybeboard\n1 Check Card C\n' },
  { what: 'columns with tabs', text: '2\tCheck Card A\tCheck Set\n1\tCheck Card B\tTST\t9\n', list: 'Deck\n2 Check Card A\n1 Check Card B (TST) 9\n' },
  { what: "Moxfield's table", file: 'moxfield.csv',
    text: '\ufeff"Count","Tradelist Count","Name","Edition","Condition","Language","Foil","Tags","Last Modified","Collector Number"\n'
      + '"2","0","Check Card, the ""First""","tst","Near Mint","English","foil","","2026-01-01","12a"\n"1","0","Check Card B","tst","Near Mint","English","","","2026-01-01","3"\n',
    list: 'Deck\n1 Check Card B (TST) 3\n2 Check Card, the "First" (TST) 12a *F*\n', name: 'moxfield' },
  { what: "ManaBox's table, dropped on the decks", how: 'drop', file: 'My_deck.csv',
    text: 'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity\r\nCheck Card A,TST,Check Set,4,normal,rare,3\r\n', list: 'Deck\n3 Check Card A (TST) 4\n', name: 'My deck' },
  { what: 'a table with parts, and semicolons',
    text: 'Qty;Card name;Set;Board\n1;Check Card A;Check Set;Commander\n4;Check Card B;Check Set;Mainboard\n2;Check Card C;Check Set;Sideboard\n',
    list: 'Commander\n1 Check Card A\n\nDeck\n4 Check Card B\n\nSideboard\n2 Check Card C\n' },
  { what: "Magic Online's .dek", file: 'Check.dek',
    text: '<?xml version="1.0" encoding="utf-8"?>\r\n<Deck xmlns:xsd="http://www.w3.org/2001/XMLSchema"><NetDeckID>0</NetDeckID>'
      + '<Cards CatID="1" Quantity="4" Sideboard="false" Name="Check Card D/Check Card E" Annotation="0" /><Cards CatID="2" Quantity="2" Sideboard="true" Name="Check Card &amp; Co" Annotation="0" /></Deck>',
    list: 'Deck\n4 Check Card D // Check Card E\n\nSideboard\n2 Check Card & Co\n', name: 'Check' },
  { what: "Cockatrice's .cod", file: 'x.cod',
    text: '<?xml version="1.0" encoding="UTF-8"?><cockatrice_deck version="1"><deckname>Check of Cockatrice</deckname><comments></comments>'
      + '<zone name="main"><card number="3" name="Check Card A" setShortName="TST" collectorNumber="12"/></zone><zone name="side"><card number="1" name="Check Card B"/></zone></cockatrice_deck>',
    list: 'Deck\n3 Check Card A (TST) 12\n\nSideboard\n1 Check Card B\n', name: 'Check of Cockatrice' },
  { what: 'a list where a line lacks its number of copies, and says so', text: '4 Check Card A\nCheck Card B\n3 Check Card C\nLands (3)\n3 Check Card D\n',
    list: 'Deck\n4 Check Card A\n3 Check Card C\n3 Check Card D\n', note: /A line without a number of copies was left out: “Check Card B”/ },
  { what: 'names alone', text: 'Check Card A\nCheck Card B\n', list: 'Deck\n1 Check Card A\n1 Check Card B\n' },
];
async function importLists(page, label, data, { shot, wide, hash }) {
  for (const f of FOREIGN) {
    const read = await readBack(page, f);
    check(`${label}: imports ${f.what}`, read.list === f.list && (!f.name || read.name === f.name) && (!f.note || f.note.test(read.note)), { read, list: f.list });
  }
  const archidekt = FOREIGN.find(f => f.how === 'paste');
  const [meant, understood] = await data.read(archidekt.text, archidekt.list);
  check(`${label}: and mtg-data's build reads such a list as the same cards`, meant.length === 3 && JSON.stringify(meant) === JSON.stringify(understood), { meant, understood });

  // A list doesn't take the place of an unsaved deck without asking.
  const button = name => page.getByRole('button', { name }).click();
  await page.click('#results a[href="#decks/new"]');
  await page.fill('#ed-name', 'Not saved yet');
  await page.click('#tab-decks');
  await page.click('#results a[href="#decks/new/import"]');
  check(`${label}: with nothing to import, there is no going on`, await page.isDisabled('.bringin .btn.primary') && !(await wide()));
  await page.fill('#im-text', '1 Check Card A\n');
  await shot('05-import');
  await button('Continue');
  check(`${label}: importing asks before it replaces an unsaved deck`,
    /“Not saved yet”, that isn.t saved yet/.test(await page.locator('.estatus').innerText()) && (await hash()) === '#decks/new/import', await page.locator('.estatus').innerText());
  await button('Go on with that one');
  await page.waitForFunction(() => !!document.getElementById('ed-name'));
  check(`${label}: and can go on with that one instead`, (await page.inputValue('#ed-name')) === 'Not saved yet');
  await button('Discard changes');
  await page.locator('.estatus').getByRole('button', { name: 'Discard them' }).click();
  await page.waitForFunction(() => location.hash === '#decks');
}

// The deck editor: makes a deck, saves it, exports it, changes it while it changes somewhere else
// too, and deletes it.
async function editDecks(page, label, data, { shot, wide, hash }) {
  const D = readCollection(data.collection);
  const card = new Map(D.cards.map(c => [c.id, c]));
  const held = [...new Map(D.items.map(i => card.get(i.card)).filter(c => c && c.oracle_id).map(c => [c.oracle_id, c])).values()];
  const copies = c => D.items.filter(i => (card.get(i.card) || {}).oracle_id === c.oracle_id).reduce((n, i) => n + i.qty, 0);
  const [first, second] = held.filter(c => !c.name.includes(' // '));
  const twoFaced = held.find(c => c.name.includes(' // '));
  const sideboard = [second, twoFaced].filter(Boolean).map(c => c.name).sort((a, b) => a.localeCompare(b));
  const deckRows = 2 + sideboard.length;
  const list = `Deck\n${[`4 ${first.name}`, `1 ${GOLEM.name}`].sort((a, b) => a.slice(2).localeCompare(b.slice(2))).join('\n')}\n\n`
    + `Sideboard\n${sideboard.map(n => `1 ${n}`).join('\n')}\n`;

  const plain = held.find(c => (c.colors || []).length === 1 && !c.name.includes(' // '));
  const typeWord = plain.type_line.split(' — ')[0].split(' ').pop();
  const kind = `${{ W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' }[plain.colors[0]]} ${typeWord.toLowerCase()}`;

  const until = (test, arg, timeout = 15000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  const text = selector => page.locator(selector).innerText().catch(() => '');
  const row = name => page.locator('#results .erow').filter({ has: page.getByText(name, { exact: true }) });
  const count = () => page.locator('#results .erow').count();
  const part = name => page.locator('#results .eboard').filter({ has: page.locator('h2', { hasText: name }) }).locator('.erow');
  const listed = name => until(n => [...document.querySelectorAll('#results .erow b')].some(b => b.textContent === n), name);
  const offered = name => until(n => [...document.querySelectorAll('#ed-options .opt .on')].some(b => b.textContent === n), name);
  const deckShown = (to, name) => until(([to, name]) => location.hash === to
    && (document.querySelector('#deckhero h1') || {}).textContent === name, [to, name], 60000);
  const button = name => page.getByRole('button', { name }).click();
  const save = () => button('Save deck');

  // A list of odd lines, which the page and mtg-data's build must read as the same cards.
  const odd = ['About', 'Name Odd deck (2):', '', '4x Check Card One', '1 Check Card Two (TST) 12a *F*', '2X Check Card Two (tst) 12A *F*', '1 Check Card (With Brackets)',
    '10  Check   Card Three #Ramp', '0 Check Card Zero', 'Commander:', '1 Check Card Four *E* ^Have,#37d67a^', 'Creatures (3)', '1 Check Card Five // Its Other Side (TST)',
    '1 Check Card Six [Maybeboard{noDeck}{noPrice}]', '1 Check Card Seven *CMDR*', 'SIDEBOARD (2)', '1 Check Card Eight', '// Tokens', '1 Check Card Nine *Foo*', '# Considering', '3 Check Card Ten', ''].join('\n');
  await page.click('#results a[href="#decks/new"]');
  await button('As a list');
  await page.fill('#ed-text', odd);
  await button('Pick cards');
  await until(() => document.querySelectorAll('#results .erow').length > 0 && !/Looking it up/.test(document.getElementById('results').textContent));
  check(`${label}: a pasted list can name the deck`, (await page.inputValue('#ed-name')) === 'Odd deck (2):', await page.inputValue('#ed-name'));
  await button('As a list');
  const [meant, understood] = await data.read(odd, await page.inputValue('#ed-text'));
  check(`${label}: the page reads a deck list as mtg-data's build does`, meant.length === 11 && JSON.stringify(meant) === JSON.stringify(understood), { meant, understood });
  await button('Discard changes');
  await button('Discard them');
  await until(() => location.hash === '#decks');

  // A new deck: a card of the collection by keyboard, and by clicking, one that only Scryfall has.
  await page.click('#results a[href="#decks/new"]');
  check(`${label}: New deck opens the editor, without the collection's figures and filters`,
    await until(() => !!document.getElementById('ed-q')) && (await hash()) === '#decks/new' && !(await page.isVisible('#controls')) && !(await page.isVisible('#headline')));
  await save();
  check(`${label}: a deck without a name is not saved`, /Give the deck a name/.test(await text('.estatus')) && !data.writes.length);
  await page.fill('#ed-name', 'Check deck');
  check(`${label}: and says so until it has one`, !(await page.isVisible('.estatus')));
  await page.fill('#ed-q', kind);
  await until(() => !!document.querySelector('#ed-options .opt'));
  const kinds = await page.locator('#ed-options .about-it').allInnerTexts();
  check(`${label}: the search finds the collection's cards by color and type`, kinds.length > 0 && kinds.every(k => k.includes(typeWord)), { kind, kinds });
  await page.fill('#ed-q', `4 ${first.name}`);
  await offered(first.name);
  const top = await text('#ed-options .opt:first-child');
  check(`${label}: the search offers the collection's card first, with its copies`, top.startsWith(first.name) && top.includes(`You have ${copies(first)}`), top);
  check(`${label}: assistive technology hears which card Enter adds`,
    (await page.getAttribute('#ed-q', 'aria-expanded')) === 'true' && (await page.getAttribute('#ed-q', 'aria-activedescendant')) === 'ed-opt-0'
    && (await page.getAttribute('#ed-opt-0', 'aria-selected')) === 'true');
  await shot('06-search');
  await page.press('#ed-q', 'Enter');
  await listed(first.name);
  check(`${label}: Enter adds as many copies as typed, and says so`, (await row(first.name).locator('.q').innerText().catch(() => '')) === '4'
    && (await text('.addrow + .hint')) === `Added 4 ${first.name} to the main deck.`, await text('.addrow + .hint'));
  await page.fill('#ed-q', 'testing go');
  check(`${label}: the search offers Scryfall's cards too`, await offered(GOLEM.name));
  await page.locator('#ed-options .opt', { hasText: GOLEM.name }).click();
  await listed(GOLEM.name);
  check(`${label}: a card that isn't in the collection says so`, /Not in your collection/.test(await row(GOLEM.name).innerText().catch(() => '')));
  check(`${label}: the search keeps the focus, for the next card`, await page.evaluate(() => (document.activeElement || {}).id === 'ed-q'));
  await page.locator('.addrow select').selectOption('sideboard');
  for (const c of [second, twoFaced].filter(Boolean)) {
    await page.fill('#ed-q', c.name);
    await offered(c.name);
    await page.press('#ed-q', 'Enter');
    await listed(c.name);
  }
  check(`${label}: cards go to the part of the deck that is chosen`, (await part('Sideboard').count()) === sideboard.length);
  await row(GOLEM.name).locator('[data-act=more]').click();
  check(`${label}: + adds a copy and keeps the focus`, (await row(GOLEM.name).locator('.q').innerText()) === '2'
    && await page.evaluate(() => ((document.activeElement || {}).dataset || {}).act === 'more'));
  await row(GOLEM.name).locator('[data-act=less]').click();
  check(`${label}: − takes a copy away`, (await row(GOLEM.name).locator('.q').innerText()) === '1');
  const sum = await text('.esum');
  check(`${label}: the editor counts the deck`, sum.startsWith('5 cards') && sum.includes(`${sideboard.length} in the sideboard`) && /\d+ not in your collection/.test(sum), sum);
  await row(GOLEM.name).getByRole('button', { name: GOLEM.name, exact: true }).click();
  check(`${label}: a card's name opens its panel, with what Scryfall says it does`, /Vigilance/.test(await text('dialog#card')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check(`${label}: closing the panel stays in the editor`, (await hash()) === '#decks/new' && (await count()) === deckRows);
  check(`${label}: the editor fits the screen`, !(await wide()));
  await shot('07-editor');

  // The deck as a list, and back.
  await button('As a list');
  const pasted = await page.inputValue('#ed-text');
  check(`${label}: the deck reads as a list`, pasted === list, { pasted, list });
  check(`${label}: the list fits the screen`, !(await wide()));
  await shot('08-list');
  await page.fill('#ed-text', `${list}1 Card Nobody Printed\n`);
  await button('Pick cards');
  check(`${label}: a name that Scryfall doesn't know is marked`, await until(() => [...document.querySelectorAll('.erow')].some(r => /Card Nobody Printed/.test(r.textContent) && /Scryfall doesn.t know this card/.test(r.textContent))));
  check(`${label}: and Scryfall is asked for the other cards the page doesn't know`, /Not in your collection/.test(await row(GOLEM.name).innerText().catch(() => '')));
  const nobody = row('Card Nobody Printed');
  if (await nobody.locator('.drop').isVisible()) await nobody.locator('.drop').click();
  else await nobody.locator('select').selectOption({ label: 'Remove' }); // on a phone, it is in the list of parts
  check(`${label}: a card can be taken out`, (await count()) === deckRows);

  // The page keeps a deck that isn't saved.
  await page.reload();
  await until(() => !!document.getElementById('ed-name'));
  check(`${label}: after loading the page again, the unsaved deck is still there`, (await page.inputValue('#ed-name')) === 'Check deck'
    && (await count()) === deckRows && /Your unsaved changes from .* are back/.test(await text('#results')));

  // A token that may only read: the page asks for one that may write, and saves with it.
  await save();
  await until(() => !!document.querySelector('.estatus input'));
  const link = await page.getAttribute('.estatus a', 'href').catch(() => '') || '';
  check(`${label}: a token that can't save leads to a new one, filled in on GitHub`, /can.t save|won.t let it save/.test(await text('.estatus'))
    && link.startsWith('https://github.com/settings/personal-access-tokens/new?') && new URL(link).searchParams.get('contents') === 'write', link);
  check(`${label}: the question for a token fits the screen`, !(await wide()));
  await shot('09-token');
  await page.fill('.estatus input', 'not-a-token');
  await page.press('.estatus input', 'Enter');
  check(`${label}: a token that GitHub doesn't know is not kept`, await until(() => /didn.t accept this token/.test(document.querySelector('.estatus').textContent)));
  // Meanwhile, a deck saved somewhere else has taken the file name, and the branch moves during the save.
  const FILE = 'Check deck 2.txt';
  fs.mkdirSync(path.dirname(data.deck(FILE)), { recursive: true });
  fs.writeFileSync(data.deck('Check deck.txt'), `About\nName Some other deck\n\n1 ${first.name}\n`);
  data.moves = 1;
  await page.fill('.estatus input', WRITER);
  await page.press('.estatus input', 'Enter');
  await until(() => !!document.querySelector('#saving.busy'));
  check(`${label}: with one that can, the deck is saved, and the page waits for the build`, /Saving “Check deck”/.test(await text('#saving')) && (await hash()) === '#decks'
    && !/No decks yet/.test(await text('#results')) && (await text('#results h1')).toLowerCase() === 'decks');
  await shot('10-saving');
  check(`${label}: once mtg-data is built, the page shows the deck`, await deckShown('#decks/check-deck', 'Check deck'), `${await hash()} ${await text('#deckhero h1')}`);
  check(`${label}: and says it is saved`, /“Check deck” is saved/.test(await text('#saving')), await text('#saving'));
  check(`${label}: mtg-data has the deck in a file of its own`, data.writes.length === 1 && data.writes[0].file === FILE && !data.moves
    && data.writes[0].text === `About\nName Check deck\n\n${list}`, data.writes);
  check(`${label}: mtg-data's build reads it as it is meant`, data.builds.some(b => /Deck Check deck: 5 cards/.test(b)) && !data.builds.some(b => /warning: Check deck/.test(b)), data.builds);
  check(`${label}: the saved deck is no longer kept as a draft`, await page.evaluate(() => !Object.keys(localStorage).some(k => k.includes('draft'))));
  check(`${label}: the deck fits the screen`, !(await wide()));
  await shot('11-deck');

  // The deck for other apps: its list copied, downloaded, and read back by the page itself.
  const exported = async app => {
    await page.selectOption('#ex-app', app);
    return page.inputValue('#ex-text');
  };
  await button('Export');
  check(`${label}: Export opens a panel with the deck's list`, await page.isVisible('dialog#export[open]') && !(await wide()));
  const lists = {};
  for (const app of ['moxfield', 'manabox', 'archidekt', 'arena', 'mtgo', 'cardmarket', 'plain', 'csv']) lists[app] = await exported(app);
  const face = n => n.split(' // ')[0];
  const built = readCollection(data.collection), mine = built.deckCards.filter(e => e.deck === 'check-deck')
    .map(e => built.cards.find(c => c.id === e.card)).find(c => c.name === first.name);
  check(`${label}: the list for Moxfield names the collection's printing`, lists.moxfield.includes(`4 ${first.name} (${mine.set.toUpperCase()}) ${mine.collector_number}`)
    && lists.moxfield.includes(`1 ${GOLEM.name}`) && /^Deck\n[^]*\n\nSideboard\n/.test(lists.moxfield), lists.moxfield);
  check(`${label}: the lists for MTG Arena and Magic Online have only names, and one name for two faces`, /^Deck\n[^]*\n\nSideboard\n/.test(lists.arena)
    && [lists.arena, lists.mtgo].every(l => l.includes(`4 ${first.name}`) && !/\([A-Z0-9]+\)|\*/.test(l) && (!twoFaced || l.includes(`1 ${face(twoFaced.name)}`) && !l.includes('//')))
    && lists.mtgo.split('\n\n').length === 2 && !/Deck|Sideboard/.test(lists.mtgo), { arena: lists.arena, mtgo: lists.mtgo });
  check(`${label}: the list for Cardmarket is one line to a card`, lists.cardmarket.split('\n').length === deckRows && lists.cardmarket.split('\n').every(l => /^\d+ \S/.test(l)), lists.cardmarket);
  await shot('11-export');
  if (label.startsWith('desktop')) { // the two screens share one clipboard
    await page.selectOption('#ex-app', 'arena');
    await button('Copy');
    await until(() => /Copied/.test(document.getElementById('ex-copy').textContent));
    check(`${label}: Copy puts the list on the clipboard`, (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n') === lists.arena);
  }
  await page.selectOption('#ex-app', 'csv');
  const [download] = await Promise.all([page.waitForEvent('download'), button('Download')]);
  check(`${label}: Download saves the list in a file with the deck's name`, download.suggestedFilename() === 'Check deck.csv'
    && fs.readFileSync(await download.path(), 'utf8') === `\ufeff${lists.csv}\n`, download.suggestedFilename());
  await page.selectOption('#ex-what', 'missing');
  const lacking = await exported('plain'), short = 4 - copies(first);
  check(`${label}: a list can be only what the collection lacks`, lacking.includes(`1 ${GOLEM.name}`) && !lacking.includes(second.name)
    && (short > 0 ? lacking.includes(`${short} ${first.name}`) : !lacking.includes(first.name)), lacking);
  await page.goBack();
  await page.waitForTimeout(400);
  check(`${label}: Back closes the panel and stays on the deck`, !(await page.isVisible('dialog#export')) && (await hash()) === '#decks/check-deck');
  const bare = l => l.replace(/ \([A-Z0-9]{2,6}\)( \S+)?/g, '').replace(/ \*\w+\*/g, '');
  for (const app of ['moxfield', 'manabox', 'archidekt', 'arena', 'plain', 'csv']) { // the others leave out which part a card is in
    const back = bare((await readBack(page, { text: lists[app] })).list);
    check(`${label}: what it exports for ${app}, it can import again`, back === list, { back, list });
  }
  await page.locator('#results a.deck', { hasText: 'Check deck' }).click();
  await until(() => location.hash === '#decks/check-deck');

  // Changing it, while somebody else does too.
  await page.getByRole('link', { name: 'Edit deck' }).click();
  await until(() => !!document.getElementById('ed-name'));
  check(`${label}: Edit deck opens the deck as it was saved`, (await hash()) === '#decks/check-deck/edit' && (await page.inputValue('#ed-name')) === 'Check deck'
    && (await count()) === deckRows && !/unsaved changes/.test(await text('#results')));
  await page.fill('#ed-name', 'Check deck: renamed');
  await row(GOLEM.name).locator('select').selectOption('commander');
  check(`${label}: a card moves to another part of the deck`, (await part('Commander').count()) === 1);
  const before = fs.readFileSync(data.deck(FILE), 'utf8');
  fs.unlinkSync(data.deck(FILE));
  await save();
  check(`${label}: a deck deleted somewhere else is not put back without asking`,
    await until(() => /deleted somewhere else/.test(document.querySelector('.estatus').textContent)) && data.writes.length === 1, await text('.estatus'));
  fs.writeFileSync(data.deck(FILE), `${before}1 ${first.name}\n`);
  await button('Save it again');
  check(`${label}: a deck changed somewhere else is not saved over without asking`,
    await until(() => /changed somewhere else/.test(document.querySelector('.estatus').textContent)) && data.writes.length === 1, await text('.estatus'));
  await shot('12-conflict');
  await button('Save mine over it');
  check(`${label}: when asked to, it is, and the renamed deck shows`, await deckShown('#decks/check-deck-renamed', 'Check deck: renamed'), `${await hash()} ${await text('#deckhero h1')}`);
  check(`${label}: a renamed deck keeps its file`, data.writes.length === 2 && data.writes[1].file === FILE
    && data.writes[1].text.startsWith(`About\nName Check deck: renamed\n\nCommander\n1 ${GOLEM.name}\n\nDeck\n4 ${first.name}\n`), data.writes[1]);
  await shot('13-renamed');

  // Changes that are discarded, then the deck deleted.
  await page.getByRole('link', { name: 'Edit deck' }).click();
  await until(() => !!document.getElementById('ed-name'));
  await page.fill('#ed-name', 'Not this name');
  await button('Discard changes');
  await button('Discard them');
  await until(() => location.hash === '#decks/check-deck-renamed');
  check(`${label}: discarded changes are gone`, (await text('#deckhero h1')).toLowerCase() === 'check deck: renamed' && await page.getByRole('link', { name: 'Edit deck' }).isVisible());
  await page.getByRole('link', { name: 'Edit deck' }).click();
  await until(() => !!document.getElementById('ed-name'));
  check(`${label}: and the editor starts from the deck again`, (await page.inputValue('#ed-name')) === 'Check deck: renamed');
  await button('Delete deck');
  check(`${label}: deleting asks first`, /Delete “Check deck: renamed”\?/.test(await text('.estatus')) && data.writes.length === 2);
  await shot('14-delete');
  await button('Delete it');
  await until(() => !!document.querySelector('#saving.busy'));
  await page.click('#tab-collection');
  const told = () => until(() => /“Check deck: renamed” is deleted/.test((document.getElementById('saving') || {}).textContent), null, 60000);
  check(`${label}: once mtg-data is built, the page doesn't load again while something else shows`, await told() && (await hash()) === '', `${await hash()} ${await text('#saving')}`);
  await button('Show it');
  check(`${label}: a deleted deck is gone from the page`, await until(() => location.hash === '#decks' && !!document.querySelector('#results a.deck')) && await told()
    && !(await text('#results')).includes('Check deck') && !fs.existsSync(data.deck(FILE)), `${await hash()} ${await text('#saving')}`);
  check(`${label}: each save is a commit with a message of its own`, JSON.stringify(data.writes.map(w => w.message))
    === JSON.stringify(['Add the deck Check deck', 'Change the deck Check deck: renamed', 'Delete the deck Check deck: renamed']), data.writes.map(w => w.message));
  await shot('15-decks');
}

(async () => {
  const browser = await chromium.launch();
  const screens = [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]];
  try {
    await Promise.all(screens.flatMap(([label, options]) => [run(browser, label, options), ...(REPO ? [run(browser, `${label} editor`, options, true)] : [])]));
  } finally {
    await browser.close();
  }
  results.sort((a, b) => a.name.split(':')[0].localeCompare(b.name.split(':')[0])); // each screen's in the order they ran
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok || r.detail === undefined ? '' : '  ' + JSON.stringify(r.detail)}`);
  for (const n of notes) console.log(`note: ${n}`);
  console.log(`${results.filter(r => r.ok).length}/${results.length} passed. Screenshots: ${out}`);
  process.exit(results.every(r => r.ok) ? 0 : 1);
})();

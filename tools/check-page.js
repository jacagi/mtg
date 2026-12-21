// Checks the page in a browser before a merge:
//
//   node tools/check-page.js <collection.js> [folder for the screenshots]
//
// It opens index.html from this repository as if it were https://jacagi.github.io/mtg/,
// and stands in for GitHub's API with the collection.js it is given (docs/collection.js
// from jacagi/mtg-data). On a computer screen and on a phone screen, it enters a token in
// the form, waits for the collection, opens a card's panel, goes to the Decks tab and into
// the first deck (or finds "No decks yet"), and comes back. It fails on script errors,
// Content Security Policy reports, missing files and pages wider than the screen, and keeps
// a screenshot of each step. The screenshots show the collection, so they must stay out of
// this public repository: by default they go into a new temporary folder.
//
// Needs Playwright with Chromium, as in Claude Code's cloud sessions.
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const [dataPath, outArg] = process.argv.slice(2);
if (!dataPath) {
  console.error('Usage: node tools/check-page.js <collection.js from jacagi/mtg-data> [folder for the screenshots]');
  process.exit(2);
}
const out = path.resolve(outArg || fs.mkdtempSync(path.join(os.tmpdir(), 'page-check-')));
if ((out + path.sep).startsWith(ROOT + path.sep)) {
  console.error('Put the screenshots outside this repository: they show the collection.');
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });

const body = fs.readFileSync(dataPath, 'utf8');
const data = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
const deckCount = (data.decks || []).length;
const SOURCE = 'https://api.github.com/repos/jacagi/mtg-data/contents/docs/collection.js?ref=master';
const TOKEN = 'token-for-the-check';
const TYPES = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
// What .github/workflows/pages.yml publishes: keep the two in step.
const PUBLISHED = rel => rel === 'index.html' || rel.startsWith('icons/');

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
const notes = new Set();

async function run(browser, label, options) {
  const ctx = await browser.newContext({ ...options, deviceScaleFactor: 1 });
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
  // GitHub's API, which only answers the token entered in the form.
  await ctx.route('https://api.github.com/**', route => {
    const request = route.request();
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Accept', 'Access-Control-Allow-Methods': 'GET' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.url() === SOURCE && request.headers()['authorization'] === 'Bearer ' + TOKEN)
      return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/vnd.github.raw+json; charset=utf-8' }, body });
    return route.fulfill({ status: 401, headers: cors, body: '{"message":"Bad credentials"}' });
  });

  const page = await ctx.newPage();
  const errors = [], csp = [];
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Content Security Policy/.test(text)) csp.push(text.slice(0, 300));
    // Failed loads are reported below: files of the page as errors, other sites as notes.
    else if (!/^Failed to load resource/.test(text)) errors.push(text.slice(0, 300));
  });
  page.on('pageerror', e => errors.push('uncaught: ' + String(e).slice(0, 300)));
  page.on('response', r => {
    if (r.status() >= 400 && new URL(r.url()).pathname.startsWith('/mtg/') && r.url().startsWith('https://jacagi.github.io/'))
      errors.push(`${r.status()} for ${r.url()}`);
  });
  page.on('requestfailed', r => notes.add(`${new URL(r.url()).host} could not be reached (${(r.failure() || {}).errorText})`));
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  const hash = () => page.evaluate(() => location.hash);
  const shot = async name => {
    await page.waitForTimeout(800); // pictures fade in
    await page.screenshot({ path: path.join(out, `${label}-${name}.png`) });
  };

  // The token form, then the collection.
  await page.goto('https://jacagi.github.io/mtg/');
  await page.waitForSelector('#unlock:not([hidden])', { timeout: 15000 }).catch(() => {});
  check(`${label}: without a token, only the token form shows`, await page.isVisible('#unlock') && !(await page.isVisible('#tabs')));
  await shot('1-token');
  await page.fill('#token', TOKEN);
  await page.press('#token', 'Enter');
  const loaded = await page.waitForSelector('#list .tile', { timeout: 20000 }).then(() => true, () => false);
  check(`${label}: with the token, the collection shows`, loaded && await page.isVisible('#tabs'));
  check(`${label}: the collection fits the screen`, !(await wide()));
  await shot('2-collection');

  if (loaded) {
    // A card's panel.
    await page.locator('#list .tile').first().click();
    const open = await page.waitForSelector('dialog#card[open]', { timeout: 5000 }).then(() => true, () => false);
    const text = open ? await page.locator('dialog#card').innerText() : '';
    check(`${label}: a click on a card opens its panel, with its copies`, open && /In your collection/.test(text));
    await shot('3-panel');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    check(`${label}: Escape closes the panel`, !(await page.isVisible('dialog#card[open]')));

    // The decks.
    await page.click('#tab-decks');
    await page.waitForTimeout(500);
    check(`${label}: the Decks tab opens #decks`, (await hash()) === '#decks');
    if (deckCount) {
      const boxes = page.locator('#results a.deck');
      check(`${label}: the Decks tab shows every deck`, (await boxes.count()) === deckCount, `${await boxes.count()} of ${deckCount}`);
      check(`${label}: the deck list fits the screen`, !(await wide()));
      await shot('4-decks');
      const name = (await boxes.first().locator('h3').innerText()).trim();
      await boxes.first().click();
      await page.waitForSelector('#results .dhead h2', { timeout: 5000 }).catch(() => {});
      const title = (await page.locator('#results .dhead h2').innerText().catch(() => '')).trim();
      check(`${label}: a deck opens at its own address, with its name`,
        (await hash()).startsWith('#decks/') && title.toLowerCase() === name.toLowerCase(), `${await hash()} "${title}"`);
      check(`${label}: the deck shows its cards in sections`, (await page.locator('#results .dsec').count()) > 0);
      check(`${label}: the deck fits the screen`, !(await wide()));
      await shot('5-deck');
      await page.goBack();
      await page.waitForTimeout(500);
      check(`${label}: Back returns to the deck list`, (await hash()) === '#decks');
    } else {
      check(`${label}: with no decks, the Decks tab says how to add one`, /No decks yet/.test(await page.locator('#results').innerText()));
      await shot('4-decks');
    }

    // Back to the collection.
    await page.click('#tab-collection');
    await page.waitForTimeout(500);
    check(`${label}: the Collection tab shows the collection again`,
      (await hash()) === '' && (await page.locator('#list .tile').count()) > 0);
  }

  check(`${label}: no script errors or missing files`, errors.length === 0, errors);
  check(`${label}: no Content Security Policy reports`, csp.length === 0, csp);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser, 'desktop', { viewport: { width: 1280, height: 860 } });
    await run(browser, 'phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  } finally {
    await browser.close();
  }
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok || r.detail === undefined ? '' : '  ' + JSON.stringify(r.detail)}`);
  for (const n of notes) console.log(`note: ${n}`);
  console.log(`${results.filter(r => r.ok).length}/${results.length} passed. Screenshots: ${out}`);
  process.exit(results.every(r => r.ok) ? 0 : 1);
})();

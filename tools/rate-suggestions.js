// Measures the deck editor's suggestions with the official Commander decks:
//
//   node tools/rate-suggestions.js [folder for the downloads]
//
// Run it before and after a change to THEMES, RARE or WEIGHT in index.html. It takes that code out of
// the page and gives it, for each deck, its commander and a made-up collection: 250 cards that fit the
// commander's colors, of which the deck plays 40 and other official decks play the rest. It prints how
// many of the first suggestions the deck plays. By chance that is 16%.
//
// The cards come from Scryfall and the decks from MTGJSON, with curl: some 130 MB, which the folder
// keeps for the next time. By default it is a folder for temporary files. The collection isn't needed.
'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const dir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'rate-suggestions'));
fs.mkdirSync(dir, { recursive: true });
const get = async (url, name) => {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) {
    await new Promise((done, failed) => execFile('curl', ['-fsS', '--retry', '3', '-A', 'deck-page/1.0', '-H', 'Accept: */*', '-o', file + '.part', url], e => (e ? failed(e) : done())));
    fs.renameSync(file + '.part', file);
  }
  return fs.readFileSync(file);
};

// The page's own code, from a line of it up to another.
const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const cut = (from, to) => {
  const a = page.indexOf(from), b = page.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`index.html has no "${a < 0 ? from : to}" any more: correct this tool.`);
  return page.slice(a, b);
};
const suggestions = cards => {
  const code = cut('  const isA = (c, ...words)', '  // Whether two cards can lead') + cut('  const strong = (c, n)', "  // The picture on a deck: its commander's art");
  const keyOf = c => c.oracle_id, pool = new Map(cards.map(c => [keyOf(c), { card: c, have: 1 }]));
  return new Function('D', 'knownCards', 'keyOf', `${code}\nreturn {aboutOf, fitOf};`)({ cards }, () => ({ pool }), keyOf);
};

// The same picks each time, whatever the page does with them.
const random = seed => () => {
  seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
const pick = (list, n, rnd) => {
  const all = [...list];
  for (let i = 0; i < Math.min(n, all.length); i++) {
    const j = i + Math.floor(rnd() * (all.length - i));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all.slice(0, n);
};

(async () => {
  const bulk = JSON.parse(await get('https://api.scryfall.com/bulk-data', 'bulk-data.json')).data.find(b => b.type === 'oracle_cards');
  const list = JSON.parse(await get('https://mtgjson.com/api/v5/DeckList.json', 'DeckList.json')).data.filter(d => d.type === 'Commander Deck');
  const files = [];
  await Promise.all([get(bulk.jsonl_download_uri, 'oracle-cards.jsonl.gz'), ...[0, 1, 2, 3].map(async n => {
    for (let i = n; i < list.length; i += 4) files[i] = await get(`https://mtgjson.com/api/v5/decks/${list[i].fileName}.json`, `${list[i].fileName}.json`);
  })]);
  const decks = files.map(f => JSON.parse(f).data), idsOf = cards => cards.map(c => c.identifiers.scryfallOracleId);
  const played = new Set(decks.flatMap(d => [...idsOf(d.commander), ...idsOf(d.mainBoard)])), byId = new Map();
  for (const line of zlib.gunzipSync(await get('', 'oracle-cards.jsonl.gz')).toString().split('\n')) {
    const c = line.length > 2 ? JSON.parse(line.replace(/,\s*$/, '')) : {};
    if (played.has(c.oracle_id)) byId.set(c.oracle_id, { ...c, faces: c.card_faces });
  }
  // Each deck: its commanders, and of the cards besides lands that fit their colors, its own and the others.
  const { aboutOf, fitOf } = suggestions([...byId.values()]), all = [...new Set(decks.flatMap(d => idsOf(d.mainBoard)))].map(id => byId.get(id)).filter(c => c && !/Land/.test(c.type_line.split(' // ')[0]));
  const tasks = decks.map((d, i) => {
    const leads = idsOf(d.commander).map(id => byId.get(id)).filter(Boolean), own = new Set(idsOf(d.mainBoard)), rnd = random(100 + i);
    const fits = all.filter(c => !leads.includes(c) && c.color_identity.every(x => leads.some(l => l.color_identity.includes(x))));
    return { leads, own, rnd, mine: fits.filter(c => own.has(c.oracle_id)), others: fits.filter(c => !own.has(c.oracle_id)) };
  }).filter(t => t.leads.length && t.mine.length >= 60 && t.others.length >= 210);

  const mean = values => `${Math.round(100 * values.reduce((n, v) => n + v, 0) / values.length)}%`.padStart(4);
  console.log(`${tasks.length} official Commander decks. Of the first suggestions, the deck plays:\n`);
  console.log(`${''.padEnd(34)}all: 20   best fit: 10, 20   often played: 10, 20   with a reason`);
  for (const known of [0, 5, 15]) {
    const shares = [[], [], [], [], []];
    let why = 0;
    for (const { leads, own, rnd, mine, others } of tasks) {
      const deck = pick(mine, known, rnd), about = aboutOf(leads, deck), left = mine.filter(c => !deck.includes(c));
      const ideas = [...pick(left, 40, rnd), ...pick(others, 210, rnd)].map(c => fitOf(c, about)).sort((a, b) => b.score - a.score);
      const fit = ideas.filter(i => i.why.length), often = ideas.filter(i => !i.why.length);
      [[ideas, 20], [fit, 10], [fit, 20], [often, 10], [often, 20]].forEach(([l, n], k) => {
        const first = l.slice(0, n);
        if (first.length) shares[k].push(first.filter(i => own.has(i.card.oracle_id)).length / first.length);
      });
      why += fit.length / tasks.length;
    }
    const [a, b, c, d, e] = shares.map(mean);
    console.log(`${(known ? `with ${known} cards of the deck in it` : 'with the commander alone').padEnd(34)}   ${a}         ${b} ${c}             ${d} ${e}       ${Math.round(why)} of 250`);
  }
  // Someone who takes the first suggestion each time, whose own choices then shape the next ones.
  const taken = tasks.map(({ leads, own, rnd, mine, others }) => {
    let left = [...pick(mine, 40, rnd), ...pick(others, 210, rnd)];
    const deck = [];
    while (deck.length < 20) {
      const about = aboutOf(leads, deck), first = left.map(c => fitOf(c, about)).reduce((a, b) => (b.score > a.score ? b : a)).card;
      deck.push(first);
      left = left.filter(c => c !== first);
    }
    return deck.filter(c => own.has(c.oracle_id)).length / deck.length;
  });
  console.log(`${'taking the first one, 20 times'.padEnd(34)}   ${mean(taken)}`);
})().catch(e => {
  console.error(String(e.stack || e));
  process.exit(1);
});

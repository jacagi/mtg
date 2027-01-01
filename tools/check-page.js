// Checks the page in a browser before a merge:
//
//   node tools/check-page.js --synthetic [folder for the screenshots] [parts]
//   node tools/check-page.js <mtg-data folder, or a collection.js> [folder for the screenshots] [parts]
//
// The parts are `look`, `legendary`, `rules`, `mana`, `ideas`, `builder`, `shared`, `value`, `moves`, `price`, `rulings`, `sets`, `want`, `editor`, `update` and `batch`: all
// of them, unless some are named, as while working on one.
//
// It opens index.html from this repository as if it were https://jacagi.github.io/mtg/, and
// stands in for GitHub's API with the collection of the jacagi/mtg-data checkout it is given
// (or of a docs/collection.js alone). On a computer screen and on a phone screen, it enters
// a token in the form, waits for the collection, opens a card's panel, filters the cards, goes
// to the Decks tab and into the first deck (or finds "No decks yet"), and comes back. It also
// checks what the page says of decks that keep or break their format's rules, and how the editor
// marks them, a deck's statistics, there and in the editor, what the editor suggests from the
// collection, and the cards that several decks need: all of made-up cards. And the curve of what the collection
// was worth, the cards whose prices rose or fell the most, and the curve of one card's price, for made-up days.
// Sets uses made-up catalogs, including a large one, and intercepts the requests for pictures too.
//
// Given a checkout of mtg-data, it also imports lists as other apps write them, makes a deck in
// the deck editor, saves it, exports it for each app and imports that again, changes the deck
// while it changes somewhere else too, and deletes it. That happens in a copy of the
// checkout in a temporary folder: the stand-ins for GitHub's and Scryfall's APIs save there,
// and run mtg-data's build after each save, as its workflow does. It also compares how the
// page and the build read a deck list. In the same way, it updates a made-up collection with new
// exports and asks for new prices. Nothing is saved on GitHub, and no real token is needed.
//
// It fails on script errors, Content Security Policy reports, missing files and pages wider
// than the screen, and keeps a screenshot of each step. The screenshots show the collection,
// so they must stay out of this public repository: by default they go into a new temporary
// folder.
//
// Needs Playwright with Chromium, as in Claude Code's cloud sessions, and python3 for the build.
'use strict';
const { chromium } = require('playwright');
const { execFile, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const python = require('util').promisify(execFile).bind(null, 'python3');

// Match the UTC day used by Actions and the page's refresh request. Only
// the offline build runs in UTC, so the browser still exercises local time.
// Regression check near a day boundary: run the update part with TZ=Pacific/Kiritimati.
const offlineBuildArgs = cwd => [
  ['-m', 'mtgdata', 'build', '--offline'],
  { cwd, env: { ...process.env, TZ: 'UTC' } },
];

const ROOT = path.resolve(__dirname, '..');
const [sourceArg, outArg, ...only] = process.argv.slice(2);
const synthetic = sourceArg === '--synthetic';
if (!synthetic && (!sourceArg || !fs.existsSync(sourceArg))) {
  console.error('Usage: node tools/check-page.js <--synthetic, jacagi/mtg-data folder, or its docs/collection.js> [folder for the screenshots] [parts to check]');
  process.exit(2);
}
const SOURCE = synthetic ? null : path.resolve(sourceArg);
const REPO = !synthetic && fs.statSync(SOURCE).isDirectory();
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

const navigate = async (page, section) => {
  await page.click('#menu-toggle');
  await page.click('#tab-' + section);
};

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
  prices: { usd: null, usd_foil: null, usd_etched: null, eur: null, eur_foil: null }, legalities: { commander: 'banned', modern: 'legal' },
  produced_mana: ['C', 'G'], edhrec_rank: 12345,
};

// Made-up cards for the rules of the formats: name, type line, colors, what it says, and more.
const RULE_CARDS = [
  ['Check Forest', 'Basic Land — Forest', 'G'],
  ['Check Island', 'Basic Snow Land — Island', 'U'],
  ['Check Captain', 'Legendary Creature — Elf', 'G'],
  ['Check Soldier', 'Creature — Elf Soldier', 'G'],
  ['Check Walker', 'Legendary Planeswalker — Check', 'G'],
  ['Check Leader', 'Legendary Planeswalker — Check', 'G', 'Check Leader can be your commander.'],
  ['Check Insect', 'Legendary Planeswalker — Check', 'G', "As long as Check Insect isn't on the battlefield, it's a 1/1 Insect creature in addition to its other types."],
  ['Check Skiff', 'Legendary Artifact — Vehicle', ''],
  ['Check Station', 'Legendary Artifact — Spacecraft', ''],
  ['Check Cruiser', 'Legendary Artifact — Spacecraft', '', '', { power: '3', toughness: '3' }],
  ['Check Front // Check Back', 'Legendary Creature — Elf // Sorcery', 'G'],
  ['Check Back // Check Front', 'Sorcery // Legendary Creature — Elf', 'G'],
  ['Check Partner', 'Legendary Creature — Elf', 'G', 'Vigilance\nPartner (You can have two commanders if both have partner.)'],
  ['Check Other Partner', 'Legendary Creature — Elf', 'U', 'Partner (You can have two commanders if both have partner.)'],
  ['Check Friend', 'Legendary Creature — Elf', 'U', 'Partner—Friends forever (You can have two commanders if both have this ability.)'],
  ['Check Left', 'Legendary Creature — Elf', 'G', 'Partner with Check Right (When this creature enters, target player may search for the other.)'],
  ['Check Right', 'Legendary Creature — Elf', 'G', 'Partner with Check Left (When this creature enters, target player may search for the other.)'],
  ['Check Hero', 'Legendary Creature — Elf', 'G', 'Choose a Background (You can have a Background as a second commander.)'],
  ['Check Past', 'Legendary Enchantment — Background', 'U'],
  ['Check Doctor', 'Legendary Creature — Time Lord Doctor', 'U'],
  ['Check Traveler', 'Legendary Creature — Human', 'G', "Doctor's companion (You can have two commanders if the other is the Doctor.)"],
  ['Check Shifter', 'Legendary Creature — Shapeshifter', '', 'If Check Shifter is your commander, choose a color before the game begins. Check Shifter is the chosen color.'],
  ['Check Rebel', 'Legendary Creature — Elf', 'G', 'Rulebreaker — A deck with this commander can have Aura cards of any color identity and any basic land cards.'],
  ['Check Giant', 'Legendary Creature — Giant', 'G', 'Rulebreaker — A deck with this commander can have creature cards with mana value 7 or greater of any color identity.'],
  ['Check Rascal', 'Legendary Creature — Otter', 'G', "Rulebreaker — If Check Rascal is your commander, the color identity of instant and sorcery cards in your deck can include one color of your choice not in your commander's color identity."],
  ['Check Archive', 'Legendary Creature — Bird', 'G', 'Rulebreaker — A deck with this commander has no maximum deck size.'],
  ['Check Aura', 'Enchantment — Aura', 'U'],
  ['Check Colossus', 'Creature — Giant', 'U', '', { cmc: 7 }],
  ['Check Spell', 'Instant', 'U'],
  ['Check Trick', 'Sorcery', 'U'],
  ['Check Fire', 'Instant', 'R'],
  ['Check Rats', 'Creature — Rat', 'G', 'A deck can have any number of cards named Check Rats.'],
  ['Check Riders', 'Creature — Wraith', 'G', 'A deck can have up to nine cards named Check Riders.'],
  ['Check Pal', 'Creature — Cat', 'G', 'Companion — Each card in your starting deck is made up.'],
  ['Check Relic', 'Artifact', '', '', { legalities: { commander: 'banned', modern: 'not_legal', vintage: 'restricted' } }],
  ['Check Nobody', '', '', '', { legalities: undefined }], // a card that Scryfall doesn't know
];
// Decks of them: what they show, the format their list names, their cards, and what the page should
// say of them: first in the list of decks, then why they aren't legal.
const RULE_DECKS = [
  ['a deck that keeps every rule', 'Commander', { commander: '1 Check Captain', main: '1 Check Soldier, 30 Check Rats, 9 Check Riders, 59 Check Forest', sideboard: '9 Check Fire' }, 'Legal in Commander'],
  ['too few cards', 'commander', { commander: '1 Check Captain', main: '98 Check Forest' }, 'Commander, 1 card short'],
  ['no format, but a commander', '', { commander: '1 Check Captain', main: '30 Check Forest' }, 'Commander, 69 cards short'],
  ['no format, but 100 cards', '', { main: '100 Check Forest' }, 'Commander, no commander yet'],
  ['no format, and 60 cards', '', { main: '60 Check Soldier' }, ''],
  ['Casual', 'Casual', { commander: '1 Check Walker', main: '60 Check Soldier' }, ''],
  ['a format that the page has no rules for', 'Brawl', { commander: '1 Check Walker', main: '60 Check Soldier' }, 'Brawl'],
  ['a card that nobody knows', 'Commander', { commander: '1 Check Captain', main: '98 Check Forest, 1 Check Nobody' }, 'Commander, 1 card not checked'],
  ['too many cards', 'Commander', { commander: '1 Check Captain', main: '101 Check Forest' }, 'Not legal in Commander', '2 cards too many'],
  ['repeated cards', 'Commander', { commander: '1 Check Captain', main: '1 Check Captain, 2 Check Soldier, 10 Check Riders, 86 Check Forest' }, 'Not legal in Commander',
    'More than one copy: Check Captain ×2, Check Soldier ×2', 'More than nine copies: Check Riders ×10'],
  ['other colors, and a banned card', 'Commander', { commander: '1 Check Captain', main: '1 Check Spell, 1 Check Fire, 1 Check Relic, 5 Check Island, 91 Check Forest' }, 'Not legal in Commander',
    'Banned in Commander: Check Relic', "Outside the commander's colors: Check Fire, Check Island, Check Spell"],
  ...['Leader', 'Insect', 'Skiff', 'Cruiser', 'Front // Check Back'].map(n => [`${n} as commander`, 'Commander', { commander: `1 Check ${n}`, main: '99 Check Rats' },
    ...(['Skiff', 'Cruiser'].includes(n) ? ['Not legal in Commander', "Outside the commander's colors: Check Rats"] : ['Legal in Commander'])]),
  ...['Walker', 'Station', 'Back // Check Front', 'Soldier', 'Past'].map(n => [`${n} as commander`, 'Commander', { commander: `1 Check ${n}`, main: '99 Check Nobody' },
    'Not legal in Commander', `Can't be a commander: Check ${n}`, 'More than one copy: Check Nobody ×99']),
  ...[['Partner', 'Other Partner'], ['Left', 'Right'], ['Hero', 'Past'], ['Doctor', 'Traveler']].map(([a, b]) => [`${a} and ${b}`, 'Commander',
    { commander: `1 Check ${a}, 1 Check ${b}`, main: '98 Check Forest' }, 'Legal in Commander']),
  ...[['Friend', 'Partner'], ['Left', 'Partner'], ['Captain', 'Traveler']].map(([a, b]) => [`${a} and ${b}`, 'Commander',
    { commander: `1 Check ${a}, 1 Check ${b}`, main: '98 Check Forest' }, 'Not legal in Commander', `Can't be commanders together: Check ${a}, Check ${b}`]),
  ['a Background without its commander', 'Commander', { commander: '1 Check Captain, 1 Check Past', main: '98 Check Forest' }, 'Not legal in Commander', "Can't be a commander: Check Past"],
  ['three commanders', 'Commander', { commander: '1 Check Friend, 1 Check Partner, 1 Check Other Partner', main: '1 Check Fire, 96 Check Forest' }, 'Not legal in Commander',
    'More than two commanders: Check Friend, Check Other Partner, Check Partner', "Outside the commanders' colors: Check Fire"],
  ['a commander of a chosen color', 'Commander', { commander: '1 Check Shifter', main: '1 Check Spell, 1 Check Fire, 97 Check Island' }, 'Not legal in Commander', "Outside the commander's colors: Check Fire"],
  ['a Rulebreaker for a type of card', 'Commander', { commander: '1 Check Rebel', main: '1 Check Aura, 1 Check Spell, 97 Check Island' }, 'Not legal in Commander', "Outside the commander's colors: Check Spell"],
  ['a Rulebreaker for big creatures', 'Commander', { commander: '1 Check Giant', main: '1 Check Colossus, 98 Check Forest' }, 'Legal in Commander'],
  ['a Rulebreaker for one more color', 'Commander', { commander: '1 Check Rascal', main: '1 Check Spell, 1 Check Trick, 1 Check Fire, 1 Check Aura, 95 Check Forest' }, 'Not legal in Commander',
    "Outside the commander's colors: Check Aura, Check Fire"],
  ['a Rulebreaker without a largest size', 'Commander', { commander: '1 Check Archive', main: '150 Check Forest' }, 'Legal in Commander'],
  ['a companion, besides the 100', 'Commander', { commander: '1 Check Captain', companion: '1 Check Pal', main: '99 Check Forest' }, 'Legal in Commander'],
  ['a companion that is none', 'Commander', { commander: '1 Check Captain', companion: '1 Check Soldier', main: '99 Check Forest' }, 'Not legal in Commander', "Can't be a companion: Check Soldier"],
  ['a Modern deck', 'Modern', { main: '4 Check Soldier, 56 Check Forest', sideboard: '15 Check Island' }, 'Legal in Modern'],
  ['a short Modern deck', 'Modern', { main: '59 Check Forest' }, 'Modern, 1 card short'],
  ['a Modern deck with too many', 'Modern', { main: '4 Check Soldier, 1 Check Relic, 60 Check Forest', sideboard: '1 Check Soldier, 15 Check Island' }, 'Not legal in Modern',
    '1 card too many in the sideboard', 'Not allowed in Modern: Check Relic', 'More than four copies: Check Soldier ×5'],
  ['a Vintage deck', 'Vintage', { main: '1 Check Relic, 59 Check Forest' }, 'Legal in Vintage'],
  ['a Vintage deck with a restricted card', 'Vintage', { main: '2 Check Relic, 58 Check Forest' }, 'Not legal in Vintage', 'More than one copy: Check Relic ×2'],
];
// Made-up cards for a deck's statistics: name, type line, cost, mana value, the mana it makes, and what it says.
const seek = what => `{T}, Sacrifice this land: Search your library for ${what}, put it onto the battlefield tapped, then shuffle.`;
const MANA_CARDS = [
  ['Check Chief', 'Legendary Creature — Cat', '{1}{W}{B}{G}', 4],
  ['Check Elf', 'Creature — Elf Druid', '{G}', 1, 'G'],
  ['Check Cat', 'Creature — Cat', '{1}{G/W}{G/W}', 3],
  ['Check Rite', 'Instant', '{B/P}', 1],
  ['Check March', 'Sorcery', '{2/W}{2/W}', 4],
  ['Check Half // Check Other Half', 'Instant // Instant', '{W} // {2}{B}', 4],
  ['Check Rock', 'Artifact', '{2}', 2, 'C'],
  ['Check Titan', 'Creature — Eldrazi', '{7}{C}{C}', 9],
  ['Check Walker', 'Artifact Creature — Construct', '{X}{X}', 0],
  ['Check Shock', 'Instant', '{R}', 1],
  ['Check Nobody', '', '', undefined], // a card that Scryfall doesn't know
  ['Check Plains', 'Basic Land — Plains', '', 0, 'W'],
  ['Check Swamp', 'Basic Land — Swamp', '', 0, 'B'],
  ['Check Grove', 'Land — Forest Plains', '', 0, 'GW'],
  ['Check Gate', 'Land — Gate', '', 0, 'UG'],
  ['Check Wilds', 'Land', '', 0, '', seek('a basic land card')], // Plains, Swamp
  ['Check Foothills', 'Land', '', 0, '', seek('a Mountain or Forest card')], // Grove
  ['Check Landscape', 'Land', '', 0, 'C', `{T}: Add {C}.\n${seek('a basic Plains, Island, or Forest card')}`], // Plains
  ['Check Barrens', 'Land', '', 0, 'C', '{T}: Add {C}.\nBasic landcycling {1} ({1}, Discard this card: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.)'],
  ['Check Field', 'Land', '', 0, 'C', '{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Destroy target nonbasic land an opponent controls. Each player searches their library for a basic land card, puts it onto the battlefield, then shuffles.'],
  ['Check Quarter', 'Land', '', 0, 'C', '{T}: Add {C}.\n{T}, Sacrifice this land: Destroy target land. Its controller may search their library for a basic land card, put it onto the battlefield, then shuffle.'], // finds nothing for the deck
  ['Check End', 'Land', '', 0, 'C', `{T}: Add {C}.\n${seek('a Gate card')}`], // Gate
  ['Check Horizon', 'Land', '', 0, '', seek('a land card with a basic land type')], // Plains, Swamp, Grove
  ['Check Passage', 'Land', '', 0, '', 'As this land enters, choose a basic land type.'], // any color
  ['Check Maze', 'Land', '', 0, '', '{T}: Untap target attacking creature.'],
];
// Decks of them: what they show, their cards, and what the statistics should say: the main figures, how
// many cards there are of each mana value, and each color.
const MANA_DECKS = [
  ['a deck of three colors', { commander: '1 Check Chief', main: '3 Check Elf, 3 Check Cat, 4 Check Rite, 1 Check March, 1 Check Half // Check Other Half, 2 Check Rock, 1 Check Titan, 1 Check Walker, 5 Check Plains, 3 Check Swamp, 2 Check Grove, '
    + ['Gate', 'Wilds', 'Foothills', 'Landscape', 'Barrens', 'Field', 'Quarter', 'End', 'Horizon', 'Passage', 'Maze'].map(n => `1 Check ${n}`).join(', '), sideboard: '4 Check Shock' },
  'Average mana value 2.41 · 21 lands (usually 34 to 37) · 5 other cards make mana', [1, 7, 2, 3, 3, 0, 0, 1], [
    'White: 10 of the 22 mana symbols in the costs. 14 of the 21 lands can make it.', 'Black: 6 of the 22 mana symbols in the costs. 8 of the 21 lands can make it.',
    'Green: 10 of the 22 mana symbols in the costs. 7 of the 21 lands and 3 other cards can make it.', 'Colorless: 2 of the 22 mana symbols in the costs. 5 of the 21 lands and 2 other cards can make it.']],
  ['a deck of one color', { main: '4 Check Elf, 20 Check Grove, 4 Check Maze' }, 'Average mana value 1 · 24 lands (usually 24 to 27) · 4 other cards make mana', [0, 4, 0, 0, 0, 0, 0, 0],
    ['Green: all 4 mana symbols in the costs. 20 of the 24 lands and 4 other cards can make it.']],
  ['a deck without lands', { commander: '1 Check Elf' }, 'Average mana value 1 · 0 lands (usually 34 to 37) · 1 other card makes mana', [0, 1, 0, 0, 0, 0, 0, 0],
    ['Green: the only mana symbol in the costs. No land can make it, but 1 other card can.']],
  ['a deck without colors', { main: '4 Check Rock, 1 Check Walker, 1 Check Nobody, 1 Check Maze' }, 'Average mana value 1.6 · 1 land (usually 24 to 27) · 4 other cards make mana · 1 card not counted', [1, 0, 4, 0, 0, 0, 0, 0], []],
  ['a deck of lands', { main: '4 Check Plains' }],
];
// And more of them, for the hint of how many lands such decks usually have: the format, the cards, the hint,
// and the decks that it goes by, with how many lands those have.
const LAND_DECKS = [
  ['a cheap Commander deck', 'Commander', { commander: '1 Check Chief', main: '30 Check Rock' }, '30 to 36', 'Commander decks with a similar average mana value have 30 to 36 lands'],
  ['a usual Commander deck', 'Commander', { commander: '1 Check Chief', main: '30 Check Cat' }, '34 to 37', 'Commander decks with a similar average mana value have 34 to 37 lands'],
  ['a dear Commander deck', 'Commander', { commander: '1 Check Chief', main: '30 Check March' }, '35 to 38', 'Commander decks with a similar average mana value have 35 to 38 lands'],
  ['a deck with an average that ends a row', 'Standard', { main: '10 Check Rock, 10 Check Cat' }, '23 to 24', 'Standard tournament decks with a similar average mana value have 23 to 24 lands'],
  ['a deck with an average just above it', 'Standard', { main: '10 Check Rock, 11 Check Cat' }, '24 to 25', 'Standard tournament decks with a similar average mana value have 24 to 25 lands'],
  ['a dear Standard deck', 'Standard', { main: '20 Check March' }, '26 to 28', 'Standard tournament decks with a similar average mana value have 26 to 28 lands'],
  ['a deck with few cards to go by', 'Standard', { main: '19 Check March, 9 Check Plains' }, '24 to 27', 'Standard tournament decks have 24 to 27 lands'],
  ['a Pioneer deck', 'Pioneer', { main: '20 Check Cat' }, '21 to 24', 'Pioneer tournament decks with a similar average mana value have 21 to 24 lands'],
  ['a Modern deck', 'Modern', { main: '20 Check Rock' }, '19 to 22', 'Modern tournament decks with a similar average mana value have 19 to 22 lands'],
  ['a Legacy deck', 'Legacy', { main: '20 Check Cat' }, '18 to 21', 'Legacy tournament decks have 18 to 21 lands'],
  ['a Vintage deck', 'Vintage', { main: '20 Check Cat' }, '15 to 19', 'Vintage tournament decks have 15 to 19 lands'],
  ['a Pauper deck', 'Pauper', { main: '20 Check Cat' }, '19 to 22', 'Pauper tournament decks with a similar average mana value have 19 to 22 lands'],
  ['a casual deck of 80 cards', 'Casual', { main: '45 Check Cat, 35 Check Plains' }, '32 to 33', 'Standard tournament decks with a similar average mana value have 24 to 25 lands in 60 cards'],
  ['a casual deck with a commander', 'Casual', { commander: '1 Check Chief', main: '99 Check Cat' }, '34 to 37', 'Commander decks with a similar average mana value have 34 to 37 lands'],
  ['a deck in a format that the page does not know', 'Brawl', { commander: '1 Check Chief', main: '59 Check Cat' }],
];
// Made-up cards for the suggestions: name, type line, colors, place among the most played cards, what it
// says, and more. There is one copy of each, but two of those in TWO, and none of Check Dream.
const PARTNER = 'Partner (You can have two commanders if both have partner.)';
const IDEA_CARDS = [
  ['Check Abbot', 'Legendary Creature — Human Cleric', 'WB', 4000, 'Whenever you gain life, each Cat you control gets +1/+1 until end of turn.\nWhen Check Abbot dies, destroy target artifact.'],
  ['Check Smith, the Elder', 'Legendary Creature — Dwarf', 'R', 3000, 'Whenever an artifact you control enters, Check Smith deals 1 damage to any target.'],
  ['Check Golem', 'Legendary Artifact Creature — Golem', '', 6000, '{2}: Exile target creature.'],
  ['Check Giant', 'Legendary Creature — Giant', 'G', 5000, 'Trample'],
  ['Check Left', 'Legendary Creature — Elf', 'G', 7000, PARTNER],
  ['Check Right', 'Legendary Creature — Elf', 'U', 8000, PARTNER],
  ['Check Lion', 'Creature — Cat', 'W', 2000, 'Other Cats you control get +1/+1.'],
  ['Check Nurse', 'Creature — Cat Cleric', 'W', 3000, 'When Check Nurse enters, you gain 2 life.'],
  ['Check Cat', 'Creature — Cat', 'W', 9000],
  ['Check Shifter', 'Creature — Shapeshifter', '', 7000, 'Changeling (This card is every creature type.)'],
  ['Check Balm', 'Instant', 'W', 3400, 'You gain 4 life.'],
  ['Check Acolyte', 'Creature — Cleric', 'B', 8000],
  ['Check Ring', 'Artifact', '', 1, '{T}: Add {C}{C}.'],
  ['Check Doom', 'Instant', 'WB', 120, 'Destroy target creature.'],
  ['Check Study', 'Enchantment', 'B', 100, 'At the beginning of your upkeep, draw a card.'],
  ['Check Cat Burglar', 'Creature — Ooze', 'B', 0, 'When Check Cat Burglar enters, draw a card.'],
  ['Check Bolt', 'Instant', 'R', 20, 'Check Bolt deals 3 damage to any target. You gain 3 life.'],
  ['Check Relic', 'Artifact', '', 5, '', { legalities: { commander: 'banned' } }],
  ['Check Dream', 'Creature — Cat', 'W', 10, 'Other Cats you control have lifelink.'],
  ['Check Tower', 'Land', '', 2, "{T}: Add one mana of any color in your commander's color identity."],
  ['Check Garden', 'Land', 'WB', 900, 'Check Garden enters tapped.\nWhen Check Garden enters, you gain 1 life.\n{T}: Add {W} or {B}.'],
  ['Check Passage', 'Land', '', 40, '{T}: Add {C}.'],
  ['Check Plains', 'Basic Land — Plains', 'W', 0, '({T}: Add {W}.)'],
  ...[1, 2, 3, 4, 5, 6].map(n => [`Check Elf ${n}`, 'Creature — Elf', 'G', 2500 + n]),
  ...[...Array(12).keys()].map(n => [`Check Hymn ${n + 1}`, 'Sorcery', 'W', 2100 + 100 * n]),
];
const TWO = ['Check Elf 1', 'Check Left', 'Check Study', 'Check Abbot'];
// Decks of them: name, format and cards, and what the editor should suggest: the title, and each list by
// its button, with the reasons. No lists: no suggestions.
const LIFE = [['Check Lion', 'Creature · Cat'], ['Check Nurse', 'Creature · Cat, Life gain, Cleric'], ['Check Cat', 'Creature · Cat · Check table needs it too'],
  ['Check Balm', 'Instant · Life gain'], ['Check Shifter', 'Creature · Cat, Cleric'], ['Check Acolyte', 'Creature · Cleric']];
const HYMNS = [...Array(12).keys()].map(n => [`Check Hymn ${n + 1}`, 'Sorcery']);
const GOLEM_TOO = ['Check Golem', 'Legendary Artifact Creature'], RING = ['Check Ring', 'Artifact · Top 10'], BURGLAR = ['Check Cat Burglar', 'Creature'];
const TWO_COLORS = [['Check Tower', 'Land · Top 10'], ['Check Garden', 'Land · Life gain · Top 1,000'], ['Check Passage', 'Land · Top 50']];
const IDEA_DECKS = [
  ['Check abbey', 'Commander', { commander: '1 Check Abbot', main: '1 Check Study' }, 'Suggestions: From your cards, for Check Abbot',
    { 'Best fit': LIFE, 'Often played': [RING, ['Check Doom', 'Instant · Top 250'], ...HYMNS, GOLEM_TOO, BURGLAR], Lands: TWO_COLORS }],
  ['Check pair', 'Commander', { commander: '1 Check Left, 1 Check Right' }, 'Suggestions: From your cards, for Check Left and Check Right',
    { 'Best fit': [...[1, 2, 3, 4, 5].map(n => [`Check Elf ${n}`, `Creature · Elf · ${n > 1 ? 'Check grove needs it too' : 'Also in Check grove'}`]), ['Check Elf 6', 'Creature · Elf'], ['Check Shifter', 'Creature · Elf']],
      'Often played': [RING, ['Check Giant', 'Legendary Creature · Check grove needs it too'], GOLEM_TOO], Lands: [TWO_COLORS[0], TWO_COLORS[2]] }],
  // Its commander says nothing of Elves, but its cards are; and one color needs no land that finds others.
  ['Check grove', 'Commander', { commander: '1 Check Giant', main: '1 Check Elf 1, 1 Check Elf 2, 1 Check Elf 3, 1 Check Elf 4, 1 Check Elf 5' }, 'Suggestions: From your cards, for Check Giant',
    { 'Best fit': [['Check Elf 6', 'Creature · Elf'], ['Check Left', 'Legendary Creature · Elf · Also in Check pair'], ['Check Shifter', 'Creature · Elf, Giant']], 'Often played': [RING, GOLEM_TOO], Lands: [TWO_COLORS[2]] }],
  ['Check table', 'Casual', { commander: '1 Check Abbot', main: '4 Check Cat' }, 'Suggestions: From your cards, for Check Abbot',
    { 'Best fit': LIFE.filter(([name]) => name !== 'Check Cat'), Lands: TWO_COLORS,
      'Often played': [RING, ['Check Relic', 'Artifact · Top 10'], ['Check Doom', 'Instant · Top 250'], ['Check Study', 'Enchantment · Top 100 · Also in Check abbey'], ...HYMNS, GOLEM_TOO, BURGLAR] }],
  ['Check start', 'Commander', { main: '1 Check Bolt' }, 'Commanders: From your cards', { '': [['Check Smith, the Elder', '3 of your cards go with it · Artifacts, Dwarf']] }],
  ['Check sixty', 'Standard', { main: '60 Check Plains' }],
  ['Check kitchen', 'Casual', { main: '60 Check Plains' }],
];
// The commanders for a deck without one, by how many cards go with each, and then by how often they are played.
const LEADERS = [['Check Left', '7 of your cards go with it · Elf · Also in Check pair'], ['Check Abbot', '6 of your cards go with it · Cat, Life gain, Cleric · Check abbey and Check table need it too'],
  ['Check Smith, the Elder', '3 of your cards go with it · Artifacts, Dwarf'], ['Check Giant', '1 of your cards goes with it · Giant · Check grove needs it too'],
  ['Check Golem', '1 of your cards goes with it · Golem'], ['Check Right', '1 of your cards goes with it · Elf · Check pair needs it too']];
// Made-up cards that several decks need, with their copies in the collection, and the decks. For each card in a deck,
// what the page says of it: how many copies the collection lacks, and which other decks need those that it has. After
// a deck's name, how many copies it shares so.
const SHARED_CARDS = { Chief: 1, Pal: 1, Alone: 1, Enough: 2, Single: 1, Triple: 2, Many: 1, Four: 4, Lacking: 1, Absent: 0, Side: 1, Maybe: 2, Token: 1,
  Planned: 1, Dream: 1, Forest: 10, Split: 2, Print: 1, Rock: 3, Boulder: 1, Cave: 1, Last: 1 };
const OGRES = 'Check Ogres of a name that is longer than any line of the page has room for on a phone';
const SHARED_DECKS = [
  ['Check Elves', '12 shared with 3 other decks', {
    commander: ['1 Check Chief, Check Wizards needs it too'], companion: ['1 Check Pal, Check Goblins needs it too'],
    main: ['1 Check Alone', '1 Check Enough', '1 Check Single, Check Goblins needs it too', '1 Check Triple, Check Goblins and Check Wizards need it too', '1 Check Many, 3 other decks need it too',
      '4 Check Four, Check Goblins needs it too', '2 Check Lacking, you have 1 of 2, Check Goblins needs it too', '1 Check Absent, missing', '1 Check Side, Check Goblins needs it too', '1 Check Maybe', '1 Check Token',
      '1 Check Planned', '8 Check Forest, Check Goblins needs it too', '1 Check Split', '1 Check Print, Check Goblins needs it too'],
    sideboard: ['1 Check Split, Check Goblins needs it too'] }], // of its two copies, the main deck keeps the one that is left
  ['Check Goblins', '11 shared with 3 other decks', { companion: ['1 Check Pal, Check Elves needs it too'],
    main: ['1 Check Enough', '1 Check Single, Check Elves needs it too', '1 Check Triple, Check Elves and Check Wizards need it too', '1 Check Many, 3 other decks need it too', '1 Check Four, Check Elves needs it too',
      '1 Check Lacking, Check Elves needs it too', '1 Check Absent, missing', '5 Check Forest, Check Elves needs it too', '1 Check Split, Check Elves needs it too', '1 Check Print, Check Elves needs it too'],
    sideboard: ['1 Check Side, Check Elves needs it too'], maybeboard: ['1 Check Maybe'], tokens: ['1 Check Token'] }],
  ['Check Wizards', '3 shared with 3 other decks', { commander: ['1 Check Chief, Check Elves needs it too'],
    main: ['1 Check Triple, Check Elves and Check Goblins need it too', '1 Check Many, 3 other decks need it too'] }],
  ['Check Dragons', '2 shared with 4 other decks', { main: ['1 Check Many, 3 other decks need it too', '1 Check Cave, Check Giants needs it too'], maybeboard: ['1 Check Single'] }],
  ['Check Giants', '2 shared with 2 other decks', { main: [`1 Check Boulder, ${OGRES} needs it too`, '1 Check Cave, Check Dragons needs it too'] }],
  [OGRES, '1 shared with Check Giants', { main: ['1 Check Boulder, Check Giants needs it too', '4 Check Rock, you have 3 of 4'] }],
  ['Check Loner', '', { main: ['1 Check Alone 2'] }],
  ['Check Idea', '6 shared with 4 other decks', { main: ['1 Check Many, 4 other decks need it too', '1 Check Planned, Check Elves needs it too', '1 Check Dream', '4 Check Forest, Check Elves and Check Goblins need it too'] }],
  ['Check Hermit', '', { main: ['2 Check Last, you have 1 of 2'] }],
];
// These make a collection, and the rules' cards and decks another, as mtg-data's build writes them.
const manaCollection = () => collectionOf(MANA_CARDS.map(([name, type_line, mana_cost, cmc, makes, oracle_text]) => {
  const colors = [...'WUBRG'].filter(c => mana_cost.includes(c));
  return { name, type_line, mana_cost, cmc, colors, color_identity: colors, ...(makes ? { produced_mana: [...makes] } : {}), ...(oracle_text ? { oracle_text } : {}) };
}), [...MANA_DECKS.map(([name, boards]) => [name, '', boards]), ...LAND_DECKS], 'mana');
const rulesCollection = () => collectionOf(RULE_CARDS.map(([name, type_line, colors, oracle_text, more]) => ({
  name, type_line, mana_cost: [...colors].map(c => `{${c}}`).join(''), cmc: colors.length, colors: [...colors], color_identity: [...colors], ...(oracle_text ? { oracle_text } : {}), ...more,
})), RULE_DECKS, 'rules');
const ideasCollection = () => {
  const D = collectionOf(IDEA_CARDS.map(([name, type_line, colors, edhrec_rank, oracle_text, more]) => ({
    name, type_line, mana_cost: /Land/.test(type_line) ? '' : [...colors].map(c => `{${c}}`).join(''), cmc: colors.length, colors: [...colors], color_identity: [...colors], ...(edhrec_rank ? { edhrec_rank } : {}), ...(oracle_text ? { oracle_text } : {}), ...more,
  })), IDEA_DECKS, 'ideas');
  const nameOf = Object.fromEntries(D.cards.map(c => [c.id, c.name]));
  D.items = D.items.filter(i => nameOf[i.card] !== 'Check Dream');
  for (const i of D.items) if (TWO.includes(nameOf[i.card])) i.qty = 2;
  return D;
};
const sharedCollection = () => {
  const names = [...Object.keys(SHARED_CARDS), 'Alone 2', 'Print'].map(n => `Check ${n}`); // the last is another printing of Check Print
  const D = collectionOf(names.map(name => ({ name, type_line: name === 'Check Forest' ? 'Basic Land — Forest' : name === 'Check Chief' ? 'Legendary Creature — Elf' : 'Creature — Elf',
    mana_cost: name === 'Check Forest' ? '' : '{G}', cmc: name === 'Check Forest' ? 0 : 1, colors: ['G'], color_identity: ['G'] })),
  SHARED_DECKS.map(([name, , boards]) => [name, 'Casual', Object.fromEntries(Object.entries(boards).map(([board, list]) => [board, list.map(line => line.split(',')[0]).join(', ')]))]), 'shared');
  const [print, other] = D.cards.filter(c => c.name === 'Check Print');
  other.oracle_id = print.oracle_id;
  for (const e of D.deckCards) if (e.card === other.id && e.deck === 'shared-0') e.card = print.id; // the Goblins' list names the other one
  D.items = D.items.map((i, n) => ({ ...i, qty: SHARED_CARDS[names[n].slice(6)] ?? 1 })).filter(i => i.qty && i.card !== other.id);
  D.decks.find(d => d.name === 'Check Idea').plan = true;
  return D;
};
// What a made-up collection was worth: the day, its cards, their value in euros and in dollars, and how much
// of what changed since the day before came from prices. There is no line for March 4.
const DAYS = [['2026-03-01', 100, 50, 60, 0, 0], ['2026-03-02', 100, 52.5, 61, 2.5, 1], ['2026-03-03', 100, 52.5, 61, 0, 0],
  ['2026-03-05', 130, 61, 72, -1.5, 0], ['2026-03-06', 120, 58, 70, 0, 1]];
const daysOf = rows => rows.map(([day, cards, eur, usd, eur_from_prices, usd_from_prices]) => ({ day, cards, eur, usd, eur_from_prices, usd_from_prices }));
// So many days up to March 6, with a value that goes up and down around one, and a card more every tenth day.
const manyDays = (count, around = 100) => {
  const at = i => Math.round(around * (100 + 20 * Math.sin(i / 9) + 5 * Math.sin(i))) / 100, came = i => i % 10 === 9;
  return daysOf(Array.from({ length: count }, (_, i) => {
    const moved = i && !came(i) ? +(at(i) - at(i - 1)).toFixed(2) : 0;
    return [new Date(Date.UTC(2026, 2, 6 - (count - 1 - i))).toISOString().slice(0, 10), 100 + Math.floor((i + 1) / 10), at(i), at(i), moved, moved];
  }));
};
const valueCollection = () => {
  const D = collectionOf([['Check Dear', { eur: 46.1, usd: 58.1 }], ['Check Cheap', { eur: .1, usd: .1 }]].map(([name, prices]) => ({ name, prices, type_line: 'Creature — Elf', colors: ['G'], color_identity: ['G'], cmc: 1 })), [], 'value');
  D.items[1].qty = 119;
  return { ...D, value: daysOf(DAYS) };
};
// Cards whose prices change over five days, one for each way that can go: their copies at the end of each day, and what one
// costs in euros and in dollars, where 0 is no price. Their value on each day, as mtg-data's build works it out, is MOVED_DAYS.
const MOVED = [
  ['Check Riser', 'nonfoil', [1, 1, 1, 1, 1], [1, 2, 2, 3, 4.5], [1, 1, 1, 1, 2]],
  ['Check Riser', 'foil', [1, 1, 1, 1, 1], [2, 2, 2, 2, 2.3], [1, 1, 1, 1, 1]],
  ['Check Four', 'nonfoil', [4, 4, 4, 4, 4], [1, 1, 1, 1.25, 1.25], [1, 1, 1, 1, 1]],
  ['Check Later', 'nonfoil', [0, 0, 2, 2, 2], [0, 0, 5, 5, 6], [0, 0, 1, 1, 1]], // came on the third day
  ['Check Grower', 'nonfoil', [1, 1, 1, 3, 3], [1, 1, 2, 2, 3], [1, 1, 1, 1, 1]], // one, and then three
  ['Check Found', 'nonfoil', [1, 1, 1, 1, 1], [0, 0, 0, 0, .5], [1, 1, 1, 1, 1]], // had no price before
  ['Check Twin B', 'nonfoil', [1, 1, 1, 1, 1], [.2, .2, .2, .2, .3], [1, 1, 1, 1, 1]],
  ['Check Twin A', 'nonfoil', [1, 1, 1, 1, 1], [.2, .2, .2, .2, .3], [1, 1, 1, 1, 1]],
  ['Check Faller', 'nonfoil', [1, 1, 1, 1, 1], [10, 9, 9, 9, 8], [1, 1, 1, 1, 1]],
  ['Check Lost', 'nonfoil', [1, 1, 1, 1, 1], [2, 2, 2, 2, 0], [1, 1, 1, 1, 1]], // has no price any more
  ['Check Gone', 'nonfoil', [2, 2, 2, 2, 0], [3, 3, 3, 3, 2.5], [1, 1, 1, 1, 1]], // left on the last day, after its new price
  ['Check Left', 'nonfoil', [1, 1, 1, 0, 0], [4, 4, 3, 0, 0], [1, 1, 1, 0, 0]], // left on the fourth, before it
  ['Check Round', 'nonfoil', [1, 1, 1, 1, 1], [1, 2, 2, 1, 1], [1, 1, 1, 1, 1]], // up, and down again
  ['Check Still', 'nonfoil', [10, 10, 10, 10, 10], [.1, .1, .1, .1, .1], [1, 1, 1, 1, 1]],
  ['Check New', 'nonfoil', [0, 0, 0, 0, 3], [0, 0, 0, 0, 7], [0, 0, 0, 0, 1]],
];
const MOVED_DAYS = [['2026-03-01', 26, 32.4, 26, 0, 0], ['2026-03-02', 26, 33.4, 26, 1, 0], ['2026-03-03', 28, 43.4, 28, 0, 0], ['2026-03-05', 29, 45.4, 29, 1, 0], ['2026-03-06', 30, 64.9, 31, 3.5, 1]];
const movedCollection = () => {
  const names = [...new Set(MOVED.map(([name]) => name))], last = MOVED_DAYS.length - 1, cents = (name, finish) => MOVED.find(m => m[0] === name && m[1] === finish);
  const D = collectionOf(names.map(name => ({ name, type_line: 'Creature — Elf', colors: ['G'], color_identity: ['G'], cmc: 1, prices: Object.fromEntries(['nonfoil', 'foil'].flatMap(finish => {
    const m = cents(name, finish), key = finish === 'foil' ? '_foil' : '';
    return m ? [['eur' + key, m[3][last] || null], ['usd' + key, m[4][last] || null]] : [];
  })) })), [], 'moved');
  const idOf = Object.fromEntries(D.cards.map(c => [c.name, c.id])), numberOf = Object.fromEntries(D.cards.map(c => [c.name, c.collector_number]));
  D.items = MOVED.filter(m => m[2][last]).map(([name, finish, copies]) => ({ card: idOf[name], qty: copies[last], finish, lang: 'en', condition: 'near_mint', modified: '' }));
  D.cards = D.cards.filter(c => D.items.some(i => i.card === c.id)); // the page has no more than their names of those that are gone
  const prices = { days: MOVED_DAYS.map(d => d[0]), cards: MOVED.map(([name, finish, copies, eur, usd]) => ({ name, set: 'tst', number: numberOf[name], finish, card: idOf[name], copies, eur, usd })) };
  return { D: { ...D, value: daysOf(MOVED_DAYS) }, prices };
};
const collectionOf = (made, decks, prefix) => {
  const id = i => `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`;
  const all = ['commander', 'standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper'];
  const cards = made.map((c, i) => ({
    id: id(i), oracle_id: id(i), lang: 'en', set: 'tst', set_name: 'Check Set', collector_number: String(i + 1), rarity: 'common', released_at: '2026-01-01', image: '',
    scryfall_uri: `https://scryfall.com/card/tst/${i + 1}`, prices: { eur: 0.1, usd: 0.1 }, legalities: Object.fromEntries(all.map(f => [f, 'legal'])),
    ...(c.name.includes(' // ') ? { faces: c.name.split(' // ').map((n, j) => ({ name: n, type_line: c.type_line.split(' // ')[j] })) } : {}), ...c,
  }));
  const idOf = new Map(cards.map(c => [c.name, c.id]));
  return {
    currency: 'EUR', pricesFetched: '2026-01-02', cards, items: cards.map(c => ({ card: c.id, qty: 1, finish: 'nonfoil', lang: 'en', condition: 'near_mint', modified: '' })),
    decks: decks.map(([name, format], i) => ({ id: `${prefix}-${i}`, name, file: `${prefix} ${i}.txt`, sha: String(i), ...(format ? { format } : {}) })),
    deckCards: decks.flatMap(([, , boards], i) => Object.entries(boards).flatMap(([board, list]) => list.split(', ').map(line => {
      const [, qty, name] = /^(\d+) (.+)$/.exec(line);
      return { deck: `${prefix}-${i}`, board, card: idOf.get(name), qty: +qty };
    }))),
  };
};
// Two colors, two currencies and one deck exercise the normal landing page.
const sampleCollection = () => ({
  ...collectionOf(['W', 'U'].map((color, i) => ({
    name: 'Check ' + (i ? 'Brook' : 'Hill'), type_line: 'Creature — Elf',
    colors: [color], color_identity: [color], mana_cost: '{' + color + '}', cmc: 1,
    prices: { eur: 2, usd: 3 },
  })), [['Check pair', 'casual', { main: '1 Check Hill, 1 Check Brook' }]], 'sample'),
  value: daysOf([['2026-01-02', 2, 4, 6, 0, 0]]),
});

const legendaryCollection = () => collectionOf([
  { name: 'Check Captain', type_line: 'Legendary Creature ? Elf', rarity: 'rare' },
  { name: 'Check Ring', type_line: 'Legendary Artifact' },
  { name: 'Check Walker', type_line: 'Legendary Planeswalker ? Check' },
  { name: 'Check Keep', type_line: 'Legendary Land' },
  { name: 'Check Day // Check Night', type_line: 'Sorcery // Legendary Creature ? Wolf' },
  { name: 'Check Dawn // Check Dusk', type_line: 'Legendary Enchantment // Land' },
  { name: 'Legendary Tale', type_line: 'Sorcery', oracle_text: 'Create a legendary token.', rarity: 'rare' },
  { name: 'Check Elf', type_line: 'Creature ? Elf', rarity: 'rare' },
].map(c => ({ colors: [], ...c })), [], 'legendary');

async function checkLegendary(page, label, data, { shot, wide }) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const box = page.locator('#legendary'), tiles = page.locator('#list .tile .name');
  if (await page.isVisible('#show-filters')) await page.click('#show-filters');
  await box.check();
  const names = await tiles.allTextContents();
  check(label + ': all legendary types and either face match, ignoring names and rules text',
    same(names.sort(), data.cards.slice(0, 6).map(c => c.name).sort()), names);
  check(label + ': the filter fits and counts as one', !(await wide()) && await page.textContent('#filters-on') === '1');
  await shot('filtered');
  await page.selectOption('#rarity', 'rare');
  check(label + ': rarity narrows the results', same(await tiles.allTextContents(), ['Check Captain'])
    && await page.textContent('#filters-on') === '2');
  await page.click('#view-table');
  check(label + ': the list keeps both filters', await page.locator('#list tbody tr').count() === 1);
  await page.click('#clear');
  check(label + ': clearing restores all cards and controls', !(await box.isChecked()) && !(await page.inputValue('#rarity'))
    && !(await page.textContent('#filters-on')) && !(await page.isVisible('#clear')) && await page.locator('#list tbody tr').count() === 8);
}

const rulingsCollection = () => collectionOf(['Check A Notes', 'Check B Empty', 'Check C Slow', 'Check D Failure'].map(name => ({
  name, type_line: 'Sorcery', mana_cost: '{U}', cmc: 1, colors: ['U'], color_identity: ['U'], oracle_text: 'Draw a card.',
})), [], 'rulings');

// Set albums count exact collector numbers. The same card can have a second number,
// the same number can have several languages and finishes, and a deck is not ownership.
const albumExample = () => {
  const id = n => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;
  const image = (n, side = 'front') => `https://cards.scryfall.io/normal/${side}/0/0/${id(n)}.jpg`;
  const card = (i, number, name, extra) => ({
    id: id(i), oracle_id: id(i), name, collector_number: number, image: image(i), rarity: 'rare',
    type_line: 'Artifact', oracle_text: 'Draw a card.', colors: [], ...extra,
  });
  const first = card(1, '1', 'Check Compass');
  const two = card(2, '2', 'Check Day // Check Night', { faces: [
    { name: 'Check Day', image: image(2), oracle_text: 'Front of the card.' },
    { name: 'Check Night', type_line: 'Legendary Artifact', image: image(2, 'back'), oracle_text: 'Back of the card.' },
  ] });
  const variant = card(3, '2a', 'Check Mountain', { type_line: 'Basic Land — Mountain' });
  const guess = card(4, '3', 'Check Guessed'), deck = card(5, '4', 'Check Deck');
  const other = card(6, '10', first.name, { oracle_id: first.oracle_id });
  const star = card(7, '10★', 'Check Star');
  const special = card(8, 'A-1', 'Check <em>literal</em>', { image: 'https://other.invalid/img.jpg', scryfall_uri: 'https://other.invalid/card' });
  const tst = { version: 1, code: 'tst', name: 'Check Set', printed_size: 4, cards: [other, first, guess, deck, star, variant, two, special] };
  const big = { version: 1, code: 'big', name: 'Long Check Set', printed_size: null,
    cards: Array.from({ length: 333 }, (_, n) => card(n + 100, String(n + 1), 'Check Scroll ' + (n + 1))) };
  const alt = { version: 1, code: 'alt', name: 'Other Check Set', printed_size: null, cards: [card(9, '2', 'Check Token')] };
  const D = collectionOf([
    first, { ...first, id: id(10), printed_name: 'Brújula', lang: 'es' },
    { ...variant, id: id(11), printed_name: 'Montaña', lang: 'es' }, star, guess,
    { ...big.cards[318], set: big.code, set_name: big.name }, { ...alt.cards[0], set: alt.code, set_name: alt.name },
    deck, { id: id(12), oracle_id: id(12), name: 'Check Deck Only', set: 'dck', set_name: 'Deck Only' },
    { id: id(13), oracle_id: id(13), name: 'Check Unconfirmed', set: 'unk', set_name: 'Unknown Printing' },
  ], [['Check Deck', 'Casual', { main: '1 Check Deck, 1 Check Deck Only' }]], 'sets');
  const item = (c, qty = 1, extra) => ({ card: c.id, qty, lang: c.lang || 'en', finish: 'nonfoil', ...extra });
  D.items = [item(first, 3, { unverified: 1 }), item(first, 2, { finish: 'foil' }), item(D.cards[1]), item(D.cards[2]),
    item(star), item(guess, 1, { unverified: 1 }), item(D.cards[5]), item(D.cards[6]), item(D.cards[9], 1, { unverified: 1 })];
  return { D, tst, big, alt };
};

// Made-up exports, for updating a collection: as Moxfield and as ManaBox write them, of the cards above by
// their numbers. A row is: copies, number, finish, condition, language, and for ManaBox, a binder and its kind.
const NAMES = MANA_CARDS.map(([name]) => name).concat(Array(99).fill('Check Mystery'));
const moxfield = rows => ['Count', 'Tradelist Count', 'Name', 'Edition', 'Condition', 'Language', 'Foil', 'Tags', 'Last Modified', 'Collector Number', 'Alter', 'Proxy', 'Purchase Price']
  .map(h => `"${h}"`).join(',') + '\r\n' + rows.map(([qty, n, finish = '', condition = 'Near Mint', lang = 'English']) =>
  [qty, qty, NAMES[n - 1], 'tst', condition, lang, finish, '', '2026-01-02 03:04:05.678000', n, 'False', 'False', '0.10'].map(v => `"${v}"`).join(',') + '\r\n').join('');
const manabox = rows => 'Binder Name,Binder Type,Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency\n'
  + rows.map(([qty, n, finish = 'normal', condition = 'near_mint', lang = 'en', binder = 'Scans', kind = 'binder']) =>
    `${binder},${kind},${NAMES[n - 1]},TST,Check Set,${n},${finish},common,${qty},${n},,0.10,false,false,${condition},${lang},EUR\n`).join('');
const OLD = [[4, 2], [3, 3], [4, 4], [1, 5], [1, 6], [2, 7], [1, 8], [1, 9], [1, 10, 'foil'], [20, 12], [20, 13], [2, 14]]; // 60 cards
const EXPORTS = { 'moxfield_haves_2026-01-02-0304Z.csv': moxfield(OLD), 'ManaBox_Collection.csv': manabox([[1, 15], [2, 16], [4, 1, 'normal', 'near_mint', 'en', 'Wishes', 'list']]) };

// A card as Scryfall's API gives it, from the way mtg-data's build keeps it.
const asScryfall = c => ({
  ...c, image: undefined, faces: undefined, fetched: undefined, object: 'card',
  image_uris: c.image ? { normal: c.image } : undefined,
  prices: Object.fromEntries(Object.entries(c.prices || {}).map(([k, v]) => [k, v == null ? null : String(v)])),
  card_faces: c.faces && c.faces.map(f => ({ ...f, image: undefined, image_uris: f.image ? { normal: f.image } : undefined })),
});

// What the page is given in one run: a copy of mtg-data that saves change, or one collection.js,
// which can be made up.
class Data {
  constructor(label, made, exports) {
    this.label = label;
    this.writes = [];
    this.builds = [];
    this.moves = 0; // how many saves to turn down as if the branch had moved meanwhile
    this.asked = 0; // how often the page got the prices of each day
    this.takes = 1500; // how long the workflow takes to start building, in milliseconds
    this.objects = new Map(); // what git has by its ID: a file's bytes, a tree's files, or a commit
    this.building = Promise.resolve();
    if (exports) { // a repository with made-up exports, built once
      this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtg-data-check-'));
      this.collection = path.join(this.dir, 'docs', 'collection.js');
      this.prices = path.join(this.dir, 'data', 'prices.json');
      this.cards = made.cards;
      fs.cpSync(path.join(SOURCE, 'mtgdata'), path.join(this.dir, 'mtgdata'), { recursive: true });
      fs.mkdirSync(path.join(this.dir, 'data', 'raw'), { recursive: true });
      for (const [name, body] of Object.entries(exports)) fs.writeFileSync(path.join(this.dir, 'data', 'raw', name), body);
      const known = made.cards.filter(c => c.type_line);
      fs.writeFileSync(path.join(this.dir, 'data', 'cards.json'), JSON.stringify({
        cards: Object.fromEntries(known.map(c => [c.id, { ...c, fetched: '2026-01-02' }])),
        lookups: Object.fromEntries(known.map(c => [`set:tst:${c.collector_number}`, c.id])),
      }));
      const build = () => execFileSync('python3', ...offlineBuildArgs(this.dir));
      build();
      fs.writeFileSync(this.prices, fs.readFileSync(this.prices, 'utf8').replace(/^\{"days":\["2.{9}/, '{"days":["2026-01-02')); // as if it had been built that day
      build();
      return;
    }
    if (made) {
      this.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'made-up-check-'));
      this.collection = path.join(this.tmp, 'collection.js');
      this.prices = path.join(this.tmp, 'prices.json'); // which a part may write
      fs.writeFileSync(this.collection, `window.COLLECTION = ${JSON.stringify(made)};\n`);
      this.cards = [...made.cards, GOLEM];
      return;
    }
    if (!REPO) {
      this.collection = SOURCE;
      this.cards = readCollection(SOURCE).cards;
      return;
    }
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtg-data-check-'));
    for (const part of ['mtgdata', 'data', 'docs']) fs.cpSync(path.join(SOURCE, part), path.join(this.dir, part), { recursive: true });
    this.collection = path.join(this.dir, 'docs', 'collection.js');
    this.prices = path.join(this.dir, 'data', 'prices.json');
    const cache = JSON.parse(fs.readFileSync(path.join(this.dir, 'data', 'cards.json'), 'utf8'));
    this.cards = [...Object.values(cache.cards).filter(c => c.lang === 'en'), GOLEM];
  }

  deck(name) { return path.join(this.dir, 'data', 'decks', name); }

  // The files as git has them now: a commit, its tree, and each file's ID by its path.
  now() {
    const files = new Map();
    for (const part of ['data', 'docs']) {
      for (const rel of fs.readdirSync(path.join(this.dir, part), { recursive: true })) {
        const at = path.join(this.dir, part, rel);
        if (fs.statSync(at).isFile()) files.set(`${part}/${rel.split(path.sep).join('/')}`, this.keep(fs.readFileSync(at)));
      }
    }
    const tree = this.keep(files);
    return { head: this.keep({ tree }), tree, files };
  }

  keep(what) {
    const id = blobSha(Buffer.isBuffer(what) ? what : Buffer.from(JSON.stringify(what instanceof Map ? [...what].sort() : what)));
    this.objects.set(id, what);
    return id;
  }

  // What mtg-data's workflow does once a deck list or an export changes: the build. It asks
  // Scryfall nothing; the answers the stand-in would give go into the build's own record of them,
  // with the day of the prices when new ones were asked for.
  workflow() {
    const answers = `import json, re, sys
from pathlib import Path
from mtgdata.scryfall import fold
path = Path('data/cards.json')
data = json.loads(path.read_text('utf-8'))
golem = json.loads(sys.argv[1])
data['cards'][golem['id']] = {**golem, 'fetched': '2026-01-01'}
for cid, card in data['cards'].items():
    if card.get('lang') == 'en':
        data['lookups'].setdefault('name:' + fold(card['name'].split('//')[0]), cid)
wanted = Path('data/refresh.txt')
if wanted.exists():
    day = re.search('[0-9]{4}-[0-9]{2}-[0-9]{2}', wanted.read_text('utf-8')).group(0)
    for card in data['cards'].values():
        card['fetched'] = max(card['fetched'], day)
        if card['name'] == 'Check Elf' and card['set'] == 'tst':
            card['prices']['eur'] = 0.05
path.write_text(json.dumps(data), 'utf-8')`;
    this.building = this.building.then(async () => {
      await sleep(this.takes);
      await python(['-c', answers, JSON.stringify(GOLEM)], { cwd: this.dir });
      this.builds.push((await python(...offlineBuildArgs(this.dir))).stdout);
    }).catch(e => check(`${this.label}: mtg-data builds after a save`, false, String(e.stderr || e).slice(0, 500)));
  }

  // Deck lists as mtg-data's build reads them: their name and format, if they are only a plan, and their cards.
  async read(...lists) {
    const reader = `import json, sys
from mtgdata.decks import parse_deck
decks = [parse_deck(text, '.txt')[0] for text in json.loads(sys.argv[1])]
print(json.dumps([{'name': d.name, 'format': d.format, 'plan': d.plan, 'cards': sorted([c.board, c.name, c.set_code, c.collector_number, c.finish, c.quantity]
                                                                      for c in d.cards)} for d in decks]))`;
    return JSON.parse((await python(['-c', reader, JSON.stringify(lists)], { cwd: this.dir })).stdout);
  }

  // Makes the prices old again, as if days had gone by.
  async age() {
    await this.building;
    const file = path.join(this.dir, 'data', 'cards.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/("fetched": ?")[0-9-]+/g, '$12026-01-02'));
    await python(...offlineBuildArgs(this.dir));
  }

  // Exports as mtg-data's build reads them: the cards by name, with their copies.
  async readExports(files) {
    const reader = `import json, sys
from collections import Counter
from mtgdata.parse import parse_export
out = []
for name, text in json.loads(sys.argv[1]):
    cards = Counter()
    for h in parse_export(name, text.encode('utf-8'))[0]:
        cards[h.name] += h.quantity
    out.append(cards)
print(json.dumps(out))`;
    return JSON.parse((await python(['-c', reader, JSON.stringify(files)], { cwd: this.dir })).stdout);
  }

  // A card from Scryfall as mtg-data's build keeps it.
  async trim(card) {
    const keep = "import json, sys; from mtgdata.scryfall import trim_card; print(json.dumps(trim_card(json.loads(sys.argv[1]), '')))";
    return JSON.parse((await python(['-c', keep, JSON.stringify(card)], { cwd: this.dir })).stdout);
  }

  // The formats whose banned lists mtg-data's build keeps.
  async formats() {
    return JSON.parse((await python(['-c', 'import json; from mtgdata.scryfall import FORMATS; print(json.dumps(FORMATS))'], { cwd: this.dir })).stdout);
  }

  remove() { for (const dir of [this.dir, this.tmp]) if (dir) fs.rmSync(dir, { recursive: true, force: true }); }
}

// GitHub's API for the files of mtg-data that the page reads and writes. Like GitHub's, it
// answers 401 to a token it doesn't know, 403 to a save with one that may only read, 422 to a
// new file where there is one, and 409 to a change of a file that has changed since, or when the
// branch moves during the save. For a file that is gone, its documentation doesn't say: 404 here.
// A change of several files at once goes through its Git database: new files, a tree with them, a
// commit, and the branch, which it doesn't move (422) if the commit isn't on top of it.
function github(route, data) {
  const request = route.request();
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Accept, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE' };
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  const json = (status, body) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) });
  const token = (request.headers()['authorization'] || '').replace(/^Bearer /, '');
  if (token !== READER && token !== WRITER) return json(401, { message: 'Bad credentials' });
  const url = new URL(request.url());
  const [, kind, id] = /^\/repos\/jacagi\/mtg-data\/git\/(ref|refs|commits|trees|blobs)(?:\/(.+))?$/.exec(url.pathname) || [];
  if (kind && data.dir) {
    const now = data.now(), asked = data.objects.get(id), body = JSON.parse(request.postData() || '{}'), no = () => json(404, { message: 'Not Found' });
    if (request.method() === 'GET') {
      if (kind === 'ref') return id === 'heads/master' ? json(200, { ref: 'refs/heads/master', object: { type: 'commit', sha: now.head } }) : no();
      if (!asked) return no();
      if (kind === 'commits') return json(200, { sha: id, tree: { sha: asked.tree }, parents: asked.parents?.map(sha => ({sha})) });
      if (kind === 'trees') {
        if (data.truncateTree) return json(200, { sha: id, truncated: true, tree: [] });
        return json(200, { sha: id, truncated: false, tree: [{ path: 'data', mode: '040000', type: 'tree', sha: '0' }, ...[...asked].map(([path, sha]) => ({ path, mode: '100644', type: 'blob', sha }))]
          .filter(f => url.searchParams.get('recursive') || !f.path.includes('/')) });
      }
      if ((request.headers()['accept'] || '').includes('raw')) return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': 'application/vnd.github.raw+json; charset=utf-8' }, body: asked });
      return json(200, { sha: id, encoding: 'base64', content: asked.toString('base64') });
    }
    if (token !== WRITER) return json(403, { message: 'Resource not accessible by personal access token' });
    if (request.method() === 'POST' && kind === 'blobs') return json(201, { sha: data.keep(Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8')) });
    if (request.method() === 'POST' && kind === 'trees') {
      const files = new Map(data.objects.get(body.base_tree));
      for (const f of body.tree) {
        if (f.sha === null ? !files.delete(f.path) : !Buffer.isBuffer(data.objects.get(f.sha))) return json(422, { message: 'GitRPC::BadObjectState' });
        if (f.sha !== null) files.set(f.path, f.sha);
      }
      return json(201, { sha: data.keep(files) });
    }
    if (request.method() === 'POST' && kind === 'commits') return json(201, { sha: data.keep({ tree: body.tree, parents: body.parents, message: body.message }) });
    if (request.method() !== 'PATCH' || kind !== 'refs' || id !== 'heads/master') return no();
    if (body.force) throw new Error('Unexpected forced update');
    if (data.dropPatch === 'before') { data.dropPatch = ''; return route.abort(); }
    const made = data.objects.get(body.sha);
    if (!made || !made.message || made.parents.length !== 1) return json(422, { message: 'Object does not exist' });
    if (made.parents[0] !== now.head || (data.moves && data.moves--)) return json(422, { message: 'Update is not a fast forward' });
    const next = data.objects.get(made.tree), changed = {};
    for (const path_ of new Set([...now.files.keys(), ...next.keys()])) {
      if (now.files.get(path_) === next.get(path_)) continue;
      changed[path_] = next.get(path_) || null;
      const at = path.join(data.dir, ...path_.split('/'));
      if (next.has(path_)) fs.writeFileSync(at, data.objects.get(next.get(path_))); else fs.unlinkSync(at);
    }
    data.writes.push({ method: 'COMMIT', message: made.message, changed });
    if (Object.keys(changed).some(f => /^data\/(decks|raw)\/|^data\/refresh\.txt$/.test(f))) data.workflow(); // its `paths`
    if (data.dropPatch === 'after') { data.dropPatch = ''; return route.abort(); }
    return json(200, { ref: 'refs/heads/master', object: { type: 'commit', sha: body.sha } });
  }
  const [, file] = /^\/repos\/jacagi\/mtg-data\/contents\/(.+)$/.exec(url.pathname) || [];
  if (file === 'docs/sets' && request.method() === 'GET' && url.searchParams.get('ref') === 'master')
    return json(200, [...data.albums.keys()].filter(f => f.startsWith('docs/sets/')).map(f => ({type: 'file', name: path.basename(f)})));
  const album = data.albums?.get(file);
  const [, deck] = /^data\/decks\/([^/]+)$/.exec(decodeURIComponent(file || '')) || [];
  const at = file === 'docs/collection.js' ? data.collection : file === 'data/prices.json' ? data.prices : deck && data.dir ? data.deck(deck) : '';
  if (file === 'data/prices.json') data.asked += 1;
  const now = album ? Buffer.from(JSON.stringify(album)) : at && fs.existsSync(at) ? fs.readFileSync(at) : null;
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
  const lookup = /^\/cards\/([^/]+)\/rulings$/.exec(url.pathname);
  if (lookup) {
    const card = data.cards.find(c => c.id === lookup[1]);
    const note = (comment, published_at = '2026-01-02', source = 'wotc') => ({object: 'ruling', source, comment, published_at});
    if (card?.name === 'Check A Notes') return json(200, {object: 'list', data: [
      note('Interaction one: if its target is illegal, nothing happens.', '2026-01-04'),
      note('Interaction two: pay {U} only once.', '2026-01-03'),
      note('Interaction three: <b>literal text</b>.', '2026-01-02'),
      note('An editorial annotation, not an official ruling.', '2026-01-01', 'scryfall'),
      note('Interaction one: if its target is illegal, nothing happens.', '2026-01-04'),
    ]});
    if (card?.name === 'Check C Slow') return sleep(1100).then(() => json(200, {object: 'list', data: [note('Slow ruling must not leak into another panel.')]}));
    if (card?.name === 'Check D Failure') return json(503, {object: 'error', status: 503});
    return json(200, {object: 'list', data: []});
  }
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

// One run through the page, on one screen: a look at everything; the deck editor, from making a
// deck to deleting it; or the rules, on made-up decks. They have a browser window and data of
// their own each, so they run at once.
// What the panel of every card in the collection says about its price over time, beside what the prices of each
// day say. The panel goes through them all, without their pictures.
async function checkCosts(page, label, data) {
  const { days, cards } = JSON.parse(fs.readFileSync(data.prices, 'utf8')), D = readCollection(data.collection), of = Object.fromEntries(D.cards.map(c => [c.id, c])), last = days.length - 1;
  const amount = v => '€' + v.toFixed(2), date = i => new Date(days[i]).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const expected = [], unlike = [];
  for (const c of cards.filter(c => c.copies[last])) {
    const on = c.eur.flatMap((v, i) => v ? [i] : []), first = on[0], by = Math.round((c.eur[on[on.length - 1]] - c.eur[first]) * 100) / 100, moved = on.some(i => c.eur[i] !== c.eur[first]);
    expected.push([c.name, !on.length ? '' : on.length === 1 ? `The first price is from ${date(first)}. The curve starts with the next one.` : by ? `${by > 0 ? '+' : '−'}${amount(Math.abs(by))} since ${date(first)}` : `The same ${moved ? 'as on' : 'since'} ${date(first)}`, moved].join(' | '));
    if (((of[c.card].prices || {})['eur' + (c.finish === 'nonfoil' ? '' : '_' + c.finish)] || 0) !== c.eur[last]) unlike.push(c.name);
  }
  const pictures = /^https:\/\/cards\.scryfall\.io\//;
  await page.route(pictures, route => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }));
  await page.locator('#list .tile').first().click();
  const said = await page.evaluate(async () => {
    const out = [], next = document.querySelector('#card-next');
    for (;;) {
      for (let i = 0; i < 300 && document.querySelector('#card .wait'); i++) await new Promise(done => i < 5 ? done() : setTimeout(done, 20)); // for the prices, at first
      const line = document.querySelector('#card .over .facts');
      out.push([document.querySelector('#card-name').textContent, line ? line.textContent : '', !!document.querySelector('#card .plot')].join(' | '));
      if (next.disabled) return out;
      next.click();
      // Let Chromium drain image events while visiting every card in a large collection.
      if (out.length % 25 === 0) await new Promise(done => setTimeout(done, 40));
    }
  });
  await page.click('#card-close', { timeout: 60000 });
  await page.waitForTimeout(400);
  await page.unroute(pictures);
  const missing = expected.filter(e => !said.includes(e)), extra = said.filter(e => !expected.includes(e));
  check(`${label}: every card's panel says how its price changed, as the prices of each day do`, said.length === expected.length && !missing.length && !extra.length, { said: said.length, expected: expected.length, missing: missing.slice(0, 5), extra: extra.slice(0, 5) });
  check(`${label}: and their last prices are those of the collection`, !unlike.length, unlike.slice(0, 5));
}

// Register first so only requests missed by the local handlers reach this guard.
// Do not put request URLs, headers or bodies into failures.
async function isolate(ctx, unexpected) {
  await ctx.route('**/*', route => {
    unexpected();
    return route.abort('blockedbyclient');
  });
  await ctx.routeWebSocket('**/*', socket => {
    unexpected();
    socket.close();
  });
}

async function checkIsolation(browser) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  let blocked = 0;
  await isolate(ctx, () => blocked++);
  const page = await ctx.newPage();
  const stopped = await page.goto('https://unhandled.invalid/').then(() => false, () => true);
  await ctx.close();
  check('isolation: an unhandled request reaches the guard and fails', stopped && blocked === 1);
}

async function run(browser, label, options, part) {
  const made = part ? PARTS[part].made?.() : synthetic ? sampleCollection() : null;
  const data = new Data(label, made, part && PARTS[part].exports);
  if (synthetic && !part) data.prices = undefined; // no daily file for this two-card sample
  const deckCount = (readCollection(data.collection).decks || []).length;
  // The expected dates, prices and percentages below use US English.
  const ctx = await browser.newContext({ ...options, ...(synthetic && {serviceWorkers: 'block'}), locale: 'en-US', deviceScaleFactor: 1, permissions: ['clipboard-read', 'clipboard-write'] });
  let unexpected = 0;
  if (synthetic) await isolate(ctx, () => unexpected++);
  if (synthetic || part === 'sets' || part === 'want' || part === 'builder' || part === 'batch') {
    data.traffic = [];
    ctx.on('request', r => { if (r.method() !== 'OPTIONS') data.traffic.push(r); });
    await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await ctx.route(/^https:\/\/(cards|svgs)\.scryfall\.io\//, r => r.fulfill({
      contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="488" height="680"><rect width="488" height="680" fill="#2f7d50"/></svg>',
    }));
  }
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

  if (synthetic) await ctx.route('**/*', route => {
    const req = route.request();
    if (req.headers().authorization && new URL(req.url()).origin !== 'https://api.github.com') {
      unexpected++;
      return route.abort('blockedbyclient');
    }
    return route.fallback();
  });

  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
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
    if (synthetic) check(label + ': only mocked destinations and credentials', unexpected === 0, unexpected);
    await data.building;
    data.remove();
  };

  // What to check once the page is open. If it stops halfway, such as at a button that isn't there, that
  // is a failure too, and the other checks still say how they went.
  const steps = async () => {
    // The token form, then the collection.
    await page.goto('https://jacagi.github.io/mtg/');
    await page.waitForSelector('#unlock:not([hidden])', { timeout: 15000 }).catch(() => {});
    check(`${label}: without a token, only the token form shows`, await page.isVisible('#unlock') && !(await page.isVisible('#menu-toggle')) && !(await page.isVisible('#tabs')));
    await shot('01-token');
    await page.fill('#token', READER);
    await page.press('#token', 'Enter');
    const loaded = await page.waitForSelector('#list .tile', { timeout: 20000 }).then(() => true, () => false);
    check(`${label}: with the token, the collection shows`, loaded && await page.isVisible('#menu-toggle[aria-expanded=false]') && !(await page.isVisible('#tabs')));
    if (loaded && part) {
      if (!['legendary', 'update', 'batch', 'value', 'moves', 'price', 'rulings', 'sets', 'want'].includes(part)) await navigate(page, 'decks');
      return PARTS[part].check(page, label, data, { shot, wide, hash });
    }
    check(`${label}: the collection fits the screen`, !(await wide()));
    await shot('02-collection');

    if (loaded) {
      const toggle = page.locator('#menu-toggle');
      const closed = async () => await toggle.getAttribute('aria-expanded') === 'false' && !await page.isVisible('#tabs');
      await toggle.press('Enter');
      await page.keyboard.press('Tab');
      check(label + ': keyboard opens navigation and reaches the current section',
        await toggle.getAttribute('aria-expanded') === 'true' && await page.isVisible('#tab-collection[aria-current=page]:focus'));
      await page.keyboard.press('Escape');
      check(label + ': Escape returns focus to Menu', await closed() && await page.isVisible('#menu-toggle:focus'));
      await toggle.press('Space');
      await page.keyboard.press('Shift+Tab');
      check(label + ': focus can leave the menu', await closed() && await page.isVisible('#cur-USD:focus'));
      await toggle.click();
      await shot('menu');
      await page.mouse.click(8, 110);
      check(label + ': outside tap dismisses without navigating', await closed() && await hash() === '');
      await navigate(page, 'collection');
      check(label + ': reselecting Collection closes Menu', await closed() && await page.isVisible('#menu-toggle:focus'));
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
      if (data.prices) await checkCosts(page, label, data);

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

      // What it was worth: the build adds up the last day as the page does the cards.
      const days = readCollection(data.collection).value || [], said = {};
      for (const currency of ['USD', 'EUR']) {
        await page.click(`#cur-${currency}`);
        said[currency] = +(await page.locator('#headline').innerText()).split(/worth about/i)[1].replace(/\D/g, '');
      }
      check(`${label}: the last day is worth what the headline says, in euros and in dollars`, days.length > 0
        && Object.entries(said).every(([currency, worth]) => Math.abs(days[days.length - 1][currency.toLowerCase()] - worth) < .51), { said, last: days[days.length - 1] });
      if (days.length > 1) {
        await page.click('#trend');
        await page.waitForSelector('.plot path', { timeout: 5000 }).catch(() => {});
        check(`${label}: the line under the headline opens the value over time`, (await hash()) === '#value' && await page.isVisible('.plot path') && !(await wide()));
        await shot('26-value-here');
        if (data.prices) {
          const sums = [], amount = t => +t.replace('−', '-').replace(/[^\d.-]/g, '');
          for (const currency of ['USD', 'EUR']) {
            await page.click(`#cur-${currency}`);
            for (let i = 0; i < Math.max(1, await page.locator('.worth .seg button').count()); i++) {
              if (await page.locator('.worth .seg').count()) await page.locator('.worth .seg button').nth(i).click();
              await page.waitForFunction(() => document.querySelector('.moves .cols') || /No price changed/.test((document.querySelector('.moves') || {}).textContent), null, { timeout: 10000 }).catch(() => {});
              const made = (await page.locator('.moves h3 b').allTextContents()).map(amount).reduce((n, v) => n + v, 0);
              sums.push([currency, i, made.toFixed(2), amount(await page.locator('.worth .figures > div:nth-child(3) dd').textContent()).toFixed(2), await page.locator('.moves li').count()]);
            }
          }
          check(`${label}: the prices of the cards add up to what the build says came from prices, in each period`, sums.every(([, , cards, all]) => +cards === +all) && sums.some(s => s[4] > 0) && !(await wide()), sums);
        }
        await page.click('#results .back');
      }

      // The decks.
      await navigate(page, 'decks');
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
      await navigate(page, 'collection');
      await page.waitForTimeout(500);
      check(`${label}: the Collection tab shows the collection again`,
        (await hash()) === '' && (await page.locator('#list .tile').count()) > 0);
    }
  };
  await steps().catch(e => check(`${label}: the check gets to its end`, false, String(e.stack || e).replace(/\x1b\[\d+m/g, '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 5).join(' ')));
  await finish();
}

// Imports a list on the Decks tab, as text or as a file, and reads what the editor makes of it.
async function readBack(page, { text, file, how }) {
  const until = (test, arg, timeout = 15000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  if ((await page.evaluate(() => location.hash)) !== '#decks') await navigate(page, 'decks');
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
  check(`${label}: and mtg-data's build reads such a list as the same cards`, meant.cards.length === 3 && JSON.stringify(meant) === JSON.stringify(understood), { meant, understood });

  // A list doesn't take the place of an unsaved deck without asking.
  const button = name => page.getByRole('button', { name }).click();
  await page.click('#results a[href="#decks/new"]');
  await page.fill('#ed-name', 'Not saved yet');
  await navigate(page, 'decks');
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
  const odd = ['About', 'Name Odd deck (2):', 'format:  Modern', 'PLAN: Yes', '', '4x Check Card One', '1 Check Card Two (TST) 12a *F*', '2X Check Card Two (tst) 12A *F*', '1 Check Card (With Brackets)',
    '10  Check   Card Three #Ramp', '0 Check Card Zero', 'Commander:', '1 Check Card Four *E* ^Have,#37d67a^', 'Creatures (3)', '1 Check Card Five // Its Other Side (TST)',
    '1 Check Card Six [Maybeboard{noDeck}{noPrice}]', '1 Check Card Seven *CMDR*', 'SIDEBOARD (2)', '1 Check Card Eight', '// Tokens', '1 Check Card Nine *Foo*', '# Considering', '3 Check Card Ten', ''].join('\n');
  await page.click('#results a[href="#decks/new"]');
  await button('As a list');
  await page.fill('#ed-text', odd);
  await button('Pick cards');
  await until(() => document.querySelectorAll('#results .erow').length > 0 && !/Looking it up/.test(document.getElementById('results').textContent));
  const [oddName, oddFormat, oddPlan] = [await page.inputValue('#ed-name'), await page.inputValue('#ed-format'), await page.isChecked('#ed-plan')];
  check(`${label}: a pasted list can name the deck and its format, and say that it is only a plan`, oddName === 'Odd deck (2):' && oddFormat === 'modern' && oddPlan, { oddName, oddFormat, oddPlan });
  await button('As a list');
  const [meant, understood] = await data.read(odd, await page.inputValue('#ed-text'));
  check(`${label}: the page reads a deck list as mtg-data's build does`, meant.cards.length === 11 && JSON.stringify(meant.cards) === JSON.stringify(understood.cards)
    && meant.name === oddName && meant.format === 'Modern' && meant.plan === oddPlan, { meant, understood });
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
  check(`${label}: Enter adds as many copies as typed, and says so, with the rule it breaks`, (await row(first.name).locator('.q').innerText().catch(() => '')) === '4'
    && (await text('.addrow + .hint')) === `Added 4 ${first.name} to the main deck. More than one copy.`, await text('.addrow + .hint'));
  // Escape during debounce. Then replace a query while its answer is in flight.
  const queries = [];
  const track = req => {
    const url = new URL(req.url());
    if (url.pathname === '/cards/autocomplete') queries.push(url.searchParams.get('q'));
  };
  page.on('request', track);
  await page.locator('#ed-q').evaluate(q => {
    q.value = 'cancelthis';
    q.dispatchEvent(new Event('input'));
    q.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
  });
  await page.waitForTimeout(350);
  check(`${label}: Escape cancels a pending search before dispatch`, !queries.includes('cancelthis'));
  const slow = 'https://api.scryfall.com/cards/autocomplete?q=slowquery';
  let release;
  const heldReply = new Promise(resolve => { release = resolve; });
  await page.route(slow, async route => {
    await heldReply;
    await route.fulfill({headers: {'Access-Control-Allow-Origin': '*'}, json: {data: ['Obsolete result']}});
  }, {times: 1});
  const started = page.waitForRequest(slow);
  await page.fill('#ed-q', 'slowquery');
  await started;
  await page.fill('#ed-q', first.name);
  release();
  await offered(first.name);
  await page.waitForTimeout(350);
  check(`${label}: a late reply cannot replace or extend the next search`,
    (await text('#ed-options .opt:first-child')).startsWith(first.name)
    && !(await text('#ed-options')).includes('Obsolete result'));
  page.off('request', track);
  await page.fill('#ed-q', 'testing go');
  check(`${label}: the search offers Scryfall's cards too`, await offered(GOLEM.name));
  await page.locator('#ed-options .opt', { hasText: GOLEM.name }).click();
  await listed(GOLEM.name);
  check(`${label}: a card that isn't in the collection says so`, /Not in your collection/.test(await row(GOLEM.name).innerText().catch(() => '')));
  const [drafted, trimmed] = [await page.evaluate(name => JSON.parse(localStorage.getItem('mtg-collection.draft.new')).rows.map(r => r.card).find(c => c.name === name), GOLEM.name), await data.trim(asScryfall(GOLEM))];
  const unlike = Object.keys({ ...trimmed, ...drafted }).filter(k => !['lang', 'fetched', 'cat'].includes(k) && JSON.stringify(drafted[k]) !== JSON.stringify(trimmed[k]));
  check(`${label}: the page keeps a card from Scryfall as mtg-data's build does`, !!drafted.produced_mana && !unlike.length, { unlike, drafted, trimmed });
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
  check(`${label}: the editor counts the deck, towards the 100 cards of Commander`, sum.startsWith('5 of 100 cards') && sum.includes(`${sideboard.length} in the sideboard`)
    && /\d+ not in your collection/.test(sum) && /No commander yet/.test(sum) && /Not legal in Commander/.test(sum), sum);
  check(`${label}: a card that the format bans says so`, /Banned in Commander/.test(await row(GOLEM.name).innerText()));
  const formats = await page.locator('#ed-format option').evaluateAll(all => all.map(o => o.value)), kept = await data.formats();
  check(`${label}: mtg-data's build keeps the banned lists of the page's formats`, JSON.stringify([...formats].sort()) === JSON.stringify([...kept, 'casual'].sort()), { formats, kept });
  await page.selectOption('#ed-format', 'casual');
  const casual = await text('#results');
  check(`${label}: Casual has no rules`, (await text('.esum')).startsWith('5 cards') && !/More than one copy|Banned|legal|commander yet/i.test(casual), await text('.esum'));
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
  await page.check('#ed-plan');
  await page.reload();
  await until(() => !!document.getElementById('ed-name'));
  check(`${label}: after loading the page again, the unsaved deck is still there`, (await page.inputValue('#ed-name')) === 'Check deck'
    && (await page.inputValue('#ed-format')) === 'casual' && await page.isChecked('#ed-plan') && (await count()) === deckRows && /Your unsaved changes from .* are back/.test(await text('#results')));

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
    && data.writes[0].text === `About\nName Check deck\nFormat Casual\nPlan yes\n\n${list}`, data.writes);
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
  const planned = await page.locator('#results a.deck').evaluateAll(all => all.filter(a => a.querySelector('.tag')).map(a => a.querySelector('h2').textContent));
  await page.locator('#results a.deck').filter({ has: page.locator('h2', { hasText: 'Check deck' }) }).click();
  await until(() => location.hash === '#decks/check-deck');
  check(`${label}: a deck that is only a plan is one after mtg-data's build too`, JSON.stringify(planned) === '["Check deck"]' && /Only a plan/.test(await text('#deckhero')), planned);

  // Changing it, while somebody else does too.
  await page.getByRole('link', { name: 'Edit deck' }).click();
  await until(() => !!document.getElementById('ed-name'));
  check(`${label}: Edit deck opens the deck as it was saved`, (await hash()) === '#decks/check-deck/edit' && (await page.inputValue('#ed-name')) === 'Check deck'
    && (await page.inputValue('#ed-format')) === 'casual' && await page.isChecked('#ed-plan') && (await count()) === deckRows && !/unsaved changes/.test(await text('#results')));
  await page.fill('#ed-name', 'Check deck: renamed');
  await page.uncheck('#ed-plan');
  await page.selectOption('#ed-format', 'modern');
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
    && data.writes[1].text.startsWith(`About\nName Check deck: renamed\nFormat Modern\n\nCommander\n1 ${GOLEM.name}\n\nDeck\n4 ${first.name}\n`), data.writes[1]);
  check(`${label}: and says what its new format still needs`, /Modern, 55 cards short/.test(await text('#deckhero')) || /Not legal in Modern/.test(await text('#breaks')), await text('#deckhero'));
  check(`${label}: and is no longer a plan`, !/plan/i.test(await text('#deckhero')), await text('#deckhero'));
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
  await navigate(page, 'collection');
  const told = () => until(() => /“Check deck: renamed” is deleted/.test((document.getElementById('saving') || {}).textContent), null, 60000);
  check(`${label}: once mtg-data is built, the page doesn't load again while something else shows`, await told() && (await hash()) === '', `${await hash()} ${await text('#saving')}`);
  await button('Show it');
  check(`${label}: a deleted deck is gone from the page`, await until(() => location.hash === '#decks' && !!document.querySelector('#results a.deck')) && await told()
    && !(await text('#results')).includes('Check deck') && !fs.existsSync(data.deck(FILE)), `${await hash()} ${await text('#saving')}`);
  check(`${label}: each save is a commit with a message of its own`, JSON.stringify(data.writes.map(w => w.message))
    === JSON.stringify(['Add the deck Check deck', 'Change the deck Check deck: renamed', 'Delete the deck Check deck: renamed']), data.writes.map(w => w.message));
  await shot('15-decks');
}

// What the page says of decks that keep or break the rules of their format, on the decks, on each
// deck and in the editor.
async function checkRules(page, label, data, { shot, wide, hash }) {
  const until = (test, arg, timeout = 5000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  const text = selector => page.locator(selector).innerText().catch(() => '');
  await until(() => !!document.querySelector('#results a.deck'));
  const said = await page.locator('#results a.deck').evaluateAll(all => all.map(a => ((a.querySelector('.verdict') || {}).textContent || '')));
  await shot('16-rules');
  for (const [i, [name, , , verdict, ...reasons]] of RULE_DECKS.entries()) {
    const shown = await page.evaluate(async i => {
      location.hash = `#decks/rules-${i}`;
      await new Promise(done => addEventListener('hashchange', done, { once: true }));
      const breaks = document.getElementById('breaks'), line = document.querySelector('#deckhero .verdict');
      return { line: line ? line.textContent : '', title: breaks.hidden ? '' : breaks.querySelector('h2').textContent, reasons: breaks.hidden ? [] : [...breaks.querySelectorAll('li')].map(li => li.textContent) };
    }, i);
    const ok = said[i] === verdict && JSON.stringify(shown.reasons) === JSON.stringify(reasons)
      && (reasons.length ? shown.title === verdict && shown.line.startsWith(verdict.replace('Not legal in ', '')) : shown.line === verdict);
    check(`${label}: rules: ${name}`, ok, { said: said[i], shown, meant: [verdict, ...reasons] });
  }

  // On a deck: its cards that break a rule open from there. In the editor: they are marked.
  const broken = RULE_DECKS.findIndex(d => d[0].startsWith('other colors'));
  await page.evaluate(i => { location.hash = `#decks/rules-${i}`; }, broken);
  await until(() => !document.getElementById('breaks').hidden);
  check(`${label}: the reasons fit the screen`, !(await wide()));
  await shot('17-breaks');
  await page.locator('#breaks a', { hasText: 'Check Fire' }).click();
  check(`${label}: a card that breaks a rule opens from the reason`, await page.isVisible('dialog#card[open]') && (await text('#card-name')).toLowerCase() === 'check fire');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.getByRole('link', { name: 'Edit deck' }).click();
  await until(() => !!document.querySelector('#results .erow'));
  const marks = () => page.locator('#results .erow').evaluateAll(all => all.map(r => [r.querySelector('b').textContent, [...r.querySelectorAll('.about-it .none')].map(n => n.textContent).filter(t => !/collection|^You have/.test(t)).join()]).filter(([, m]) => m));
  const meant = { 'Check Fire': "Outside the commander's colors", 'Check Island': "Outside the commander's colors", 'Check Relic': 'Banned in Commander', 'Check Spell': "Outside the commander's colors" };
  const marked = Object.fromEntries(await marks());
  check(`${label}: the editor marks each card with the rule it breaks`, JSON.stringify(Object.entries(marked).sort()) === JSON.stringify(Object.entries(meant)), marked);
  const folded = !(await page.isVisible('.why li'));
  if (folded) await page.click('.why summary');
  check(`${label}: and sums the reasons up, folded on a phone`, folded === label.startsWith('phone') && /Banned in Commander: Check Relic/.test(await text('.why')), await text('.esum'));
  await shot('18-editor');
  await page.fill('#ed-q', 'check');
  await until(() => document.querySelectorAll('#ed-options .opt').length > 5);
  const offered = await page.locator('#ed-options .opt').evaluateAll(all => all.map(o => [o.querySelector('.on').textContent, o.querySelector('.about-it').textContent]));
  const about = name => (offered.find(([n]) => n === name) || [])[1] || '';
  const firstOut = offered.findIndex(([, a]) => /Outside|Banned/.test(a));
  check(`${label}: the search says which cards don't fit, and offers them last`, /Outside the commander.s colors/.test(about('Check Aura')) && !/Outside|Banned/.test(about('Check Soldier'))
    && /91 in this deck/.test(about('Check Forest')) && firstOut > 0 && offered.slice(firstOut).every(([, a]) => /Outside|Banned|Not in your/.test(a)), offered);
  await page.fill('#ed-q', 'check trick');
  await until(() => (document.querySelector('#ed-options .opt .on') || {}).textContent === 'Check Trick');
  await page.press('#ed-q', 'Enter');
  check(`${label}: adding a card says the rule it breaks, after the deck that needs it too`, await until(() => document.querySelector('.addrow + .hint').textContent
    === "Added Check Trick to the main deck. a Rulebreaker for one more color needs it too. Outside the commander's colors."), await text('.addrow + .hint'));
  await page.selectOption('#ed-format', 'vintage');
  check(`${label}: another format has other rules`, !(await marks()).length && /Legal in Vintage/.test(await text('.esum')), await text('.esum'));
  await page.locator('.addrow select').selectOption('commander');
  await page.selectOption('#ed-format', 'commander');
  await page.fill('#ed-q', 'check soldier');
  await until(() => (document.querySelector('#ed-options .opt .on') || {}).textContent === 'Check Soldier');
  check(`${label}: the search says who can't be a commander`, /Can't be a commander/.test(await text('#ed-options .opt:first-child')), await text('#ed-options .opt:first-child'));
  await page.press('#ed-q', 'Escape');
  await page.press('#ed-q', 'Escape');
  await page.getByRole('button', { name: 'As a list' }).click();
  check(`${label}: the rules hold for the deck as a list too`, /101 of 100 cards/.test(await text('.esum')) && /Not legal in Commander/.test(await text('.esum')), await text('.esum'));
  await page.fill('#ed-text', 'About\nFormat Pauper\n\n60 Check Forest\n');
  check(`${label}: a list that names a format sets it`, (await page.inputValue('#ed-format')) === 'pauper' && /Legal in Pauper/.test(await text('.esum')), await text('.esum'));
  check(`${label}: the editor fits the screen`, !(await wide()) && (await hash()) === `#decks/rules-${broken}/edit`);
}

// A deck's statistics: the numbers, the cards behind them, and how they follow the editor.
async function checkMana(page, label, data, { shot, wide, hash }) {
  const until = (test, arg, timeout = 5000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  const text = selector => page.locator(selector).innerText().catch(() => '');
  const phone = label.startsWith('phone');
  const go = to => page.evaluate(async to => {
    location.hash = to;
    await new Promise(done => addEventListener('hashchange', done, { once: true }));
  }, to);
  // What the charts in a part of the page say. A line above them has the main figures; the bars' lengths are shares.
  const said = where => page.evaluate(where => {
    const box = document.querySelector(where), of = (selector, get) => [...box.querySelectorAll(selector)].map(get), wide = x => x.getBoundingClientRect().width;
    return box && {
      about: of('summary .about-it', x => x.textContent.replace(/\s+/g, ' ').trim()).join(), curve: of('.curve li', li => +li.querySelector('b').textContent), colors: of('.charted ul:not(.curve) .sr', x => x.textContent),
      shares: of('.charted ul:not(.curve) li', li => [...li.querySelectorAll('.amount b')].map(b => b.textContent.replace(/\D/g, '')).join('/')),
      bars: of('.charted ul:not(.curve) .pair', p => [...p.children].map(i => Math.round(100 * wide(i) / wide(p))).join('/')),
      tall: of('.curve i', i => i.getBoundingClientRect().height),
    };
  }, where);

  await until(() => !!document.querySelector('#results a.deck'));
  await go('#decks/mana-0');
  const open = () => page.isVisible('#stats .curve');
  check(`${label}: a deck's statistics show, folded under their main figures on a phone`, (await open()) !== phone && /Average mana value 2.41/.test(await text('#stats summary')), await text('#stats'));
  await page.click('#stats summary');
  await page.reload();
  await until(() => !!document.querySelector('#stats summary'));
  check(`${label}: they stay as they were left`, (await open()) === phone);
  if (!phone) await page.click('#stats summary');
  for (const [i, [name, , about = '', curve = [], colors = []]] of MANA_DECKS.entries()) {
    if (i) await go(`#decks/mana-${i}`);
    const says = await said('#stats'), most = Math.max(...curve);
    const ok = about ? says.about === about && JSON.stringify([says.curve, says.colors]) === JSON.stringify([curve, colors]) && JSON.stringify(says.shares) === JSON.stringify(says.bars)
      && says.tall.every((h, n) => Math.abs(h / Math.max(...says.tall) - curve[n] / most) < .02) : !(await page.isVisible('#stats'));
    check(`${label}: statistics: ${name}`, ok && (!about || colors.length > 0 || /No card here costs colored mana/.test(await text('#stats'))), { says, meant: { about, curve, colors } });
  }
  for (const [i, [name, , , range, decks = '']] of LAND_DECKS.entries()) {
    await go(`#decks/mana-${MANA_DECKS.length + i}`);
    const { about } = await said('#stats'), hint = page.locator('#stats .usual'), edh = decks.startsWith('Commander'), url = `https://${edh ? 'playgroup.gg/' : 'www.tcgplayer.com/content/article/How-Many-Lands-'}`;
    check(`${label}: usual lands: ${name}`, !decks ? / lands? ·| lands?$/.test(about) && !(await hint.count()) : new RegExp(` lands? \\(usually ${range}\\)`).test(about)
      && (await hint.textContent()) === `Most ${decks}. Source: ${edh ? 'Playgroup.gg, 2026' : 'Frank Karsten, 2022'}` && (await hint.locator('a[target=_blank][rel=noopener]').getAttribute('href')).startsWith(url), { about, hint: await hint.allTextContents() });
  }
  await go('#decks/mana-0');
  check(`${label}: the bars of the colors are their shares`, JSON.stringify((await said('#stats')).shares) === '["45/67","27/38","45/33","9/24"]', await said('#stats'));
  check(`${label}: the statistics fit the screen`, !(await wide()));
  await shot('19-statistics');

  // A bar or a color shows only its cards, as pictures and as a list; pressed again, every card.
  const names = () => page.locator('#results .dsec li a').evaluateAll(all => all.map(a => (a.getAttribute('aria-label') || a.textContent)
    .replace(/^\d+ |, (missing|you have .*)$/g, '').replace('Check ', '')).sort().join(', '));
  const every = await names(), pressed = () => page.locator('#stats [aria-pressed=true]').evaluateAll(all => all.map(b => b.dataset.pick).join());
  await page.click('[data-pick=v1]');
  check(`${label}: a bar of the curve shows only its cards, and says so`, (await names()) === 'Elf, Rite' && (await pressed()) === 'v1'
    && (await text('#count')) === '7 cards with mana value 1, 3 of them creatures. Show every card', { names: await names(), count: await text('#count') });
  check(`${label}: and they come into view`, await until(() => document.getElementById('bar').getBoundingClientRect().bottom < innerHeight));
  await page.click('#view-table');
  check(`${label}: as a list too`, (await names()) === 'Elf, Rite' && (await pressed()) === 'v1', await names());
  await page.click('[data-pick=B]');
  check(`${label}: a color shows the cards that need it, and those that make it`, (await names()) === 'Barrens, Chief, Field, Half // Check Other Half, Horizon, Passage, Rite, Swamp, Wilds'
    && (await pressed()) === 'B' && (await text('#count')).startsWith('Black: 6 of the 22 mana symbols'), { names: await names(), count: await text('#count') });
  await page.click('#view-grid');
  await page.getByRole('button', { name: 'Show every card' }).click();
  check(`${label}: Show every card does, and leaves the focus on the chart`, (await names()) === every && !(await pressed()) && await page.evaluate(() => document.activeElement.dataset.pick === 'B'));
  await page.click('[data-pick=v3]');
  check(`${label}: a bar of creatures alone says so`, (await names()) === 'Cat' && (await text('#count')).startsWith('3 creatures with mana value 3.'), await text('#count'));
  await page.click('[data-pick=v3]');
  check(`${label}: a bar pressed again shows every card`, (await names()) === every && !(await pressed()));
  await page.click('[data-pick=v3]');
  await go('#decks/mana-1');
  await go('#decks/mana-0');
  check(`${label}: another deck starts with every card`, (await names()) === every && !(await pressed()));

  // The editor's charts, beside the cards or in a box above them, follow each change.
  await page.getByRole('link', { name: 'Edit deck' }).click();
  await until(() => !!document.querySelector('#results .erow'));
  const [here, there] = phone ? ['.echarts', '.aside'] : ['.aside', '.echarts'];
  const first = await said(here);
  check(`${label}: the editor shows the statistics too`, await page.isVisible(`${here} .curve`) && !(await page.isVisible(`${there} .curve`)) && !(await page.locator('#results [data-pick]').count())
    && JSON.stringify([first.curve, first.colors]) === JSON.stringify(MANA_DECKS[0].slice(3)) && /Average mana value 2.41/.test(await text(here)), first);
  await page.locator('#results .erow').filter({ has: page.getByText('Check Elf', { exact: true }) }).locator('[data-act=more]').click();
  const then = await said(here);
  check(`${label}: and they follow a change`, then.curve[1] === 8 && then.colors[2].startsWith('Green: 11 of the 23') && /Average mana value 2.33/.test(await text(here)), then);
  const usual = () => phone ? text(`${here} summary`) : text(`${here} .usual`);
  check(`${label}: the editor says how many lands are usual`, phone ? /21 lands \(usually 34 to 37\)/.test(await usual()) : (await usual()) === 'Usually 34 to 37 lands (Playgroup.gg)', await usual());
  await page.selectOption('#ed-format', 'standard');
  check(`${label}: and that follows the format`, phone ? /21 lands \(usually 24 to 27\)/.test(await usual()) : (await usual()) === 'Usually 24 to 27 lands (Frank Karsten)', await usual());
  await page.selectOption('#ed-format', 'commander');
  check(`${label}: Save stays in sight`, await page.evaluate(() => document.querySelector('.aside .btn.primary').getBoundingClientRect().bottom <= innerHeight));
  check(`${label}: the editor with them fits the screen`, !(await wide()) && (await hash()) === '#decks/mana-0/edit');
  await shot('20-statistics-editor');
  await page.getByRole('button', { name: 'As a list' }).click();
  check(`${label}: the deck as a list goes without them`, !(await page.locator('#results .curve').count()));
}

// What the editor suggests from the collection, and adding it: for decks with a commander, and a commander
// for those without one.
// No live data. A plan, an active sideboard, two languages, a foil and
// unconfirmed copies compete for the same playable cards.
const builderCollection = () => {
  const D = ideasCollection(), find = name => D.cards.find(c => c.name === 'Check ' + name);
  D.decks = ['Workshop', 'Active', 'Plan'].map((name, i) => ({
    id: 'work-' + i, name, file: name + '.txt', sha: 'test', format: 'Modern', plan: i === 2,
  }));
  const row = (i, name, qty, board = 'main') => ({ deck: D.decks[i].id, card: find(name).id, board, qty });
  D.deckCards = [row(0, 'Abbot', 1), row(0, 'Nurse', 1), row(0, 'Nurse', 2, 'sideboard'),
    row(0, 'Dream', 3, 'maybeboard'), row(0, 'Ring', 4, 'tokens'), row(1, 'Nurse', 1),
    row(1, 'Lion', 1, 'sideboard'), row(2, 'Balm', 3)];
  const lot = name => D.items.find(i => i.card === find(name).id);
  lot('Nurse').qty = 2;
  lot('Nurse').unverified = 1;
  lot('Cat').unverified = 1;
  lot('Balm').unverified = 1;
  for (const name of ['Nurse', 'Balm']) {
    const c = { ...find(name), id: 'other-' + name, lang: 'es', set: 'alt', collector_number: '5' + (name === 'Balm' ? 'a' : '') };
    D.cards.push(c);
    D.items.push({ card: c.id, qty: 1, lang: 'es', finish: 'foil' });
  }
  const garden = find('Garden');
  D.cards.push({ ...garden, id: 'spare-garden', set: 'alt', collector_number: '9' });
  D.items.push({ card: 'spare-garden', qty: 1, lang: 'en', finish: 'nonfoil' });
  D.deckCards.push({ ...row(1, 'Garden', 1), printing: true });
  find('Bolt').legalities.modern = 'banned';
  return D;
};
async function checkBuilder(page, label, data, { shot, wide }) {
  const test = (msg, result) => check(label + ': ' + msg, result);
  await page.evaluate(() => { location.hash = '#decks/work-0/edit'; });
  const stock = page.locator('#deck-stock'), summary = stock.locator('summary');
  const idea = name => page.locator('.idea').filter({ has: page.getByRole('button', { name: 'Check ' + name, exact: true }) });
  await summary.click();
  test('main and sideboard pooled once, active deck only', /1 missing.*1 shared/.test(await summary.innerText()));
  const nurse = stock.locator('li').filter({ hasText: 'Check Nurse' });
  test('two confirmed versions, separate shortfall and reservation', /Missing × 1.*Shared × 1.*Active.*English.*Spanish.*Foil/s.test(await nurse.innerText()));
  test('no tokens or maybeboard', !(await stock.locator('li').filter({ hasText: /Dream|Ring/ }).count()));
  const D = builderCollection(), id = D.cards.find(c => c.name === 'Check Nurse').id;
  data.albums = new Map([['docs/set-prices.json', { version: 1, date: '2026-01-02', cards: [[id, null, null, 123]] }]]);
  await stock.locator('button').click();
  test('exact product link only', (await nurse.locator('a').getAttribute('href')) === 'https://www.cardmarket.com/en/Magic/Products?idProduct=123');
  await page.selectOption('#deck-core', { label: 'Check Abbot' });
  test('Modern excludes banned, unconfirmed and already included', !(await idea('Bolt').count()) && !(await idea('Cat').count()) && !(await idea('Nurse').count()));
  test('matching rule and correct confirmed printing', /Life gain.*1 free.*ALT 5a.*Spanish.*Foil/s.test(await idea('Balm').innerText()));
  test('prefer the spare version of an explicitly reserved card', await idea('Garden').count() === 1 && /1 free.*ALT 9/.test(await idea('Garden').innerText()));
  test('summary counts sideboard shortages', /1 not in your collection/.test(await page.innerText('.esum')));
  test('occupied by another sideboard', /0 free/.test(await idea('Lion').innerText()));
  await page.check('#deck-free');
  test('free filter excludes occupied, plans do not reserve', !(await idea('Lion').count()) && await idea('Balm').count() === 1);
  await page.selectOption('#ed-format', 'standard');
  test('format switch recalculates candidate legality', await idea('Bolt').count() === 1);
  for (const width of page.viewportSize().width === 390 ? [320, 375, 390] : [1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator('#deck-core').scrollIntoViewIfNeeded();
    test('helper fits at ' + width, !(await wide()) && await stock.evaluate(n => n.scrollWidth <= n.clientWidth + 1));
    await shot('builder-' + width);
  }
  await idea('Balm').locator('.plus').click();
  test('one explicit add removes the suggestion', !(await idea('Balm').count()) && await page.locator('.erow').filter({ hasText: 'Check Balm' }).count() === 1);
  await idea('Garden').locator('.plus').click();
  const garden = stock.locator('li').filter({ hasText: 'Check Garden' });
  test('spare printing leaves the active deck its requested copy',
    /1 free before this deck/.test(await garden.innerText()) && /1 missing.*1 shared/.test(await summary.innerText()));
  await page.uncheck('#deck-free');
  await idea('Lion').locator('.plus').click();
  const lion = stock.locator('li').filter({ hasText: 'Check Lion' });
  test('adding a reserved copy increases sharing without increasing the shortage',
    /1 missing.*2 shared/.test(await summary.innerText()) && /Shared × 1.*Active.*0 free/s.test(await lion.innerText()));
  test('shortages precede shared rows, then available cards',
    (await stock.locator('li b').allTextContents()).slice(0, 2).join() === 'Check Nurse,Check Lion');
  await page.getByRole('button', { name: 'As a list', exact: true }).click();
  const list = await page.inputValue('#ed-text');
  test('the draft uses the suggested spare printing', list.includes('1 Check Garden (ALT) 9'));
  test('actual foil printing in reviewable draft and original rows preserved', list.includes('1 Check Balm (ALT) 5a *F*') && list.includes('2 Check Nurse') && list.includes('3 Check Dream'));
  test('no automatic writes, marketplace, Wantlist or external recommendation requests', data.traffic.every(r => r.method() === 'GET' && !/api.scryfall.com|cardmarket.com|edhrec.com|wantlist.json/.test(r.url())));
}

async function checkIdeas(page, label, data, { shot, wide, hash }) {
  const until = (test, arg, timeout = 5000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  const text = selector => page.locator(selector).first().innerText().then(t => t.replace(/\s+/g, ' ').trim(), () => '');
  const phone = label.startsWith('phone'), few = phone ? 5 : 8, asked = [];
  page.on('request', r => /edhrec/.test(r.url()) && asked.push(r.url()));
  const go = async to => {
    await page.evaluate(async to => {
      location.hash = to;
      await new Promise(done => addEventListener('hashchange', done, { once: true }));
    }, to);
    await until(() => !!document.querySelector('#ed-name'));
  };
  const rows = () => page.locator('.idea').evaluateAll(all => all.map(li => [li.querySelector('b').textContent, li.querySelector('.about-it').textContent.replace(/\s+/g, ' ').trim()]));
  const title = async () => (await page.isVisible('.ideas')) ? `${await text('.ideas h2')}: ${await text('.ideas summary .about-it')}` : '';
  const focus = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent);
  const inDeck = () => page.locator('#results .erow b').evaluateAll(all => all.map(b => b.textContent));
  const show = name => page.locator('.ideas').getByRole('button', { name, exact: true }).click();
  const more = page.locator('.ideas .btn');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  for (const [i, [name, , , heading = '', lists = {}]] of IDEA_DECKS.entries()) {
    await go(`#decks/ideas-${i}/edit`);
    const says = { title: await title() };
    for (const kind of Object.keys(lists)) {
      if (kind) await show(kind);
      while (await more.count()) await more.click();
      says[kind] = await rows();
    }
    check(`${label}: suggestions: ${name}`, same(says, { title: heading, ...lists }), { says, meant: { title: heading, ...lists } });
  }

  // For a new deck, the commanders. Folded, the box stays so, also after a reload.
  await go('#decks/new');
  const first = { title: await title(), rows: await rows() };
  check(`${label}: a new deck starts with the commanders in the collection`, same(first, { title: 'Commanders: From your cards', rows: LEADERS }), first);
  await page.click('.ideas summary');
  const folded = !(await page.isVisible('.idea'));
  await page.reload();
  await until(() => !!document.querySelector('.ideas summary'));
  check(`${label}: the suggestions fold, and stay as they were left`, folded && !(await page.isVisible('.idea')) && (await title()) === first.title);
  await page.click('.ideas summary');
  check(`${label}: and open again`, await until(n => document.querySelectorAll('.idea').length === n, LEADERS.length) && same(await rows(), LEADERS));
  check(`${label}: they fit the screen`, !(await wide()));
  await shot('30-commanders');
  await page.getByRole('button', { name: 'Add Check Smith, the Elder as commander' }).click();
  const smith = { title: await title(), rows: await rows(), focus: await focus(), deck: await inDeck(), sum: await text('.esum') };
  check(`${label}: a commander is added with a tap, and what goes with it comes up`, same(smith.deck, ['Check Smith, the Elder']) && smith.title === 'Suggestions: From your cards, for Check Smith' && smith.sum.startsWith('1 of 100 cards')
    && same(smith.rows, [['Check Ring', 'Artifact · Artifacts · Top 10'], ['Check Golem', 'Legendary Artifact Creature · Artifacts'], ['Check Shifter', 'Creature · Dwarf']]) && smith.focus === 'Add Check Ring', smith);
  await page.selectOption('#ed-format', 'standard');
  const sixty = await title();
  await page.selectOption('#ed-format', 'casual');
  const table = await title();
  await page.selectOption('#ed-format', 'commander');
  check(`${label}: they come for Commander, and for a casual deck with a commander`, !sixty && table === smith.title && (await title()) === smith.title, { sixty, table });
  const take = async name => {
    const row = page.locator('#results .erow').filter({ has: page.getByText(name, { exact: true }) });
    if (await row.locator('.drop').isVisible()) await row.locator('.drop').click();
    else await row.locator('select').selectOption({ label: 'Remove' });
  };
  await take('Check Smith, the Elder');
  check(`${label}: without its commander, a deck is offered commanders again`, same([await title(), await rows()], [first.title, LEADERS]), await title());

  // On a deck: add, look at a card, see more.
  await go('#decks/ideas-0/edit');
  check(`${label}: another deck starts with what fits best`, (await page.locator('.ideas [aria-pressed=true]').innerText()) === 'Best fit' && same(await rows(), LIFE), await rows());
  await shot('31-suggestions');
  await page.getByRole('button', { name: 'Add Check Nurse' }).click();
  const without = LIFE.filter(([name]) => name !== 'Check Nurse');
  const added = { deck: await inDeck(), rows: await rows(), focus: await focus(), hint: await text('.addrow + .hint') };
  check(`${label}: a suggestion goes into the main deck, and the next one takes its place and the focus`, same(added, { deck: ['Check Abbot', 'Check Nurse', 'Check Study'], rows: without, focus: 'Add Check Cat', hint: 'Added Check Nurse to the main deck.' }), added);
  await page.getByRole('button', { name: 'Add Check Acolyte' }).click();
  check(`${label}: after the last one, the focus stays on the last`, (await focus()) === 'Add Check Shifter', await focus());
  await take('Check Nurse');
  await take('Check Acolyte');
  check(`${label}: a card that is taken out is suggested again`, same(await rows(), LIFE), await rows());
  await take('Check Study'); // this deck's own card, which no other deck has
  await show('Often played');
  const often = IDEA_DECKS[0][4]['Often played'].toSpliced(2, 0, ['Check Study', 'Enchantment · Top 100']);
  const part = { rows: await rows(), focus: await focus(), more: await text('.ideas .btn') };
  check(`${label}: a long list starts short`, same(part, { rows: often.slice(0, few), focus: 'Often played', more: `Show ${often.length - few} more` }), part);
  await more.click();
  const rest = { rows: await rows(), focus: await focus(), more: await more.count() };
  check(`${label}: and goes on, with the focus on the first new card`, same(rest, { rows: often, focus: `Add ${often[few][0]}`, more: 0 }), rest);
  await page.locator('.idea').nth(1).getByRole('button', { name: 'Check Doom', exact: true }).click();
  const panel = [await page.isVisible('dialog#card[open]'), (await text('#card-name')).toLowerCase()];
  await page.keyboard.press('ArrowRight');
  check(`${label}: its name opens a card, and the arrow keys go through the suggestions`, same([...panel, (await text('#card-name')).toLowerCase()], [true, 'check doom', 'check study']), [...panel, await text('#card-name')]);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  if (phone) {
    const line = page.locator('.idea').nth(1);
    await line.evaluate(li => li.scrollIntoView({ block: 'center' }));
    const at = await line.locator('.thumb').boundingBox();
    await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    check(`${label}: with a finger, the whole line opens the card`, await until(() => (document.querySelector('dialog#card[open] #card-name') || {}).textContent === 'Check Doom'), await text('#card-name'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  check(`${label}: and the editor is still there`, !(await page.isVisible('dialog#card[open]')) && (await hash()) === '#decks/ideas-0/edit' && (await rows()).length === often.length);
  const link = await page.locator('.ideas .hint a').evaluateAll(all => all.map(a => [a.textContent, a.href, a.target, a.rel]));
  check(`${label}: a link leads to what others play, and the page asks EDHREC nothing itself`, same(link, [['Check Abbot', 'https://edhrec.com/route/?cc=Check%20Abbot', '_blank', 'noopener']]) && !asked.length, { link, asked });
  check(`${label}: the suggestions fit the screen`, !(await wide()));
  await page.getByRole('button', { name: 'As a list' }).click();
  check(`${label}: the deck as a list goes without them`, !(await page.isVisible('.ideas')));
}

// The cards that several decks need, when there are too few copies: their marks on each deck, on the list of decks, in
// a card's panel, in the editor and in an export, and the decks that are only a plan.
async function checkShared(page, label, data, { shot, wide, hash }) {
  const until = (test, arg, timeout = 5000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  const text = selector => page.locator(selector).first().innerText({ timeout: 2000 }).then(t => t.replace(/\s+/g, ' ').trim(), () => '');
  const texts = selector => page.locator(selector).evaluateAll(all => all.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), button = name => page.getByRole('button', { name, exact: true }).click();
  const go = async to => {
    await page.evaluate(async to => {
      if (location.hash === to) return;
      location.hash = to;
      await new Promise(done => addEventListener('hashchange', done, { once: true }));
    }, to);
    await page.waitForTimeout(50);
  };
  const said = () => page.locator('#results .lay').evaluateAll(all => all.map(a => a.getAttribute('aria-label')));
  // The marks as they are seen: the arrows with what they say, and the red one.
  const marks = () => page.locator('#results .lay').evaluateAll(all => all.map(a => {
    const seen = m => m && m.getBoundingClientRect().width > 8, also = a.querySelector('.also'), red = a.querySelector('.mark:not(.also)');
    return [a.getAttribute('aria-label').split(',')[0], seen(red) ? 'red' : '', seen(also) && also.querySelector('use') ? also.title : ''];
  }));
  const meantOn = boards => Object.values(boards).flat().sort();
  const needs = line => (/, ([^,]*needs? it too)$/.exec(line) || [])[1] || '';
  const figure = async name => (await texts('#deckhero .figures > div')).filter(f => f.startsWith(name)).map(f => f.slice(name.length)).join();

  // The list of decks: how many copies each shares and with which, a part of its bar for them, and what is a plan.
  await until(n => document.querySelectorAll('#results a.deck').length === n, SHARED_DECKS.length);
  const boxes = await page.locator('#results a.deck').evaluateAll(all => all.map(a => [a.querySelector('h2').textContent, (a.querySelector('.with') || {}).textContent || '', a.querySelector('.tag') ? a.querySelector('.tag').textContent : '']));
  check(`${label}: each deck says how many of its cards it shares, and with which decks`, same(boxes, SHARED_DECKS.map(([name, shared]) => [name, shared, name === 'Check Idea' ? 'Plan' : ''])), boxes);
  const bars = await page.locator('#results a.deck .meter').evaluateAll(all => all.map(m => [...m.children].map(i => `${i.className}${Math.round(100 * i.getBoundingClientRect().width / m.getBoundingClientRect().width)}`).join(' ')));
  check(`${label}: its bar has a part for them, before what is missing`, same(bars, ['50 also43', '20 also73', '0 also100', '0 also100', '0 also100', '60 also20', '100 also0', '14 also86', '50 also0'])
    && await page.locator('#results .meter .also').evaluateAll(all => all.every(i => /gradient/.test(getComputedStyle(i).backgroundImage))), bars);
  check(`${label}: the decks fit the screen`, !(await wide()));
  await shot('45-shared-decks');

  // Each deck: its marks, the figure, and what they mean.
  const plenty = 'Your collection has every card.', lacking = 'Not in your collection, in any printing. List what is missing', too = 'needs it too, and you have too few copies. Show only these', many = 'Other decks need it too, and you have too few copies. Show only these';
  const legends = [[lacking, many], [lacking, many], [plenty, many], [plenty, many], [plenty, `Check Dragons or ${OGRES} ${too}`], [lacking, `Check Giants ${too}`], [plenty], [plenty, many], [lacking]];
  for (const [i, [name, shared, boards]] of SHARED_DECKS.entries()) {
    await go(`#decks/shared-${i}`);
    const seen = { cards: (await said()).sort(), marks: (await marks()).sort((a, b) => a[0].localeCompare(b[0])), shared: await figure('Shared'), legend: await texts('#count > span'), plan: /Only a plan/.test(await text('#deckhero')) };
    const cards = meantOn(boards), of = cards.map(l => [l.split(',')[0], /missing|you have/.test(l) ? 'red' : '', needs(l)]).sort((a, b) => a[0].localeCompare(b[0]));
    check(`${label}: marks what other decks need too: ${name.slice(0, 13).trim()}`, same(seen, { cards, marks: of, shared: shared.split(' ')[0], legend: legends[i], plan: name === 'Check Idea' }), { seen, of, legend: legends[i] });
  }
  await go('#decks/shared-4');
  const links = await page.locator('#count a').evaluateAll(all => all.map(a => [a.textContent, a.getAttribute('href')]));
  check(`${label}: what the marks mean fits the screen, however long a deck's name is`, !(await wide()));
  await page.locator('#count a').first().click();
  check(`${label}: and leads to the other decks`, same(links, [['Check Dragons', '#decks/shared-3'], [OGRES, '#decks/shared-5']]) && (await hash()) === '#decks/shared-3' && (await text('#deckhero h1')).toLowerCase() === 'check dragons', links);

  // Only these cards, and all of them again.
  await go('#decks/shared-0');
  const over = await page.locator('#results .lay').evaluateAll(all => all.filter(a => a.querySelector('.also') && !a.querySelector('.some')).map(a => {
    const card = a.querySelector('.art').getBoundingClientRect(), mark = a.querySelector('.also').getBoundingClientRect();
    return Math.round(10 * (card.left + .923 * card.width - (mark.left - 2))) / 10; // a mana cost ends at 92.3% of the picture's width, and a mark has a ring of 2px
  }));
  check(`${label}: the marks don't cover the mana costs`, over.length > 5 && over.every(px => px <= 0), over);
  await shot('46-shared');
  const cards = meantOn(SHARED_DECKS[0][2]), focus = () => page.evaluate(() => document.activeElement.textContent);
  await button('Show only these');
  const only = { cards: (await said()).sort(), says: await text('#count') };
  check(`${label}: they can be shown alone`, same(only, { cards: cards.filter(needs), says: 'The cards that other decks need too. Show every card' }), only);
  await button('Show every card');
  check(`${label}: and every card again, with the focus where it was`, same((await said()).sort(), cards) && (await focus()) === 'Show only these', await focus());

  // The same as a list: the names of the other decks, unless there is only one.
  await page.click('#view-table');
  const lines = () => page.locator('#results .lines li').evaluateAll(all => all.map(li => [li.querySelector('.who a').textContent, li.querySelector('.also') ? li.querySelector('.also .sr').textContent : '',
    li.querySelector('.with > span:last-child') ? li.querySelector('.with > span:last-child').textContent : '']));
  const names = l => /^\d/.test(needs(l)) ? needs(l).replace(/ need.*/, '') : needs(l).replace(/ needs? it too/, '').replace(' and ', ', ');
  const listed = (await lines()).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1])), meant = cards.map(l => [l.split(',')[0].replace(/^\d+ /, ''), needs(l), names(l)]).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  check(`${label}: as a list, each card says which decks need it too`, same(listed, meant), { listed, meant });
  const cut = await page.locator('#results .who a').evaluateAll(all => all.filter(a => a.scrollWidth > a.clientWidth + 1).map(a => a.textContent));
  check(`${label}: with room for the names of the cards`, !cut.length && !(await wide()), cut);
  await shot('47-shared-list');
  await go('#decks/shared-5');
  check(`${label}: with only one other deck, it is named above them alone`, same(await lines(), [['Check Boulder', 'Check Giants needs it too', ''], ['Check Rock', '', '']]) && (await text('#count')).endsWith(`Check Giants ${too}`), await lines());
  await go('#decks/shared-4');
  check(`${label}: a long name of a deck stays within its line`, !(await wide()) && await page.locator('#results .lines .with').evaluateAll(all => all.every(w => {
    const name = w.lastChild, room = w.closest('.who').getBoundingClientRect().right + 1;
    return w.getBoundingClientRect().right <= room && name.getBoundingClientRect().right <= room && (name.scrollWidth <= name.clientWidth || getComputedStyle(name).textOverflow === 'ellipsis');
  })));
  await shot('48-shared-long');
  await page.click('#view-grid');

  // A card's panel: its decks, and the copies they need together, if there are too few.
  const panel = async name => {
    await page.locator('#results .lay', { has: page.locator(`text=${name}`) }).first().evaluate(a => a.click());
    await until(n => (document.querySelector('dialog#card[open] #card-name') || {}).textContent === n, name);
    const says = await page.evaluate(() => {
      const list = [...document.querySelectorAll('#card h3, #card h4, #card .facts, #card .copies')], at = list.findIndex(e => /In your decks/.test(e.textContent));
      return list.slice(at + 1).flatMap(e => e.matches('ul') ? [...e.children].map(li => [...li.children].map(c => c.textContent).join(': ')) : [e.textContent]);
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    return says;
  };
  const panels = {};
  await go('#decks/shared-5');
  panels['Check Rock'] = await panel('Check Rock');
  await go('#decks/shared-0');
  for (const name of ['Check Single', 'Check Enough', 'Check Planned', 'Check Absent', 'Check Lacking', 'Check Side', 'Check Maybe', 'Check Forest']) panels[name] = await panel(name);
  check(`${label}: a card's panel says how many copies its decks need, if there are too few`, same(panels, {
    'Check Rock': [`${OGRES}: 4 copies`],
    'Check Single': ['Check Elves: 1 copy', 'Check Goblins: 1 copy', 'Check Dragons: 1 in the maybeboard', 'You have 1 copy, and these decks need 2'],
    'Check Enough': ['Check Elves: 1 copy', 'Check Goblins: 1 copy'],
    'Check Planned': ['Check Elves: 1 copy', 'Check Idea (plan): 1 copy'],
    'Check Absent': ['Check Elves: 1 copy', 'Check Goblins: 1 copy'],
    'Check Lacking': ['Check Elves: 2 copies', 'Check Goblins: 1 copy', 'You have 1 copy, and these decks need 3'],
    'Check Side': ['Check Elves: 1 copy', 'Check Goblins: 1 in the sideboard', 'You have 1 copy, and these decks need 2'],
    'Check Maybe': ['Check Elves: 1 copy', 'Check Goblins: 1 in the maybeboard'],
    'Check Forest': ['Check Elves: 8 copies', 'Check Goblins: 5 copies', 'Check Idea (plan): 4 copies', 'You have 10 copies, and these decks need 13, not counting plans'],
  }), panels);

  // An export can have what the deck lacks once the other decks have their cards.
  const exported = async i => {
    await go(`#decks/shared-${i}`);
    await button('Export');
    await page.selectOption('#ex-app', 'plain');
    const out = { choices: (await page.isVisible('#ex-cards')) ? await texts('#ex-what option') : [] };
    if (await page.locator('#ex-what option[value=also]').count()) {
      await page.selectOption('#ex-what', 'also');
      out.list = (await page.inputValue('#ex-text')).split('\n').filter(Boolean);
      const [download] = await Promise.all([page.waitForEvent('download'), button('Download')]);
      out.file = download.suggestedFilename();
    }
    const fits = !(await wide());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    return { ...out, fits };
  };
  const exports = [await exported(0), await exported(4), await exported(6), await exported(8)];
  check(`${label}: an export can have what the deck is missing or shares`, same(exports, [
    { choices: ['The whole deck', "Only what you're missing (2)", "Only what you're missing or share (14 + 1 in the sideboard)"], list: ['Commander', '1 Check Chief', 'Companion', '1 Check Pal', 'Deck', '1 Check Absent', '3 Check Forest', '1 Check Four',
      '2 Check Lacking', '1 Check Many', '1 Check Print', '1 Check Side', '1 Check Single', '1 Check Triple', 'Sideboard', '1 Check Split'], file: 'Check Elves - missing and shared.txt', fits: true },
    { choices: ['The whole deck', 'Only what you share (2)'], list: ['1 Check Boulder', '1 Check Cave'], file: 'Check Giants - shared.txt', fits: true },
    { choices: [], fits: true }, { choices: ['The whole deck', "Only what you're missing (1)"], fits: true }]), exports);

  // The editor: the cards of a deck, the ones to add, and what they add up to.
  const row = name => page.locator('#results .erow').filter({ has: page.getByText(name, { exact: true }) });
  const facts = () => page.locator('#results .erow').evaluateAll(all => all.map(r => [r.querySelector('.q').textContent + ' ' + r.querySelector('b').textContent, r.querySelector('.about-it .also') ? r.querySelector('.about-it .also').textContent : '']));
  await go('#decks/shared-0/edit');
  await until(() => !!document.querySelector('#results .erow'));
  const inEditor = (await facts()).map(f => f.filter(Boolean).join(', ')).sort(), sum = () => text('.esum .also');
  check(`${label}: the editor says of each card which decks need it too`, same(inEditor, cards.map(l => [l.split(',')[0], needs(l)].filter(Boolean).join(', ')).sort()) && (await sum()) === SHARED_DECKS[0][1], [inEditor, await sum()]);
  check(`${label}: the editor fits the screen with them`, !(await wide()));
  await shot('49-shared-editor');
  for (const n of [7, 6, 5]) await row('Check Forest').locator('[data-act=less]').click();
  const fewer = Object.fromEntries(await facts());
  check(`${label}: with fewer copies, those left are enough`, fewer['5 Check Forest'] === '' && (await sum()) === '9 shared with 3 other decks', [fewer['5 Check Forest'], await sum()]);
  await go('#decks/shared-1/edit');
  await until(() => !!document.querySelector('#results .erow'));
  const find = async name => {
    await page.fill('#ed-q', name.toLowerCase());
    await until(n => (document.querySelector('#ed-options .opt .on') || {}).textContent === n, name);
    return (await texts('#ed-options .opt:first-child .also')).join();
  };
  const found = { alone: await find('Check Alone'), dream: await find('Check Dream'), enough: await find('Check Enough'), rock: await find('Check Rock'), spare: await find('Check Maybe') };
  await page.locator('.addrow select').selectOption('maybeboard');
  found.maybe = await find('Check Alone');
  await page.locator('.addrow select').selectOption('main');
  check(`${label}: the search says if another deck needs one more copy, but not for the maybeboard`, same(found, { alone: 'Check Elves needs it too', dream: '', enough: 'Check Elves needs it too', rock: OGRES + ' needs it too', spare: '', maybe: '' }), found);
  await find('Check Alone');
  await page.press('#ed-q', 'Enter');
  check(`${label}: and so does the line about a card that was added, also for a screen reader`, await until(() => ['.addrow + .hint', '.editor .sr[aria-live]'].every(s =>
    document.querySelector(s).textContent === 'Added Check Alone to the main deck. Check Elves needs it too.')), [await text('.addrow + .hint'), await texts('.editor .sr[aria-live]')]);
  await find('Check Dream');
  await page.press('#ed-q', 'Enter');
  check(`${label}: which says nothing of a deck that is only a plan`, await until(() => document.querySelector('.addrow + .hint').textContent === 'Added Check Dream to the main deck.') && (await sum()) === '12 shared with 3 other decks', [await text('.addrow + .hint'), await sum()]);
  await go('#decks/new');
  await until(() => !!document.querySelector('#ed-q'));
  const fresh = [await find('Check Enough'), await find('Check Triple'), await find('Check Four'), await find('Check Rock')];
  check(`${label}: for a new deck, every deck counts`, same(fresh, ['Check Elves and Check Goblins need it too', '3 other decks need it too', 'Check Elves and Check Goblins need it too', OGRES + ' needs it too']), fresh);
  await page.press('#ed-q', 'Escape');
  await page.press('#ed-q', 'Escape');

  // Only a plan: a box to tick, which is kept with the unsaved changes, and set by a list that says so.
  const ticked = () => page.isChecked('#ed-plan'), cancel = () => page.locator('.editor .foot .btn').nth(1).textContent();
  const discard = async () => {
    await button('Discard changes');
    await page.locator('.estatus').getByRole('button', { name: 'Discard them' }).click();
  };
  await go('#decks/shared-7/edit');
  await until(() => !!document.querySelector('#results .erow'));
  const plan = [await ticked(), await cancel()];
  await go('#decks/shared-2/edit');
  await until(() => !!document.querySelector('#results .erow'));
  plan.push(await ticked(), await cancel());
  await page.locator('#ed-plan').click();
  plan.push(await ticked(), await cancel());
  await page.reload();
  await until(() => !!document.querySelector('#results .erow'));
  plan.push(await ticked(), /Your unsaved changes/.test(await text('.note')));
  await page.locator('#ed-plan').click();
  plan.push(await ticked(), await cancel());
  check(`${label}: a deck can be only a plan, which is a change like any other`, same(plan, [true, 'Cancel', false, 'Cancel', true, 'Discard changes', true, true, false, 'Cancel']), plan);
  await button('As a list');
  await page.fill('#ed-text', 'About\nName Check Wizards\nPlan yes\n\n1 Check Chief\n2 Check Alone\n');
  const asList = [await ticked(), await sum()];
  await page.uncheck('#ed-plan');
  await page.locator('#ed-text').press('End');
  await page.keyboard.type(' ');
  check(`${label}: a list that says so ticks it, once, and is counted as it is`, same([...asList, await ticked()], [true, '2 shared with Check Elves', false]), [...asList, await ticked()]);
  await discard();
  await until(() => location.hash === '#decks/shared-2');
  const imported = [];
  for (const says of ['Plan yes', 'Plan no']) {
    await go('#decks/new/import');
    await page.fill('#im-text', `About\nName Check import\n${says}\n\n1 Check Dream\n`);
    await button('Continue');
    await until(() => location.hash === '#decks/new' && !!document.querySelector('#results .erow'));
    imported.push(await ticked());
    await discard();
    await until(() => location.hash === '#decks');
  }
  check(`${label}: and so does an imported one`, same(imported, [true, false]), imported);
}

// What a made-up collection was worth: the line under the headline, the figures, the curve with its box, the
// periods and the table, for the days above and for many more, or none.
function valueTools(page, data) {
  const until = (test, arg, timeout = 5000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false), D = readCollection(data.collection);
  return {
    until,
    text: selector => page.locator(selector).first().innerText({ timeout: 2000 }).then(t => t.replace(/\s+/g, ' ').trim(), () => ''),
    same: (a, b) => JSON.stringify(a) === JSON.stringify(b),
    open: async (value, made = D, prices = null) => { // the page again, with other days
      fs.writeFileSync(data.collection, `window.COLLECTION = ${JSON.stringify({ ...made, value })};\n`);
      if (prices) fs.writeFileSync(data.prices, JSON.stringify(prices)); else fs.rmSync(data.prices, { force: true });
      await page.reload();
      await until(() => !!document.querySelector('#list .tile, .worth'));
    },
    figures: () => page.locator('.worth .figures > div').evaluateAll(all => all.map(d => [...d.children].map(c => c.textContent).join(' '))),
    periods: () => page.locator('.worth .seg button').evaluateAll(all => all.map(b => (b.getAttribute('aria-pressed') === 'true' ? '✓' : '') + b.textContent).join(', ')),
    period: name => page.locator('.worth .seg').getByRole('button', { name, exact: true }).click(),
    // A curve as it is drawn: its points, those where its line starts anew, and what stands beside it and under it.
    drawn: (where = '.worth') => page.evaluate(where => {
      const plot = document.querySelector(where + ' .plot'), at = plot.getBoundingClientRect(), num = (n, k) => +n.getAttribute(k), caption = plot.parentNode.querySelector('figcaption');
      const words = [...plot.querySelectorAll('svg text')].map(t => { const r = t.getBoundingClientRect(); return { says: t.textContent, left: r.left - at.left, right: r.right - at.left, y: num(t, 'y') - 4.5, up: t.getAttribute('text-anchor') === 'end' }; });
      const line = plot.querySelector('path').getAttribute('d').split(/(?=[ML])/);
      return { width: at.width, points: line.map(p => p.slice(1).split(' ').map(Number)), starts: line.flatMap((p, i) => p[0] === 'M' ? [i] : []), amounts: words.filter(w => w.up), dates: words.filter(w => !w.up),
        came: [...plot.querySelectorAll('.came')].map(c => num(c, 'cx')), last: num(plot.querySelector('.last'), 'cx'), caption: !caption || caption.hidden ? '' : caption.textContent };
    }, where),
    near: (a, b, by = .2) => Math.abs(a - b) <= by,
  };
}
async function checkValue(page, label, data, { shot, wide, hash }) {
  const { until, text, same, open, figures, periods, period, drawn, near } = valueTools(page, data), phone = label.startsWith('phone');
  const line = () => page.locator('#trend').textContent();
  const box = () => page.evaluate(() => getComputedStyle(document.querySelector('.tip')).display === 'none' ? null : [...document.querySelector('.tip').children].map(n => n.textContent));
  const rows = () => page.locator('.daily tr').evaluateAll(all => all.map(tr => [...tr.children].map(c => c.textContent).join(' | ')));

  check(`${label}: a line under the headline says what changed since the day before, by its date`, /worth about €58$/i.test(await text('#headline')) && (await line()) === 'Value over time: −€3.00 since Mar 5', [await text('#headline'), await line()]);
  await page.click('#trend');
  await until(() => !!document.querySelector('.plot path'));
  check(`${label}: it opens a view of its own`, (await hash()) === '#value' && !(await page.isVisible('#headline')) && (await page.getAttribute('#tab-collection', 'aria-current')) === 'page' && (await page.title()).startsWith('Value over time · '), await page.title());
  check(`${label}: with what the cards are worth, and what came from prices and what from cards`, same(await figures(), ['On Mar 6, 2026 €58.00', 'Since Mar 1, 2026 +€8.00', 'From prices +€1.00', 'From cards (20 more) +€7.00']), await figures());
  const curve = await drawn(), values = DAYS.map(d => d[2]), times = DAYS.map(d => Date.parse(d[0]) / 864e5 - Date.parse(DAYS[0][0]) / 864e5), [first, last] = [curve.points[0], curve.points[4]];
  check(`${label}: the curve has each day at its place in time, with a gap where there is none`, curve.points.length === 5 && curve.points.every(([x], i) => near(x, first[0] + (last[0] - first[0]) * times[i] / 5)) && near(curve.last, last[0]), curve.points);
  const [low, high] = [curve.amounts[0], curve.amounts[curve.amounts.length - 1]].map(a => [+a.says.replace('€', ''), a.y]);
  check(`${label}: and at its value on the scale beside it`, curve.points.every(([, y], i) => near(y, low[1] + (high[1] - low[1]) * (values[i] - low[0]) / (high[0] - low[0]))) && low[0] <= 50 && high[0] >= 61, { points: curve.points, low, high });
  check(`${label}: with a dot on the days when cards came or went`, same(curve.came.map(x => Math.round(x)), [3, 4].map(i => Math.round(curve.points[i][0]))) && curve.caption === 'Cards came or went that day', curve);
  check(`${label}: with a week or less, the last day can be chosen, or all of them`, (await periods()) === '1 day, ✓All', await periods());
  check(`${label}: the value over time fits the screen`, !(await wide()));
  await shot('27-value');

  // The box of a day, by the mouse or a finger, and by the keys.
  const boxes = [['€50.00', 'Mar 1, 2026', '100 cards'], ['€52.50', 'Mar 2, 2026', '+€2.50 from prices', '100 cards'], ['€52.50', 'Mar 3, 2026', '€0.00 from prices', '100 cards'],
    ['€61.00', 'Mar 5, 2026', '−€1.50 from prices', '+€10.00 from cards', '130 cards (30 more)'], ['€58.00', 'Mar 6, 2026', '€0.00 from prices', '−€3.00 from cards', '120 cards (10 fewer)']];
  const size = page.viewportSize(), drawnFor = width => page.setViewportSize({ width, height: size.height }).then(() =>
    until(w => innerWidth === w && Math.abs(document.querySelector('.plot svg')?.getAttribute('width') - document.querySelector('.plot').clientWidth) < 1, width));
  if (phone) await drawnFor(320);
  // Points at a place in the curve, and says where the line and the box are then.
  const point = async x => {
    const place = await page.locator('.plot').boundingBox(), at = [place.x + x, place.y + 90];
    if (phone) await page.touchscreen.tap(...at); else await page.mouse.move(...at);
    return page.evaluate(() => {
      const [tip, plot] = ['.tip', '.plot'].map(s => document.querySelector(s).getBoundingClientRect());
      return { hair: +document.querySelector('.cross line').getAttribute('x1'), left: tip.left - plot.left, right: tip.right - plot.left, inside: tip.width > 0 && tip.left >= plot.left - .5 && tip.right <= plot.right + .5 };
    });
  };
  const says = [];
  for (const [x] of (await drawn()).points) {
    const at = await point(x + 5);
    says.push(await box());
    if (!near(at.hair, x) || !at.inside || !phone && at.left < x + 8 && at.right > x - 8) says.push(['at another day, over it, or outside', x, at]);
  }
  check(`${label}: a day's box says what it was worth, and what came from prices and cards`, same(says, boxes), says);
  await shot('28-value-day');
  if (phone) await drawnFor(size.width);
  else {
    await page.mouse.move(400, 100);
    check(`${label}: and goes when the pointer leaves`, (await box()) === null);
  }
  await page.locator('.worth .seg button').last().focus();
  await page.keyboard.press('Tab');
  const keyed = [await box()];
  for (const key of ['ArrowLeft', 'ArrowLeft', 'Home', 'ArrowLeft', 'ArrowRight', 'End', 'ArrowRight']) {
    await page.keyboard.press(key);
    keyed.push(await box());
  }
  const spoken = await page.locator('.plot').evaluate(p => ['role', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'].map(a => p.getAttribute(a)));
  await page.keyboard.press('Escape');
  keyed.push(await box());
  await page.keyboard.press('ArrowLeft');
  keyed.push(await box());
  check(`${label}: the arrow keys, Home and End go from day to day, and Escape puts the box away`, same(keyed, [4, 3, 2, 0, 0, 1, 4, 4, -1, 3].map(i => boxes[i] || null)), keyed);
  check(`${label}: and a screen reader hears the same`, same(spoken, ['slider', '0', '4', '4', boxes[4].join(', ')]), spoken);

  // The table, which stays open in the other currency.
  await page.click('.worth summary');
  const table = ['Day | Worth | From prices | From cards | Cards', 'Mar 6 | €58.00 | €0.00 | −€3.00 | 120', 'Mar 5 | €61.00 | −€1.50 | +€10.00 | 130', 'Mar 3 | €52.50 | €0.00 |  | 100', 'Mar 2 | €52.50 | +€2.50 |  | 100', 'Mar 1 | €50.00 | — | — | 100'];
  check(`${label}: a table has every day, the newest first`, same(await rows(), table) && !(await wide()), await rows());
  await page.click('#cur-USD');
  check(`${label}: dollars have a history of their own`, same(await figures(), ['On Mar 6, 2026 $70.00', 'Since Mar 1, 2026 +$10.00', 'From prices +$2.00', 'From cards (20 more) +$8.00'])
    && (await page.isVisible('.daily')) && (await rows())[2] === 'Mar 5 | $72.00 | $0.00 | +$11.00 | 130', [await figures(), await rows()]);
  await page.click('.worth .back');
  check(`${label}: the way back leads to the collection, with its line in dollars`, (await hash()) === '' && (await line()) === 'Value over time: −$2.00 since Mar 5', await line());
  await page.click('#cur-EUR');

  // Other histories: none, as before the build kept it, one day, and days on which nothing changed.
  await open(undefined);
  const bare = await page.isVisible('#trend');
  await page.evaluate(() => { location.hash = '#value'; });
  check(`${label}: without days, there is no line, and the view says so`, !bare && (await until(() => /There are no days to show yet/.test(document.querySelector('.worth').textContent))) && !(await page.locator('.plot').count()));
  await open(daysOf(DAYS.slice(0, 1)));
  check(`${label}: the first day has its value, and no curve yet`, same(await figures(), ['On Mar 1, 2026 €50.00']) && /The curve starts with the prices of the next day/.test(await text('.worth')) && !(await page.locator('.plot').count()), await text('.worth'));
  await open(daysOf([1, 2].map(i => DAYS[i])));
  const flat = await drawn(), scale = flat.amounts.map(a => +a.says.replace('€', ''));
  check(`${label}: a value that stays the same is a level line, on a scale of a tenth of it at least`, flat.points.length === 2 && flat.points[0][1] === flat.points[1][1] && Math.max(...scale) - Math.min(...scale) >= 5.2 && same((await figures()).slice(1), ['Since Mar 2, 2026 €0.00', 'From prices €0.00']), { flat, figures: await figures() });
  await page.click('.worth .back');
  check(`${label}: and the line says that it is the same`, (await line()) === 'Value over time: The same as on Mar 2', await line());

  // The periods, over more than a year. The day 30 days before the last has no line, so a month starts a day earlier.
  const year = manyDays(400).filter(d => d.day !== '2026-02-04');
  await open(year);
  check(`${label}: the small curve beside the line has the last 30 days`, (await page.locator('.spark polyline').getAttribute('points')).split(' ').length === 30);
  await page.click('#trend');
  const whole = [await periods(), (await figures())[1]];
  await period('1 month');
  await until(() => document.querySelector('.plot path'));
  const month = await figures(), part = year.slice(-31), total = key => part.slice(1).reduce((n, d) => n + d[key], 0), sum = part[part.length - 1].eur - part[0].eur;
  const amount = v => (v < 0 ? '−' : v > 0 ? '+' : '') + '€' + Math.abs(v).toFixed(2);
  check(`${label}: with more days, there are periods to choose from, and all of them at first`, whole[0] === '1 day, 1 week, 1 month, 3 months, 1 year, ✓All' && whole[1].startsWith('Since Jan 31, 2025 '), whole);
  check(`${label}: a period changes the figures, the curve and the table`, (await periods()) === '1 day, 1 week, ✓1 month, 3 months, 1 year, All' && part[0].day === '2026-02-03'
    && same(month.slice(1), [`Since Feb 3, 2026 ${amount(sum)}`, `From prices ${amount(total('eur_from_prices'))}`, `From cards (${part[part.length - 1].cards - part[0].cards} more) ${amount(sum - total('eur_from_prices'))}`]) && (await drawn()).points.length === 31 && (await page.locator('.daily tbody tr').count()) === 31, month);
  await shot('29-value-month');
  await page.reload();
  await until(() => !!document.querySelector('.plot path'));
  check(`${label}: and is remembered`, (await periods()) === '1 day, 1 week, ✓1 month, 3 months, 1 year, All' && same(await figures(), month), await periods());
  await period('All');

  // The dates and the amounts beside the curve have room, however many days there are, and on narrower screens.
  const crowded = [];
  for (const [count, around] of [[2, .05], [4, 12], [13, 100], [45, 480], [100, 1234], [200, 9876], [400, 100], [1300, 123456], [3000, 100]]) {
    await open(manyDays(count, around));
    for (const width of phone ? [390, 320] : [1280, 640]) {
      await drawnFor(width);
      const { dates, amounts, came, width: room, caption } = await drawn(), order = dates.sort((a, b) => a.left - b.left);
      const close = order.some((d, i) => i && d.left - order[i - 1].right < 6) || order.some(d => d.left < 0 || d.right > room) || amounts.some(a => a.left < 0) || new Set(amounts.map(a => a.says)).size < amounts.length;
      const at = await point(room / 2);
      // In the page's own font, the names of the periods fit their buttons.
      const tight = await page.evaluate(() => [...document.fonts].some(f => /Inter/.test(f.family) && f.status === 'loaded') && [...document.querySelectorAll('.worth .seg button')].some(b => b.scrollWidth > b.clientWidth || b.getBoundingClientRect().right > innerWidth - 16));
      if (tight) crowded.push([count, width, 'the periods', await periods()]);
      if (close || !at.inside || dates.length < 2 || amounts.length < 3 || came.length * 14 > room || !!came.length !== !!caption || await wide()) crowded.push([count, width, at, amounts.map(a => `${a.says} ${a.left.toFixed(1)}`).join(' '), order.map(d => `${d.says} ${d.left.toFixed()}-${d.right.toFixed()}`).join(' ')]);
    }
    if (count === 400) await shot('30-value-year');
  }
  await page.setViewportSize(size);
  check(`${label}: what stands beside the curve has room, for any number of days`, !crowded.length, crowded);
}

// The cards whose prices rose or fell the most: of a made-up collection in which a price does everything it can.
async function checkMoves(page, label, data, { shot, wide, hash }) {
  const { until, text, same, open, figures, period } = valueTools(page, data), phone = label.startsWith('phone'), size = page.viewportSize();
  const { D: made, prices: daily } = movedCollection();
  if (REPO) {
    const lines = JSON.parse((await python(['-c', 'import json, sys\nfrom mtgdata.value import value_days\nprint(json.dumps(value_days(json.loads(sys.argv[1]))))', JSON.stringify(daily)], { cwd: SOURCE })).stdout);
    check(`${label}: mtg-data's build makes the same days of the made-up prices`, same(lines.map(d => [d.day, d.cards, d.eur, d.usd, d.eur_from_prices, d.usd_from_prices]), MOVED_DAYS), lines);
  }
  const moves = async () => {
    await until(() => !!document.querySelector('.moves .cols') || !/^Getting/.test(document.querySelector('.moves .hint').textContent));
    return page.locator('.moves .cols > div').evaluateAll(all => all.map(col => [col.querySelector('h3').textContent.replace('most', 'most: '), ...[...col.querySelectorAll('li')].map(li => {
      const [who, made, what, prices] = [...li.querySelectorAll('div > div > *, small > *')].map(n => n.textContent);
      return `${li.querySelector('a') ? '' : '(no link) '}${who} ${made} | ${what} | ${prices.replace(' →  to ', ' to ')}`;
    })]));
  };
  const heading = () => text('.moves h2'), hint = () => text('.moves .hint');

  // First without the file that has them, as when GitHub can't be reached.
  await page.waitForTimeout(300);
  const early = data.asked;
  await page.click('#trend');
  await until(() => /Try again/.test((document.querySelector('.moves') || {}).textContent));
  check(`${label}: the prices of each day are only asked for in this view, and it says so if they can't be had`, !early && data.asked === 1 && (await hint()) === 'GitHub answered with an error (404: Not Found). Try again in a minute. Try again', [early, data.asked, await hint()]);
  fs.writeFileSync(data.prices, '{"days":');
  await page.click('.moves .linkbtn');
  await until(() => /couldn't be read/.test(document.querySelector('.moves').textContent));
  const unread = await hint();
  fs.writeFileSync(data.prices, JSON.stringify(daily));
  await page.click('.moves .linkbtn');
  const rose = ['Rose the most: +€11.50 from 8 cards', 'Check Grower +€4.00 | TST 4 | €1.00 to €3.00 ×1–3', 'Check Riser +€3.50 | TST 1 | €1.00 to €4.50', 'Check Later +€2.00 | TST 3 | €5.00 to €6.00 ×2',
    'Check Four +€1.00 | TST 2 | €1.00 to €1.25 ×4', 'Check Found +€0.50 | TST 5 | no price to €0.50', 'Check Riser +€0.30 | TST 1 · Foil | €2.00 to €2.30', 'Check Twin A +€0.10 | TST 7 | €0.20 to €0.30', 'Check Twin B +€0.10 | TST 6 | €0.20 to €0.30'];
  const fell = ['Fell the most: −€6.00 from 4 cards', 'Check Faller −€2.00 | TST 8 | €10.00 to €8.00', 'Check Lost −€2.00 | TST 9 | €2.00 to no price', '(no link) Check Gone −€1.00 | TST 10 · no longer in the collection | €3.00 to €2.50 ×2',
    '(no link) Check Left −€1.00 | TST 11 · no longer in the collection | €4.00 to €3.00'];
  const few = await moves();
  check(`${label}: a second try gets them`, unread === "The prices of each day couldn't be read. Try again" && few.length === 2, [unread, few]);
  check(`${label}: they say which cards rose and which fell the most, with what that made and the prices`, same(few, [rose.slice(0, 6), fell]) && (await heading()) === 'Price changes since Mar 1', [await heading(), few]);
  check(`${label}: they add up to what came from prices`, (await figures())[2] === 'From prices +€5.50', await figures());
  check(`${label}: a button shows them all`, (await page.locator('.moves .btn').allTextContents()).join() === 'Show all 8', await page.locator('.moves .btn').allTextContents());
  await page.click('.moves .btn');
  check(`${label}: and goes then, for the keys to go on at the first one more`, same(await moves(), [rose, fell]) && !(await page.locator('.moves .btn').count()) && (await page.evaluate(() => document.activeElement.closest('li') === document.querySelectorAll('.moves li')[5])), await moves());
  check(`${label}: the price changes fit the screen`, !(await wide()));
  await shot('31-moves');

  // A row opens the card, and the panel goes on through the list, without the cards that are gone.
  const name = () => text('#card-name');
  await page.locator('.moves li').nth(1).click();
  const opened = [await page.isVisible('dialog#card[open]') && await name()];
  await page.keyboard.press('ArrowRight');
  opened.push(await name());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.locator('.moves .cols > div').nth(1).locator('a').first().click();
  opened.push(await name());
  await page.keyboard.press('ArrowRight');
  opened.push(await name(), await page.isDisabled('#card-next'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.locator('.moves .cols > div').nth(1).locator('li').nth(2).click();
  check(`${label}: a row opens its card, and the panel goes on through the list`, same(opened, ['Check Riser', 'Check Later', 'Check Faller', 'Check Lost', true]) && !(await page.isVisible('dialog#card[open]')) && (await hash()) === '#value', opened);

  // The last day alone, dollars, and prices that are newer than the page.
  await period('1 day');
  const oneDay = [['Rose the most: +€7.50 from 7 cards', 'Check Grower +€3.00 | TST 4 | €2.00 to €3.00 ×3', 'Check Later +€2.00 | TST 3 | €5.00 to €6.00 ×2', 'Check Riser +€1.50 | TST 1 | €3.00 to €4.50', 'Check Found +€0.50 | TST 5 | no price to €0.50', 'Check Riser +€0.30 | TST 1 · Foil | €2.00 to €2.30'],
    ['Fell the most: −€4.00 from 3 cards', 'Check Lost −€2.00 | TST 9 | €2.00 to no price', 'Check Faller −€1.00 | TST 8 | €9.00 to €8.00', '(no link) Check Gone −€1.00 | TST 10 · no longer in the collection | €3.00 to €2.50 ×2']];
  check(`${label}: a period changes them too, down to the last day`, same(await moves(), oneDay) && (await heading()) === 'Price changes since Mar 5' && same((await figures()).slice(1), ['Since Mar 5, 2026 +€19.50', 'From prices +€3.50', 'From cards (1 more) +€16.00']), [await heading(), await moves(), await figures()]);
  await page.click('#cur-USD');
  check(`${label}: and so does the currency`, same(await moves(), [['Rose the most: +$1.00 from 1 card', 'Check Riser +$1.00 | TST 1 | $1.00 to $2.00'], ['Fell the most: No card']]), await moves());
  await page.click('#cur-EUR');
  check(`${label}: the page gets the prices once`, data.asked === 3, data.asked);
  await open(daysOf(MOVED_DAYS.slice(0, 4)), made, daily);
  await page.evaluate(() => { location.hash = '#value'; });
  await until(() => !!document.querySelector('.worth .seg'));
  await period('All');
  check(`${label}: prices that came after the page was opened wait for the next time`, (await moves()).map(c => c[0]).join() === 'Rose the most: +€4.00 from 3 cards,Fell the most: −€2.00 from 2 cards' && (await figures())[2] === 'From prices +€2.00', [await moves(), await figures()]);
  await open(daysOf(MOVED_DAYS.slice(1, 3)), made, { days: daily.days, cards: daily.cards.filter(c => c.name === 'Check Still') });
  check(`${label}: without a change, it says that too`, (await until(() => /^No price changed\.$/.test((document.querySelector('.moves .hint') || {}).textContent))) && (await heading()) === 'Price changes since Mar 2', await text('.moves'));

  await open(daysOf(MOVED_DAYS), made, { days: daily.days, cards: daily.cards.filter(c => !c.name.startsWith('Check Twin')) });
  check(`${label}: a sixth card shows too, instead of a button for one`, (await moves())[0].length === 7 && !(await page.locator('.moves .btn').count()), await moves());

  // Long names and large amounts, on narrow screens too: each row stays inside.
  const long = 'Check Asmoranomardicadaistinaculdacar, Bearer of an Extraordinarily Long Name', big = { days: daily.days, cards: daily.cards.map((c, i) => ({ ...c, name: i % 2 ? long : c.name, eur: c.eur.map(v => v * 1234) })) };
  await open(daysOf(MOVED_DAYS), { ...made, cards: made.cards.map((c, i) => i % 2 ? { ...c, name: long } : c) }, big);
  const outside = [];
  for (const width of phone ? [390, 320] : [1280, 900, 640]) {
    await page.setViewportSize({ width, height: size.height });
    await moves();
    if (await page.locator('.moves .btn').count()) await page.click('.moves .btn');
    outside.push(...await page.evaluate(w => [...document.querySelectorAll('.moves li')].flatMap(li => {
      const at = li.getBoundingClientRect(), range = document.createRange();
      return [...li.querySelectorAll('b, small > *, a')].filter(n => { range.selectNodeContents(n); const r = range.getBoundingClientRect(); return r.right > at.right + .6 || r.left < at.left - .6 || n.matches('b, small > :last-child') && r.height > 30; }).map(n => [w, n.textContent]);
    }), width), ...(await wide() ? [[width, 'the page']] : []));
  }
  await shot('32-moves-long');
  await page.setViewportSize(size);
  check(`${label}: long names and large amounts stay inside their rows, and an amount on one line`, !outside.length, outside.slice(0, 6));
}

// What one card cost over time, in its panel: the made-up cards above, some with a price that comes and goes, one of
// them in two languages, and cards of a deck that the collection has in another printing or language, or not at all.
// The line above the curve, for each, or what is there instead of one.
const COSTS = {
  'Check Riser nonfoil': 'Price over time (non-foil): +€3.50 since Mar 1', 'Check Riser foil': 'Price over time (foil): +€0.30 since Mar 1',
  'Check Later nonfoil': 'Price over time: +€1.00 since Mar 3', 'Check Grower nonfoil': 'Price over time: +€2.00 since Mar 1', 'Check Faller nonfoil': 'Price over time: −€2.00 since Mar 1',
  'Check Round nonfoil': 'Price over time: The same as on Mar 1', 'Check Round nonfoil Spanish': 'Price over time: +€1.50 since Mar 1', 'Check Twin A nonfoil': 'Price over time: +€0.10 since Mar 1 / No price after Mar 5', 'Check Twin B nonfoil': 'Price over time: +€2.00 since Mar 1',
  'Check Still nonfoil': 'Price over time: The same since Mar 1', 'Check Lost nonfoil': 'Price over time: The same since Mar 1 / No price after Mar 5',
  'Check Found nonfoil': 'Price over time: The first price is from Mar 6. The curve starts with the next one.', 'Check New nonfoil': 'Price over time: The first price is from Mar 6. The curve starts with the next one.',
  'Check Four nonfoil': '', // no price on any day
};
const CURVELESS = /The same since|The first price/;
const costsCollection = () => {
  const { D, prices } = movedCollection(), [riser, still, round] = ['Check Riser', 'Check Still', 'Check Round'].map(name => D.cards.find(c => c.name === name));
  const instead = { 'Check Twin A': [.2, .4, 0, .3, 0], 'Check Twin B': [1, 0, 0, 2, 3], 'Check Four': [0, 0, 0, 0, 0] };
  const more = [{ ...riser, id: 'other-printing', set: 'oth', set_name: 'Check Other Set', collector_number: '7', prices: { eur: 9, usd: 9 } }, { ...still, id: 'other-language' }, { ...still, id: 'stranger', oracle_id: 'stranger', name: 'Check Stranger', collector_number: '99' }];
  D.items.find(i => i.card === still.id).lang = 'es';
  D.cards.push({ ...round, id: 'spanish', lang: 'es', printed_name: 'Check Redondo', prices: { eur: 3.5, usd: 3 } });
  D.items.push({ ...D.items.find(i => i.card === round.id), card: 'spanish', lang: 'es' });
  prices.cards.push({ ...prices.cards.find(c => c.card === round.id), card: 'spanish', eur: [2, 2, 3, 3, 3.5], usd: [1, 1, 1, 1, 3] });
  return { D: { ...D, cards: [...D.cards, ...more], decks: [{ id: 'costs', name: 'Check deck', file: 'costs.txt', sha: '0' }], deckCards: more.map(c => ({ deck: 'costs', board: 'main', card: c.id, qty: 1 })) },
    prices: { ...prices, cards: prices.cards.map(c => ({ ...c, eur: instead[c.name] || c.eur })) } };
};
async function checkPrice(page, label, data, { shot, wide, hash }) {
  const { until, text, same, open, drawn, near } = valueTools(page, data), phone = label.startsWith('phone'), size = page.viewportSize(), { prices } = costsCollection();
  const dates = MOVED_DAYS.map(([d]) => d), spell = d => new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
  // The section, as its title, the line under that and any after the curve; and where the next section begins.
  const section = () => page.evaluate(() => {
    const over = document.querySelector('#card .over');
    return over ? `${over.querySelector('h3').textContent}: ${[...over.querySelectorAll('p')].map(p => p.textContent).join(' / ')}` : '';
  });
  const below = () => page.evaluate(() => [...document.querySelectorAll('#card h3')].find(h => h.textContent === 'In your collection').getBoundingClientRect().top - document.querySelector('#card .about').getBoundingClientRect().top);
  const line = () => text('#card .over .facts'), card = () => page.locator('#card-name').textContent();
  const tile = name => page.locator('#list .tile.nonfoil').filter({ has: page.locator('.name', { hasText: name }) }).first();
  const close = async () => {
    await page.click('#card-close');
    await page.waitForTimeout(300);
  };

  // The prices of each day are asked for with the first card that has some, and keep their room until they are there.
  fs.writeFileSync(data.prices, JSON.stringify(prices));
  await page.waitForTimeout(300);
  const early = data.asked;
  let letGo;
  const held = new Promise(done => { letGo = done; }), slow = url => url.pathname.endsWith('/data/prices.json');
  await page.route(slow, route => held.then(() => route.fallback()));
  await tile('Check Riser').click();
  await page.waitForSelector('#card[open] .over .wait');
  const waiting = [await section(), await below()];
  letGo();
  await until(() => !!document.querySelector('#card .plot path'));
  const there = [await section(), await below()];
  await page.unroute(slow);
  check(`${label}: a card's panel gets the prices of each day`, !early && data.asked === 1 && waiting[0] === 'Price over time (non-foil): Getting the prices of each day…' && there[0] === COSTS['Check Riser nonfoil'], [early, data.asked, waiting, there]);
  check(`${label}: and nothing in it moves when they come`, near(waiting[1], there[1], .5), [waiting, there]);
  await shot('33-price');
  await close();

  // Each card of the collection, one after the other: its line, and what each day of its curve says, by the keys.
  const seen = {}, wrong = [], tiles = await page.locator('#list .tile').evaluateAll(all => all.map(t => `${t.querySelector('.name').textContent} ${t.classList.contains('foil') ? 'foil' : 'nonfoil'}${/Redondo/.test(t.querySelector('.name').title) ? ' Spanish' : ''}`));
  await page.locator('#list .tile').first().click();
  for (const [i, key] of tiles.entries()) {
    if (i) await page.click('#card-next');
    await until(() => !document.querySelector('#card .wait'));
    seen[key] = await section();
    const color = await page.evaluate(() => (document.querySelector('#card .over b') || {}).className || '');
    if (color !== (/: \+/.test(seen[key]) ? 'up' : /: −/.test(seen[key]) ? 'down' : '')) wrong.push([key, 'is green or red', color]);
    if (!seen[key] || CURVELESS.test(seen[key])) {
      if (await page.locator('#card .plot').count()) wrong.push([key, 'has a curve']);
      continue;
    }
    const cost = prices.cards.find(c => `${c.name} ${c.finish}${c.card === 'spanish' ? ' Spanish' : ''}` === key).eur, on = cost.flatMap((v, i) => v ? [i] : []), said = [];
    await until(() => !!document.querySelector('#card .plot path'));
    await page.focus('#card .plot');
    await page.keyboard.press('Home');
    for (let n = 0; n < on.length; n++) {
      if (n) await page.keyboard.press('ArrowRight');
      said.push(await line(), await page.getAttribute('#card .plot', 'aria-valuetext'));
    }
    const says = on.flatMap(i => Array(2).fill(`€${cost[i].toFixed(2)} on ${spell(dates[i])}`));
    if (!same(said, says) || !key.startsWith(await card()) || await page.locator('#card .tip').count()) wrong.push([key, said, says, await card(), 'or a box covers the curve']);
    // The curve has each of these days at its place in time and at its price, and starts anew after days without one.
    const { points, starts, amounts, last } = await drawn('#card'), [first, end] = [points[0], points[points.length - 1]], time = i => Date.parse(dates[i]), [low, high] = [amounts[0], amounts[amounts.length - 1]].map(a => [+a.says.replace('€', ''), a.y]);
    if (points.length !== on.length || !points.every(([x, y], n) => near(x, first[0] + (end[0] - first[0]) * (time(on[n]) - time(on[0])) / (time(on[on.length - 1]) - time(on[0]))) && near(y, low[1] + (high[1] - low[1]) * (cost[on[n]] - low[0]) / (high[0] - low[0])))
      || !near(last, end[0]) || !same(starts, on.flatMap((i, n) => !n || time(i) - time(on[n - 1]) > 86400000 ? [n] : []))) wrong.push([key, points, starts, low, high]);
    await page.keyboard.press('Escape');
    if ((await section()) !== seen[key] || !(await page.isVisible('#card[open]'))) wrong.push([key, 'after Escape', await section()]);
  }
  check(`${label}: each card says how its price changed since it came, or why there is no curve`, same(Object.entries(seen).sort(), Object.entries(COSTS).sort()), Object.entries({ ...COSTS, ...seen }).filter(([k]) => seen[k] !== COSTS[k]).map(([k]) => [k, seen[k], COSTS[k]]));
  check(`${label}: and what it cost on each day, by the arrow keys, which don't go to the next card then`, !wrong.length, wrong);
  check(`${label}: the page gets the prices once`, data.asked === 1, data.asked);
  await close();

  // By the pointer. Escape puts the day away first, and then the panel; other arrow keys go to the next card.
  await tile('Check Riser').click();
  await until(() => !!document.querySelector('#card .plot path'));
  await page.locator('#card .plot').scrollIntoViewIfNeeded();
  const { points } = await drawn('#card'), place = await page.locator('#card .plot').boundingBox(), at = n => [place.x + points[n][0] + 3, place.y + 60], told = [];
  if (phone) {
    const cdp = await page.context().newCDPSession(page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const swipe = async (from, to) => {
      await touch('touchStart', ...from);
      for (let i = 1; i <= 6; i++) await touch('touchMove', from[0] + (to[0] - from[0]) * i / 6, from[1] + (to[1] - from[1]) * i / 6);
      await touch('touchEnd');
      await page.waitForTimeout(100);
    };
    await page.touchscreen.tap(...at(1));
    told.push(await line());
    await swipe(at(4), at(0));
    told.push(await line(), await card());
    told.push(await section());
    check(`${label}: a finger on the curve goes from day to day, not to the next card`, same(told, ['€2.00 on Mar 2, 2026', '€1.00 on Mar 1, 2026', 'Check Riser', 'Price over time (non-foil): €1.00 on Mar 1, 2026']), told);
    await page.evaluate(() => addEventListener('blur', e => e.stopImmediatePropagation(), true)); // as on an iPhone, where the curve keeps the focus
    await page.touchscreen.tap(60, place.y - 60);
    check(`${label}: a tap beside the curve brings the change back`, (await section()) === COSTS['Check Riser nonfoil'], await section());
    await swipe([330, place.y - 60], [60, place.y - 60]);
    check(`${label}: beside it, a swipe still goes to the next card`, (await section()) === seen[tiles[tiles.indexOf('Check Riser nonfoil') + 1]], await section());
  } else {
    await page.mouse.move(...at(1));
    told.push(await line());
    await page.mouse.move(...at(4));
    told.push(await line());
    await page.mouse.move(place.x + 60, place.y - 80);
    told.push(await line());
    check(`${label}: the line says what it cost on the day the pointer is at, and the change once it leaves`, same(told, ['€2.00 on Mar 2, 2026', '€4.50 on Mar 6, 2026', '+€3.50 since Mar 1']), told);
    await page.focus('#card-close');
    await page.keyboard.press('Tab');
    const keyed = [await line()];
    await page.keyboard.press('Escape');
    keyed.push(await line());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    keyed.push(await page.isVisible('#card[open]'));
    await tile('Check Riser').click();
    await page.keyboard.press('ArrowRight');
    keyed.push(await section());
    check(`${label}: the Tab key brings the last day, Escape puts it away and then the panel, and elsewhere the arrows go to the next card`, same(keyed, ['€4.50 on Mar 6, 2026', '+€3.50 since Mar 1', false, seen[tiles[tiles.indexOf('Check Riser nonfoil') + 1]]]), keyed);
  }
  await close();

  // In dollars, and in a deck: cards that the collection has in another printing or language, or not at all.
  await page.click('#cur-USD');
  await tile('Check Riser').click();
  await until(() => !!document.querySelector('#card .plot path'));
  const dollars = await section();
  await close();
  await page.click('#cur-EUR');
  check(`${label}: dollars have a curve of their own`, dollars === 'Price over time (non-foil): +$1.00 since Mar 1', dollars);
  await navigate(page, 'decks');
  await page.locator('#results a.deck').first().click();
  await page.waitForSelector('#deckhero h1');
  const inDeck = {};
  for (const name of ['Check Riser', 'Check Still', 'Check Stranger']) {
    await page.locator(`#results a.lay[aria-label*="${name}"]`).click({ position: { x: 40, y: 12 } }); // each covers the next, but for its name
    await until(() => !document.querySelector('#card .wait'));
    inDeck[await card()] = await section();
    await close();
  }
  check(`${label}: for a deck's card, it is the price of the copy in the collection, and says which that is`, same(inDeck, { 'Check Riser': 'Price over time (TST 1, non-foil): +€3.50 since Mar 1', 'Check Still': 'Price over time (Spanish): The same since Mar 1', 'Check Stranger': '' }), inDeck);

  // Without the file, for prices newer than the page, and for a collection without days.
  const D = readCollection(data.collection);
  await navigate(page, 'collection');
  await open(D.value, D);
  await tile('Check Riser').click();
  await until(() => /Try again/.test(document.querySelector('#card .over').textContent));
  const refused = await section();
  fs.writeFileSync(data.prices, JSON.stringify(prices));
  await page.locator('#card .over .linkbtn').click();
  await until(() => !!document.querySelector('#card .plot path'));
  check(`${label}: if the prices can't be had, it says so, and a second try gets them`, refused === 'Price over time (non-foil): GitHub answered with an error (404: Not Found). Try again in a minute. Try again' && (await section()) === COSTS['Check Riser nonfoil'], [refused, await section()]);
  await close();
  await open(D.value.slice(0, 4), D, prices);
  await tile('Check Riser').click();
  await until(() => !!document.querySelector('#card .plot path'));
  const older = [await section(), (await drawn('#card')).points.length];
  await open(undefined, D, prices);
  await tile('Check Riser').click();
  await page.waitForTimeout(200);
  check(`${label}: prices that came after the page was opened wait for the next time, and without days there is no curve`, same(older, ['Price over time (non-foil): +€2.00 since Mar 1', 4]) && (await section()) === '', [older, await section()]);

  // Calendar offsets, including a leap day, an absent day, an ambiguous date
  // and a later snapshot with no quote. Never use an adjacent observation.
  const datesFor = ['2023-12-31', '2024-02-29', '2024-03-22', '2024-03-23', '2024-03-30', '2024-03-31'];
  const series = datesFor.map(day => ({ ...D.value[0], day }));
  const trend = async (dates, eur) => {
    await open(series, D, { days: dates, cards: prices.cards.map(c => ({ ...c, eur: c.finish === 'foil' ? eur.map(() => 99) : eur })) });
    await tile('Check Riser').click();
    await page.waitForSelector('#card .windows:visible');
    return page.locator('#card .windows>div').allInnerTexts();
  };
  const changes = await trend(datesFor, [2, 8, 12, 4, 6, 0]);
  check(label + ': exact 7, 30 and 90 day deltas for this finish', same(changes.map(s => s.replace(/\s+/g, ' ')),
    ['7 days +€2.00 +50%', '30 days −€2.00 -25%', '90 days +€4.00 +200%']), changes);
  await page.locator('#card .windows').scrollIntoViewIfNeeded();
  await shot('daily-windows');
  check(label + ': dated daily source and stale endpoint', /Scryfall.*Daily.*EUR/.test(await text('#card .history')) && (await text('#card .history')).includes('Mar 30, 2024'));
  await close();
  const gaps = await trend([...datesFor, '2024-03-23'], [null, 0, 10, 5, 6, null, 9]);
  check(label + ': duplicates and zero or absent baselines stay unknown', gaps.every(s => s.includes('No quote')));
  await close();

  // A repeated latest day is ambiguous even when the quotes agree. Sort
  // valid days with their original prices and break the line across gaps.
  const mixed = await trend(['2024-03-31', '2024-03-30', '2024-02-30', '2024-04-01', '2024-03-23',
    '2024-03-29', '2024-03-28', '2024-03-22', '2024-03-31'], [9, 3, 8, 10, 4, '7', -1, 2, 9]);
  await until(() => !!document.querySelector('#card .plot path'));
  const curve = await drawn('#card');
  check(label + ': unordered days keep exact prices and reject ambiguous, invalid and future quotes',
    curve.points.length === 3 && same(curve.starts, [0, 2]) && mixed[0].replace(/\s+/g, ' ') === '7 days −€1.00 -25%'
      && (await text('#card .history')).includes('Mar 30, 2024'), [mixed, curve.starts]);
  await close();

  const exact = prices.cards.find(c => c.name === 'Check Riser' && c.finish === 'nonfoil');
  await open(series, D, { days: datesFor, cards: [...prices.cards, { ...exact, eur: datesFor.map(() => 42) }] });
  await tile('Check Riser').click();
  await page.waitForSelector('#card .history:visible');
  check(label + ': duplicate printing and finish rows cannot supply a quote or borrow another finish',
    (await text('#card .history')).includes('No daily Scryfall history') && !await page.locator('#card .plot, #card .windows').count());
  await close();

  // What stands beside the curve has room, for any number of days and any price, on narrower screens too: here each
  // card came so many days ago, and costs so much.
  const crowded = [], spans = { 'Check Riser': [400, 9876], 'Check Four': [2, 12], 'Check Later': [3, .3], 'Check Grower': [13, 100], 'Check Found': [45, .05], 'Check Faller': [100, 1234], 'Check Round': [1300, 2], 'Check Still': [3000, 100] }, all = manyDays(3000);
  const long = prices.cards.filter(c => spans[c.name] && c.finish === 'nonfoil').map(c => {
    const [count, around] = spans[c.name], cost = [...Array(3000 - count).fill(0), ...manyDays(count, around).map(d => d.eur)];
    return { ...c, copies: cost.map(v => +!!v), eur: cost, usd: cost };
  });
  await open(all, { ...D, items: D.items.filter(i => i.finish === 'nonfoil' && long.some(c => c.card === i.card)) }, { days: all.map(d => d.day), cards: long });
  for (const width of phone ? [390, 320] : [1280, 701]) {
    await page.setViewportSize({ width, height: size.height });
    await page.locator('#list .tile').first().click();
    for (let i = 0; i < long.length; i++) {
      if (i) await page.click('#card-next');
      await until(() => { const drawing = document.querySelector('#card .plot svg'); return drawing && Math.abs(drawing.getAttribute('width') - drawing.parentNode.clientWidth) < 1; });
      const { dates, amounts, width: room, points } = await drawn('#card'), order = dates.sort((a, b) => a.left - b.left), over = await page.evaluate(() => { const s = document.querySelector('#card-sheet'); return s.scrollWidth - s.clientWidth; }), name = await card();
      if (over > 0 || await wide() || points.length !== spans[name][0] || order.some((d, i) => i && d.left - order[i - 1].right < 6) || order.some(d => d.left < 0 || d.right > room) || amounts.some((a, i) => a.left < 0 || i && amounts[i - 1].y - a.y < 17)
        || new Set(amounts.map(a => a.says)).size < amounts.length || dates.length < 2 || amounts.length < 3) crowded.push([name, width, over, points.length, amounts.map(a => `${a.says} ${a.left.toFixed(1)} ${a.y.toFixed()}`).join(' '), order.map(d => `${d.says} ${d.left.toFixed()}-${d.right.toFixed()}`).join(' ')]);
    }
    await close();
  }
  await page.setViewportSize(size);
  await tile('Check Riser').click();
  await page.locator('#card .plot').scrollIntoViewIfNeeded();
  await shot('34-price-year');
  check(`${label}: what stands beside the curve has room, for any number of days`, !crowded.length, crowded);
}

// Updates a made-up collection: with a newer export in place of the older one, with a small one beside
// it, which it takes out again, and with new prices.
async function checkUpdate(page, label, data, { shot, wide, hash }) {
  const until = (test, arg, timeout = 15000) => page.waitForFunction(test, arg, { timeout }).then(() => true, () => false);
  const text = selector => page.locator(selector).first().innerText().then(t => t.replace(/\s+/g, ' ').trim(), () => '');
  const button = (name, exact = true) => page.getByRole('button', { name, exact }).click();
  const give = (name, body) => page.setInputFiles('#up-file', { name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) });
  const has = (selector, words) => until(([s, w]) => [...document.querySelectorAll(s)].some(n => n.textContent.replace(/\s+/g, ' ').includes(w)), [selector, words]);
  const shows = words => until(w => document.getElementById('headline').textContent.replace(/\s+/g, ' ').trim().startsWith(w), words, 30000);
  const raw = name => path.join(data.dir, 'data', 'raw', name);
  const files = () => fs.readdirSync(raw('')).sort().join(', ');
  const boxes = () => page.locator('.update fieldset label').evaluateAll(all => all.map(l => `${l.querySelector('input').checked ? '✓' : '–'} ${l.textContent}`).join(', '));
  const changes = () => page.locator('.update .result dl').evaluateAll(all => all.map(dl => [...dl.children].map(c => c.textContent).join(' | ')).join(''));
  const previewed = () => until(() => !!document.querySelector('.update .result .sum'));
  const last = () => data.writes[data.writes.length - 1] || { changed: {} };
  const changed = () => Object.entries(last().changed).sort().map(([f, sha]) => `${sha ? 'saves' : 'deletes'} ${f}`).join(', ');
  const today = new Date().toISOString().slice(0, 10), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const [older, scans] = Object.keys(EXPORTS);

  check(`${label}: the collection adds up its exports, without the cards on ManaBox lists`, await shows('63 cards'), await text('#headline'));
  await page.click('#to-update');
  check(`${label}: Update opens a view of its own`, (await hash()) === '#update' && (await page.isVisible('#results .dropbox button')) && !(await page.isVisible('#headline'))
    && (await page.getAttribute('#tab-update', 'aria-current')) === 'page');
  check(`${label}: it says what the collection is built from`, (await text('.update .files')) === `${scans} 3 cards Take it out ${older} 60 cards Take it out`, await text('.update .files'));
  check(`${label}: and what the build noticed`, /left out the 4 cards on ManaBox lists \(Wishes\)/.test(await text('.update .noted .warn')), await text('.update .noted'));
  check(`${label}: updating the collection fits the screen`, !(await wide()));
  await shot('21-update');

  // Files that hold no collection, and the export that is here already.
  for (const [what, name, body, says] of [
    ['a picture', 'photo.png', [137, 80, 78, 71, 0, 0, 0, 13], "It isn't a CSV or JSON file."],
    ['a deck list', 'deck.txt', '1 Check Elf\n4 Check Cat\n', 'deck.txt looks like a deck list'],
    ['a table of other things', 'prices.csv', 'Date,Price\n2026-01-02,1\n', 'no column with the names'],
    ['half a file', 'half.json', '[{"name": "Check Elf"', "It isn't valid JSON."],
    ['an empty export', 'empty.csv', moxfield([]), 'There are no cards in it.'],
    ['partly readable CSV', 'bad.csv', 'Name,Count\nValid,2\nCheck,0x10\n', 'quantity at CSV row 3'],
    ['fractional JSON', 'bad.json', '[{"name":"A","qty":1},{"name":"B","count":1.9}]', 'quantity at JSON entry 2'],
    ['conflicting aliases', 'bad.csv', 'Name,Qty,Copies\nCheck,1,2\n', 'quantity at CSV row 2'],
    ['the same export', 'again.csv', EXPORTS[older], `This export is in the collection already, as ${older}.`],
  ]) {
    await give(name, body);
    check(`${label}: ${what} is not taken, and the page says why`, (await has('.estatus.bad', says)) && !(await page.isVisible('.update .result')), await text('.estatus'));
  }

  await give('deck.txt', '1 Check Elf\n4 Check Cat\n');
  await button('Import it as a deck');
  check(`${label}: and a deck list goes to where decks are imported`, (await until(() => location.hash === '#decks/new')) && (await has('#results .erow', 'Check Cat')), await hash());
  await page.goBack();
  await until(() => !!document.querySelector('.update .dropbox'));

  // Odd exports, which the page and mtg-data's build must read as the same cards. Without a check mark,
  // what the page says is added is all that it read.
  const odd = [
    ['odd.csv', '\ufeffsep=;\r\n\r\nCard Name;Qty;Edition;Number;Printing;Binder Type;Notes\r\n"Check Elf";2;TST;2;foil;binder;"two\r\nlines; and ""quotes"""\r\n Check Cat ;;tst;3;;LIST;\r\n'
      + 'Check Half // Check Other Half; "1,0";tst;6;Etched;;\r\nCheck Rock;0;tst;7;;;\r\n;3;tst;7;;;\r\nCheck Plains;0;tst;12;;;\r\n\r\nCheck Elf;1;Check Set;2;normal'],
    ['odd.json', JSON.stringify({ version: 3, binders: [
      { name: 'Trades', type: 'binder', cards: [{ quantity: 2, foil: true, card: { name: 'Check Elf', set: 'tst', collector_number: 2 } }, { count: 0, name: 'Check Rock', set: 'tst' }, { name: 'Check Cat', setCode: 'TST', colors: ['G'] }] },
      { name: 'Wishes', type: 'list', cards: [{ quantity: 4, name: 'Check Titan', set: 'tst' }] }, { name: 'Notes', entries: [{ name: 'Not a card' }] }] })],
    ['later.csv', manabox([[2, 2, 'foil', 'near_mint', 'en', 'Later', 'list']])],
    ['moxfield_wants.csv', moxfield([[1, 21]])],
  ];
  const meant = await data.readExports(odd), read = [];
  for (const [name, body] of odd) {
    await give(name, body);
    await has('.update div.files', name);
    await previewed();
    for (const box of await page.locator('.update fieldset input').all()) await box.uncheck();
    const [title, list = ''] = (await changes()).split(' | ');
    read.push(Object.fromEntries(title.startsWith('Added') ? list.split(', ').map(c => { const [n, qty = '1'] = c.split(' ×'); return [n, +qty]; }) : []));
    const doubt = { 'later.csv': 'It is a ManaBox list', 'moxfield_wants.csv': 'cards you want' }[name];
    if (doubt) check(`${label}: ${name} has cards you may not have, and the page says so`, await has('.update .result .warn', doubt), await text('.update .result'));
  }
  check(`${label}: the page reads exports as mtg-data's build does`, meant.length === odd.length && meant.every((m, i) => Object.keys(m).length > 0 && JSON.stringify(Object.entries(m).sort()) === JSON.stringify(Object.entries(read[i]).sort())), { meant, read });

  // A newer export, in place of the older one: two cards more, two gone, and three in another way.
  const newer = 'moxfield_haves_2026-02-03-0405Z.csv', body = '\ufeff' + moxfield([[4, 2], [3, 3], [3, 4], [1, 5], [1, 6], [2, 7, 'foil'], [1, 9], [1, 10, 'foil', 'Played'], [20, 12], [20, 13], [2, 14], [1, 1], [3, 17]]);
  await give(newer, body);
  await has('.update div.files', newer);
  await previewed();
  check(`${label}: a newer export replaces the older one of the same cards, and no other`, (await boxes()) === `– ${scans} 3 cards, ✓ ${older} 60 cards`, await boxes());
  check(`${label}: before saving, the page shows what changes`, (await text('.update .sum')) === 'The collection goes from 63 to 65 cards.'
    && (await changes()) === 'Added: 4 cards | Check Chief, Check Foothills ×3 | Gone: 2 cards | Check Rite, Check Titan | Changed: 3 cards, in printing, finish, language or condition | Check Rock ×2, Check Shock',
  [await text('.update .sum'), await changes()]);
  await page.click('#cur-USD');
  await page.click('#cur-EUR');
  check(`${label}: the preview fits the screen, and stays when the currency changes`, !(await wide()) && (await page.isVisible('.update .sum')));
  await shot('22-update-preview');
  await page.locator('.update fieldset label').nth(1).click();
  check(`${label}: with both kept, it says that most cards would count twice`, (await text('.update .sum')) === 'The collection goes from 63 to 125 cards.' && (await has('.update .result .warn', 'Most of these cards are here already')), await text('.update .result'));
  await page.locator('.update fieldset label').nth(1).click();

  // Saving it: first with a token that can only read, then with one that can write, while the branch moves.
  await button('Update the collection');
  check(`${label}: a token that can only read asks for one that can save`, (await has('.estatus.bad', "GitHub won't let it save")) && !data.writes.length, await text('.estatus'));
  data.moves = 1;
  data.takes = 5000; // so that the page looks once before the build is there
  await page.fill('.estatus input', WRITER);
  await button('Use this token');
  check(`${label}: saving goes back to the collection, which says that it is on its way`, (await until(() => location.hash === '')) && (await has('#saving', 'Updating the collection.')), await text('#saving'));
  await shot('23-update-saving');
  check(`${label}: one commit puts the new export in place of the older one, and asks for new prices`, data.writes.length === 1 && !data.moves
    && last().message === `Update the collection from ${newer}` && changed() === `deletes data/raw/${older}, saves data/raw/${newer}, saves data/refresh.txt`, data.writes);
  check(`${label}: the export is saved as it is`, fs.readFileSync(raw(newer), 'utf8') === body && fs.readFileSync(path.join(data.dir, 'data', 'refresh.txt'), 'utf8').startsWith(`New prices wanted on ${today} at `));
  check(`${label}: once it is built, the page shows it by itself, and says so`, (await shows('65 cards')) && (await has('#saving', 'The collection is updated.')), await text('#saving'));
  data.takes = 1500;
  await page.click('#saving a');
  check(`${label}: with a way to what the build noticed, and prices that are of today`, (await hash()) === '#update' && (await text('.update .files')).includes(newer)
    && (await page.locator('.update .prices button').isDisabled()) && /New ones come by themselves tomorrow\./.test(await text('.update .prices')), await text('.update .prices'));

  // Exports that change on GitHub before it is saved.
  await give('Few.csv', manabox([[1, 2], [1, 3]]));
  await previewed();
  fs.writeFileSync(raw('Elsewhere.csv'), manabox([[1, 18]]));
  await button('Update the collection');
  check(`${label}: exports that changed meanwhile are shown before anything is saved`, (await has('.estatus.bad', 'changed meanwhile')) && data.writes.length === 1
    && (await boxes()) === `– Elsewhere.csv 1 card, – ${scans} 3 cards, – ${newer} 62 cards`, [await text('.estatus'), await boxes()]);
  fs.unlinkSync(raw('Elsewhere.csv'));
  await button('Cancel');
  check(`${label}: Cancel leaves everything as it was`, (await page.isVisible('.update .dropbox')) && !(await text('.estatus')) && data.writes.length === 1);

  // An export of a few cards, with the name of one that stays, dropped on the collection.
  await navigate(page, 'collection');
  const drop = await page.evaluateHandle(([name, text]) => {
    const files = new DataTransfer();
    files.items.add(new File([text], name));
    return files;
  }, [scans, manabox([[2, 20], [1, 21, 'foil']])]);
  await page.dispatchEvent('#results', 'dragover', { dataTransfer: drop });
  const invited = await page.evaluate(() => getComputedStyle(document.body, '::after').content);
  await page.dispatchEvent('#results', 'drop', { dataTransfer: drop });
  await previewed();
  check(`${label}: a file dropped on the collection opens there, and is added beside the others`, invited.includes('Drop the export here') && (await hash()) === '#update'
    && (await boxes()) === `– ${scans} 3 cards, – ${newer} 62 cards` && (await text('.update .sum')) === 'The collection goes from 65 to 68 cards.', { invited, boxes: await boxes(), sum: await text('.update .sum') });
  await page.locator('.update fieldset label').nth(1).click();
  check(`${label}: it warns when most cards would go`, await has('.update .result .warn', '62 cards of 65 go.'), await text('.update .result'));
  await page.locator('.update fieldset label').nth(1).click();
  await button('Update the collection');
  check(`${label}: it is saved under a name of its own`, (await shows('68 cards')) && changed() === 'saves data/raw/ManaBox_Collection 2.csv', [changed(), files()]);
  // Every card costs €0.10, but foils and the cards that are new here have no price: this build can't ask for one. An Elf
  // costs half of that since the new prices, and there were four.
  const worth = readCollection(data.collection).value.map(d => [d.day, d.cards, d.eur, d.eur_from_prices].join(' '));
  check(`${label}: a build adds up what the collection is worth that day, and the page says what changed`, same(worth, ['2026-01-02 63 6.2 0', `${today} 68 5.6 -0.2`])
    && (await page.locator('#trend').textContent()) === 'Value over time: −€0.60 since Jan 2', [worth, await page.locator('#trend').textContent()]);
  await page.click('#trend');
  await until(() => !!document.querySelector('.moves .cols'));
  const moved = await page.locator('.moves .cols').innerText().then(t => t.replace(/\s+/g, ' ').trim(), () => '');
  check(`${label}: and which card's price made the change`, moved === 'Rose the most No card Fell the most −€0.20 from 1 card Check Elf −€0.20 TST 2 €0.10 → to €0.05 ×4', moved);
  await page.click('.worth .back');
  await page.click('#to-update');
  await button('Take it out: ManaBox_Collection 2.csv');
  await button('Keep it');
  check(`${label}: an export is only taken out after a yes`, !(await text('.estatus')) && data.writes.length === 2);
  await button('Take it out: ManaBox_Collection 2.csv');
  await shot('24-update-take-out');
  await page.locator('.estatus').getByRole('button', { name: 'Take it out' }).click();
  check(`${label}: and then its cards go`, (await shows('65 cards')) && changed() === 'deletes data/raw/ManaBox_Collection 2.csv' && files() === `${scans}, ${newer}`, [changed(), files()]);

  // New prices alone, once these are old, on a page that opens at this view.
  await page.click('#to-update');
  await data.age();
  await page.reload();
  await until(() => !!document.querySelector('.update .prices'));
  const price = await text('#pricedate');
  check(`${label}: older prices say that new ones come by themselves, and can be asked for at once`, /New ones come by themselves every day\./.test(await text('.update .prices'))
    && (await page.locator('.update .prices button').isEnabled()), await text('.update .prices'));
  await shot('25-update-old-prices');
  await button('Update the prices');
  check(`${label}: new prices are asked for, and the page says that they are on their way`, (await has('#saving', 'Updating the prices.')) && changed() === 'saves data/refresh.txt', [await text('#saving'), changed()]);
  check(`${label}: and shows them once they are here`, (await until(old => document.getElementById('pricedate').textContent !== old, price, 30000)) && (await has('#saving', 'The prices are updated.')), [price, await text('#pricedate'), await text('#saving')]);
  await data.building;
}

async function checkWants(page, label, data, { shot, wide, hash }) {
  const { tst } = albumExample();
  const card = n => tst.cards.find(c => c.collector_number === n);
  const item = n => ({ set: 'tst', id: card(n).id, name: card(n).name, number: n });
  const refs = { version: 1, date: '2026-11-23', cards: [
    [card('1').id, 999, null, null], [card('2').id, null, 220, null],
    [card('10').id, 115, 900, 123], [card('2a').id, 888, null, null],
  ] };
  data.albums = new Map([['docs/sets/tst.json', tst], ['docs/set-prices.json', refs]]);
  data.albums.set('data/prices.json', { days: ['2026-02-27', '2026-03-06'], cards: [
    { card: card('1').id, finish: 'nonfoil', eur: [1, 100] },
    { card: card('10').id, finish: 'nonfoil', eur: [1, 1.25] },
    { card: card('10').id, finish: 'foil', eur: [1, 50] },
  ] });
  const status = (what, ok) => check(label + ': ' + what, ok);
  const rows = page.locator('.want-row'), cost = page.locator('#album-cost'), summary = page.locator('.want-summary');
  const toggle = page.locator('#want-panel button').first(), panel = page.locator('#want-panel');
  const filter = name => page.locator('#wants .seg button').filter({ hasText: name });
  const close = async () => { await page.click('#card-close'); await page.waitForTimeout(150); };
  const tile = n => page.locator('#album-grid [data-number="' + n + '"]');
  const saved = text => page.waitForFunction(t => {
    const b = document.querySelector('#want-panel button');
    return b && !b.disabled && b.textContent.includes(t);
  }, text);
  const reload = () => page.getByRole('button', { name: 'Refresh list' }).click();
  let file = { version: 1, items: [] }, puts = 0, reads = 0, fail = 0, offline = false, invalid = false;
  let readError = false, loseReply = false;
  // Emulate the private Contents API, including the file revision supplied by a second device.
  await page.route('**/contents/data/wantlist.json*', async route => {
    const req = route.request(), headers = { 'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Accept, Content-Type', 'Access-Control-Allow-Methods': 'GET, PUT' };
    const send = (status, json) => route.fulfill({ status, headers, json });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (offline) return route.abort();
    const bytes = () => Buffer.from(JSON.stringify(file));
    if (req.method() === 'GET') {
      reads++;
      if (readError) return send(503, {});
      return send(200, { sha: blobSha(bytes()), encoding: 'base64',
        content: (invalid ? Buffer.from('{"version":2}') : bytes()).toString('base64') });
    }
    puts++;
    const body = req.postDataJSON();
    if (req.method() !== 'PUT' || body.branch !== 'master' || !body.sha) return send(400, {});
    if (fail || body.sha !== blobSha(bytes())) return send(fail || 409, {});
    file = JSON.parse(Buffer.from(body.content, 'base64').toString());
    if (loseReply) return route.abort(); // the file changed, but the browser cannot know that yet
    return send(200, { content: { sha: blobSha(bytes()) } });
  });
  status('no eager reads', !data.traffic.some(r => /wantlist|set-prices/.test(r.url())));
  await navigate(page, 'sets');
  await cost.getByText(/3[.,]35/).waitFor();
  status('one per missing slot, EUR, foil fallback, omissions and date', /3 unpriced.*1 foil/.test(await cost.innerText())
    && /2026/.test(await cost.innerText()) && !(await wide()));
  await page.selectOption('#album-scope', 'main');
  status('scope changes cost', /2[.,]20.*2 unpriced/.test(await cost.innerText()));
  await page.selectOption('#album-scope', 'all');
  await page.fill('#album-q', '#10');
  status('search leaves estimate alone', /3[.,]35/.test(await cost.innerText()));
  await tile('10').click();
  await saved('Add');
  status('another number of the same card is missing with the exact product link',
    /Missing/.test(await panel.innerText()) && (await panel.locator('a').getAttribute('href')) === 'https://www.cardmarket.com/en/Magic/Products?idProduct=123');
  await page.waitForSelector('#card .windows');
  status('past daily price for this missing number stays separate from weekly reference',
    /25%/.test(await page.innerText('#card .windows')) && /1[.,]25/.test(await page.innerText('#card .history')));
  file.items.push(item('2a')); // another client saved the translated slot
  await toggle.click();
  await saved('Remove');
  status('a conflict preserves the other edit and replays just the add', puts === 2 && reads === 2
    && file.items.map(i => i.number).join(',') === '2a,10' && file.items[1].id === card('10').id);
  await shot('card');
  await close();
  status('grid marks the exact target', /on Wantlist/.test(await tile('10').getAttribute('aria-label')));
  await page.fill('#album-q', '');
  await tile('A-1').click();
  await saved('Add');
  await page.waitForSelector('#card .history');
  status('no history borrowed from a different slot', /No daily/.test(await page.innerText('#card .history')));
  status('unpriced and no product', /Unpriced/.test(await panel.innerText()) && !(await panel.locator('a').count()));
  await toggle.click();
  await saved('Remove');
  await close();
  await page.click('#want-link');
  await rows.first().waitFor();
  status('list excludes acquired cards from the subtotal', await hash() === '#wantlist' && await rows.count() === 3
    && /2 missing.*1[.,]15.*1 unpriced/.test(await summary.innerText()) && !(await page.locator('.want-open em').count()));
  const original = page.viewportSize();
  for (const width of original.width === 390 ? [320, 375, 390] : [1280]) {
    await page.setViewportSize({ ...original, width });
    status('rows and filters fit at ' + width, !(await wide()) && await page.locator('#wants').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
    await shot('list-' + width);
  }
  await rows.filter({ hasText: '#10 ·' }).locator('.want-open').click();
  await page.waitForSelector('#card .windows');
  status('Wantlist reuses exact history without fetching again', data.asked === 1 && /25%/.test(await page.innerText('#card .windows')));
  await close();
  await filter('Owned').click();
  status('localized copy acquired by exact number', await rows.count() === 1 && /#2a.*Owned/.test(await rows.innerText()));
  await rows.locator('.want-open').click();
  await saved('Remove');
  status('translated panel still references the catalog ID', /8[.,]88/.test(await panel.innerText()));
  await toggle.click();
  await saved('Add');
  await close();
  await filter('Missing').click();
  status('removal survives closing the panel', await rows.count() === 2 && file.items.length === 2);
  fail = 403;
  await rows.first().locator('.btn').click();
  await page.locator('#wants').getByText(/Not saved/).waitFor();
  status('read-only access retains list', await rows.count() === 2 && file.items.length === 2);
  fail = 0;
  offline = true;
  await reload();
  await page.locator('#wants').getByText(/Refresh failed/).waitFor();
  status('offline keeps cached entries readable', await rows.count() === 2 && await rows.first().locator('.btn').isDisabled());
  offline = false;
  invalid = true;
  await reload();
  await page.locator('#wants').getByText(/Refresh failed/).waitFor();
  status('unknown schema is protected', await rows.first().locator('.btn').isDisabled());
  invalid = false;
  await reload();
  await page.waitForSelector('.want-row .btn:enabled');
  const before = puts;
  fail = 409;
  await rows.first().locator('.btn').click();
  await page.locator('#wants').getByText(/Could not confirm/).waitFor();
  status('bounded conflict retries', puts === before + 3 && file.items.length === 2);
  fail = 0;
  await reload();
  await page.waitForSelector('.want-row .btn:enabled');
  file.items.push(item('10★'));
  await rows.filter({ hasText: '#10 ·' }).locator('.btn').click();
  await page.waitForFunction(() => document.querySelectorAll('.want-row').length === 1);
  status('concurrent remove preserves the star variant', file.items.length === 2 && file.items.some(i => i.number === '10★'));
  status('one snapshot and no external credentials, pricing API or marketplace traffic',
    data.traffic.filter(r => r.url().includes('set-prices')).length === 1 && data.traffic.every(r =>
      (!r.headers().authorization || new URL(r.url()).origin === 'https://api.github.com') &&
      !r.url().includes('cardmarket.com') && (!r.url().includes('api.scryfall.com') || r.url().endsWith('/rulings'))));
  data.albums.delete('docs/set-prices.json');
  await page.reload();
  await page.getByText(/Prices unavailable/).first().waitFor();
  status('cold load at the saved URL without prices', await rows.count() === 2 && await hash() === '#wantlist');
  data.albums.set('docs/set-prices.json', refs);
  await page.getByRole('button', { name: 'Retry prices' }).click();
  await summary.getByText(/2026/).waitFor();
  status('unknown prices are never shown as zero', /1 unpriced/.test(await summary.innerText()) && !/0[.,]00/.test(await summary.innerText()));
  const previousReads = reads, previousPuts = puts;
  readError = true;
  await reload();
  await page.locator('#wants').getByText(/Refresh failed/).waitFor();
  status('503 keeps the last list and waits for an explicit refresh',
    reads === previousReads + 1 && puts === previousPuts && await rows.count() === 2);
  readError = false;
  await reload();
  await page.waitForSelector('.want-row .btn:enabled');
  loseReply = true;
  await rows.first().locator('.btn').click();
  await page.locator('#wants').getByText(/Could not confirm/).waitFor();
  status('a lost PUT reply blocks further edits without replaying the change',
    puts === previousPuts + 1 && file.items.length === 1 && await rows.first().locator('.btn').isDisabled());
  loseReply = false;
  await reload();
  await page.waitForSelector('.want-row .btn:enabled');
  status('refresh confirms the saved change without a second PUT',
    puts === previousPuts + 1 && reads === previousReads + 3 && await rows.count() === 1);
  await navigate(page, 'collection');
  status('returns to the collection', await page.isVisible('#list .tile'));
}

async function checkSets(page, label, data, { shot, wide, hash }) {
  const { tst, big, alt } = albumExample();
  data.albums = new Map([['docs/sets/tst.json', tst], ['docs/sets/big.json', big]]);
  const tab = page.locator('#tab-sets'), picker = page.locator('#album-set'), scope = page.locator('#album-scope');
  const grid = page.locator('#album-grid'), tiles = grid.locator('.album-card'), search = page.locator('#album-q');
  const tile = number => grid.locator('[data-number="' + number + '"]');
  const filter = name => page.locator('#album-filters button[data-filter=' + name + ']');
  const count = async () => (await page.locator('#album-progress').innerText()).replace(/\s/g, '');
  const numbers = () => tiles.evaluateAll(rows => rows.map(a => a.dataset.number).join(' '));
  const catalogs = () => data.traffic.filter(r => r.url().includes('/contents/docs/sets/'));
  const api = () => data.traffic.filter(r => new URL(r.url()).hostname === 'api.scryfall.com');
  const ready = number => tile(number).waitFor({ state: 'visible' });
  const result = async (term, expected) => {
    await search.fill(term);
    await page.waitForFunction(expected => [...document.querySelectorAll('#album-grid .album-card')].map(a => a.dataset.number).join(' ') === expected, expected);
  };
  const status = (what, ok, detail) => check(label + ': ' + what, ok, detail);
  const columns = () => grid.evaluate(g => getComputedStyle(g).gridTemplateColumns.split(' ').length);
  const phone = page.viewportSize().width === 390;
  const panel = page.locator('dialog#card');
  const previous = await page.locator('#headline').innerText();
  status('Collection loads without a single set request', !catalogs().length);
  await page.click('#menu-toggle');
  await page.focus('#tab-decks');
  await page.keyboard.press('Tab');
  status('About follows Decks by keyboard', await page.isVisible('#tab-about:focus'));
  await page.keyboard.press('Enter');
  status('About opens with focus on its heading', await hash() === '#about' && await page.title() === 'About · Magic collection'
    && await page.isVisible('#results h1:focus') && await page.locator('#tabs [aria-current]').getAttribute('id') === 'tab-about');
  const original = page.viewportSize();
  for (const width of phone ? [390, 320, 375, 430, 481] : [1280, 761]) {
    await page.setViewportSize({ ...original, width });
    await page.click('#menu-toggle');
    status('About and menu fit at ' + width + 'px', !(await wide())
      && await page.locator('.top a, .top button').evaluateAll(links =>
        links.every(a => a.offsetHeight >= 44 && a.scrollWidth <= a.clientWidth + 1
          && a.getBoundingClientRect().left >= 0 && a.getBoundingClientRect().right <= innerWidth)));
    await page.keyboard.press('Escape');
    if (width === 320 || width === 1280) await shot('about');
  }
  await page.setViewportSize(original);
  await page.goBack();
  status('Back from About restores Collection', await page.getAttribute('#tab-collection', 'aria-current') === 'page' && await page.isVisible('#list .tile'));
  await page.goForward();
  status('Forward restores About', await page.getAttribute('#tab-about', 'aria-current') === 'page');
  await navigate(page, 'sets');
  await ready('1');
  status('the Sets tab opens an album and is the current page', (await hash()).startsWith('#sets') && await tab.getAttribute('aria-current') === 'page'
    && await picker.inputValue() === 'tst' && await page.locator('#album-title').innerText() === tst.name);
  const options = await picker.locator('option').evaluateAll(opts => opts.map(o => o.value).sort());
  status('only sets with verified copies can be chosen', options.join(' ') === 'alt big tst', options);
  status('only that private JSON was requested', catalogs().length === 1 && catalogs()[0].url().endsWith('/contents/docs/sets/tst.json?ref=master'));
  status('All printings starts in natural collector number order, with symbols intact',
    await scope.inputValue() === 'all' && await numbers() === '1 2 2a 3 4 10 10★ A-1', await numbers());
  const progress = await page.locator('#album-fill').evaluate(el => el.offsetWidth / el.parentElement.offsetWidth);
  status('progress counts numbers and agrees with the bar and percentage', await count() === '3/8'
    && (await page.locator('#album-percent').innerText()) === '37.5%' && Math.abs(progress - .375) < .01, [await count(), progress]);
  status('the three filter counts agree with the progress', (await page.locator('#album-filters span').allTextContents()).join(' ') === '8 3 5');
  status('quantities combine languages and finishes and leave out name-only guesses', /5 owned/.test(await tile('1').innerText())
    && /1 owned/.test(await tile('2a').innerText()) && /Missing/.test(await tile('3').innerText()));
  status('another printing of the same card and a deck entry are missing', /Missing/.test(await tile('10').innerText()) && /Missing/.test(await tile('4').innerText()));
  status('catalog text cannot insert HTML', (await tile('A-1').innerText()).includes('<em>literal</em>') && !(await tile('A-1').locator('em').count()));
  status('numbers and ownership have accessible labels', /#1 .*5 owned/.test(await tile('1').getAttribute('aria-label'))
    && /#2 .*Missing/.test(await tile('2').getAttribute('aria-label')) && await tile('2').getAttribute('aria-haspopup') === 'dialog');
  status('owned pictures load lazily from the image CDN', await grid.locator('.owned img').evaluateAll(imgs =>
    imgs.length === 3 && imgs.every(img => img.loading === 'lazy' && img.src.startsWith('https://cards.scryfall.io/'))));
  status('missing slots use grey catalog cards without altering artwork', await grid.locator('.missing .album-blank').evaluateAll(blanks =>
    blanks.length === 5 && blanks.every(el => getComputedStyle(el).filter === 'grayscale(1)' && !el.querySelector('img'))));
  status('the album fits and has three columns on a phone', !(await wide()) && (phone ? await columns() === 3 : await columns() > 3));
  await shot('album');
  if (phone) {
    await page.setViewportSize({ width: 320, height: 660 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.click('#menu-toggle');
    status('the dark album also fits at 320px', !(await wide()) && await columns() === 3 && await page.locator('#tabs a, #album-controls button').evaluateAll(nodes =>
      nodes.every(n => n.getBoundingClientRect().right <= innerWidth && n.getBoundingClientRect().left >= 0 && n.scrollWidth <= n.clientWidth + 1)));
    await page.keyboard.press('Escape');
    await shot('narrow');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
  }
  await filter('owned').click();
  status('Owned filters numbers and leaves the denominator alone', await numbers() === '1 2a 10★' && await count() === '3/8' && await filter('owned').getAttribute('aria-pressed') === 'true');
  await filter('missing').click();
  status('Missing leaves out every owned number', await numbers() === '2 3 4 10 A-1');
  const legendary = page.locator('#album-legendary');
  await legendary.check();
  status('Legendary finds a missing back face without changing progress', await numbers() === '2' && await count() === '3/8');
  await legendary.uncheck();
  await filter('all').click();
  await scope.selectOption('main');
  status('Main set uses the printed range only, excluding suffixes and variants', await numbers() === '1 2 3 4' && await count() === '1/4');
  await scope.selectOption('all');
  await result('compass', '1 10');
  status('search updates all three filter counts but keeps the progress', (await page.locator('#album-filters span').allTextContents()).join(' ') === '2 1 1' && await count() === '3/8');
  await result('#2', '2');
  await result('#10★', '10★');
  await result('basic land', '2a');
  await result('montaña', '2a');
  status('search understands translated names as well as numbers, names and types', await numbers() === '2a');
  await result('not in this album', '');
  status('an empty search keeps the album total', await count() === '3/8');
  await result('', '1 2 2a 3 4 10 10★ A-1');
  status('search, scope and filters make no further requests for data', catalogs().length === 1 && !api().length && !data.asked);

  await filter('missing').click();
  await tile('2').press('Enter');
  await panel.waitFor();
  const missing = await panel.innerText();
  status('a missing card opens by keyboard with both faces, its number and no copies',
    ['#2', 'Front of the card.', 'Back of the card.', 'No copies'].every(s => missing.includes(s)), missing);
  await panel.getByRole('button', { name: 'Turn over' }).click();
  status('the picture can be turned over', (await panel.locator('.pic img').getAttribute('src')).includes('/back/'));
  await shot('missing');
  await page.keyboard.press('ArrowRight');
  status('the panel follows the filtered list and never claims a guessed printing',
    await page.locator('#card-name').innerText() === 'Check Guessed' && (await panel.innerText()).includes('No copies'));
  await page.goBack();
  await panel.waitFor({ state: 'hidden' });
  status('Back closes the panel and keeps the selected filter', await numbers() === '2 3 4 10 A-1');
  await tile('10').click();
  const other = await panel.innerText();
  status('a missing variant names which printing is actually owned', other.includes('Missing this printing') && other.includes('TST 1') && other.includes('#10'), other);
  await page.goBack();
  await panel.waitFor({ state: 'hidden' });
  await tile('A-1').click();
  status('off-site catalog URLs are ignored and the panel still works', !(await panel.locator('.pic img, a.out').count())
    && !(await tile('A-1').getAttribute('href')).includes('other.invalid') && (await panel.innerText()).includes('No copies'));
  await page.goBack();
  await panel.waitFor({ state: 'hidden' });
  await filter('owned').click();
  await tile('1').click();
  const mine = await panel.innerText();
  status('an owned card has the verified copies in both languages', mine.includes('5 copies') && mine.includes('Spanish') && mine.includes('Foil'), mine);
  await page.goBack();
  await panel.waitFor({ state: 'hidden' });
  await filter('all').click();

  // Hold a response while switching sets. It must not replace the next album.
  const slow = /\/docs\/sets\/big\.json\?/;
  let release;
  const held = new Promise(done => { release = done; });
  await page.route(slow, r => held.then(() => r.fallback()));
  await legendary.check();
  const request = page.waitForRequest(slow);
  await picker.selectOption('big');
  const waiting = await request;
  await picker.selectOption('tst');
  await ready('1');
  release();
  status('switching sets clears Legendary', !(await legendary.isChecked()) && await tiles.count() === 8);
  const response = await waiting.response();
  if (response) await response.finished();
  await page.unroute(slow);
  await shot('returned');
  status('a late response does not replace the chosen album', await picker.inputValue() === 'tst' && await count() === '3/8');
  await picker.selectOption('big');
  await ready('1');
  status('a large album renders in batches and counts all its cards', await count() === '1/333' && await tiles.count() < 333 && await tiles.count() > 0);
  status('an unknown printed size offers no misleading main range', !(await scope.isVisible()) || await scope.isDisabled() || !(await scope.locator('option[value=main]:enabled').count()));
  await result('#319', '319');
  status('search finds a card beyond the first batch', (await tile('319').innerText()).includes('1 owned'));
  await search.fill('');
  await ready('1');
  const initial = await tiles.count();
  await page.locator('#album-more').scrollIntoViewIfNeeded();
  await page.waitForFunction(n => document.querySelectorAll('#album-grid .album-card').length > n, initial);
  status('scrolling renders the next batch without another catalog request', await tiles.count() > initial && catalogs().filter(r => slow.test(r.url())).length === 1);

  await picker.selectOption('alt');
  const retry = page.locator('#album-retry');
  await retry.waitFor();
  status('a missing catalog clears stale results and offers a retry', !(await tiles.count()) && await picker.isEnabled() && !(await wide()));
  await shot('absent');
  const invalid = [
    ['the wrong code', tst],
    ['a duplicate number', { ...alt, cards: [...alt.cards, ...alt.cards] }],
    ['a malformed face', { ...alt, cards: [{ ...alt.cards[0], faces: [null] }] }],
    ['an incomplete list', { ...alt, count: 2 }],
  ];
  for (const [why, bad] of invalid) {
    data.albums.set('docs/sets/alt.json', bad);
    const reply = page.waitForResponse(r => r.url().includes('/alt.json'));
    await retry.click();
    await (await reply).finished();
    await retry.waitFor();
    status('a catalog with ' + why + ' is rejected', !(await tiles.count()) && await picker.inputValue() === 'alt');
  }
  data.albums.set('docs/sets/alt.json', alt);
  await retry.click();
  await ready('2');
  status('an explicit retry recovers once a valid catalog exists', await count() === '1/1' && await hash() === '#sets/alt');
  await navigate(page, 'decks');
  await page.goBack();
  await ready('2');
  status('Back from Decks restores the selected set from the cache', await picker.inputValue() === 'alt' && catalogs().filter(r => r.url().includes('/alt.json')).length === 2 + invalid.length);
  await page.reload();
  await ready('2');
  status('the saved address reopens this set', await picker.inputValue() === 'alt' && await count() === '1/1');
  await navigate(page, 'collection');
  status('returning to Collection preserves its figures', await hash() === '' && await page.locator('#headline').innerText() === previous && !(await wide()));
  if (await page.isVisible('#show-filters')) await page.click('#show-filters');
  await page.selectOption('#set', 'big');
  await navigate(page, 'sets');
  await ready('1');
  status('a set chosen in Collection opens directly in Sets', await picker.inputValue() === 'big' && await count() === '1/333');
  await page.goBack();
  status('Back to Collection keeps that set filter', await page.inputValue('#set') === 'big' && await page.locator('#list .tile').count() === 1);
  const total = catalogs().length;
  await page.goto('https://jacagi.github.io/mtg/#sets/dck');
  await page.locator('#album-message').waitFor();
  status('an unowned set named in the address never causes a request', catalogs().length === total && !(await tiles.count()) && await picker.isEnabled()
    && (await page.locator('#album-message').innerText()).includes('not in your collection'));
  status('the only Scryfall API calls are the existing on-demand rulings', api().length > 0 && api().every(r => /^\/cards\/[^/]+\/rulings$/.test(new URL(r.url()).pathname)));
  status('only GitHub gets the credential and browsing never writes', !data.writes.length && data.traffic.every(r =>
    !r.url().includes(READER) && !r.postData() && (!r.headers().authorization || new URL(r.url()).origin === 'https://api.github.com')));
}

async function checkRulings(page, label, data, { shot, wide }) {
  const calls = [];
  page.on('request', r => { if (/\/cards\/[^/]+\/rulings$/.test(r.url())) calls.push(r); });
  const notes = page.locator('#card .rulings');
  const open = async name => {
    await page.locator('#list .tile').filter({hasText: name}).click();
    await page.waitForSelector('#card[open]');
  };
  const close = async () => {
    await page.click('#card-close');
    await page.waitForSelector('#card[open]', {state: 'hidden'});
    await page.waitForTimeout(100);
  };
  await open('Check A Notes');
  await notes.waitFor({state: 'visible'});
  check(`${label}: official rules appear below card text`, (await notes.locator('h3').innerText()) === 'Rules & interactions' && await notes.locator('> ul li').count() === 2);
  check(`${label}: the visible preview contains the newest official interaction notes`, (await notes.locator('> ul').innerText()).includes('Interaction one') && (await notes.locator('> ul').innerText()).includes('Interaction two'));
  check(`${label}: additional rulings are collapsed, deduplicated and editorial remarks excluded`, (await notes.locator('summary').innerText()) === 'More rulings (1)' && !(await notes.locator('details ul').isVisible()));
  await notes.locator('summary').click();
  check(`${label}: extra rulings expand and API text cannot inject markup`, (await notes.locator('details li').innerText()).includes('<b>literal text</b>') && await notes.locator('details b').count() === 0);
  check(`${label}: rulings fit the screen`, !(await wide()) && await notes.evaluate(n => n.scrollWidth <= n.clientWidth + 1));
  await shot('rulings');
  await close();
  await open('Check A Notes'); await notes.waitFor({state: 'visible'});
  check(`${label}: reopening cached rulings makes no additional request`, calls.length === 1);
  await close();
  const empty = page.waitForResponse(r => r.url().endsWith(data.cards[1].id + '/rulings'));
  await open('Check B Empty'); await empty; await page.waitForTimeout(100);
  check(`${label}: cards with no rulings do not show a section`, !(await notes.isVisible()));
  await close();
  const slow = page.waitForRequest(r => r.url().endsWith(data.cards[2].id + '/rulings'));
  await open('Check C Slow'); await slow;
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(1400);
  check(`${label}: a delayed response cannot appear on the next card`, (await page.locator('#card-name').innerText()) === 'Check B Empty' && !(await notes.isVisible()));
  await close();
  const failure = page.waitForResponse(r => r.url().endsWith(data.cards[3].id + '/rulings'));
  await open('Check D Failure'); await failure; await page.waitForTimeout(100);
  check(`${label}: API failure does not break the panel`, !(await notes.isVisible()) && (await page.locator('#card').innerText()).includes('In your collection'));
  await close();
  const limited = 'https://api.scryfall.com/cards/' + data.cards[3].id + '/rulings';
  await page.route(limited, route => route.fulfill({status: 429, headers: {
    'Access-Control-Allow-Origin': '*', 'Retry-After': '60', 'Access-Control-Expose-Headers': 'Retry-After',
  }, json: {}}), {times: 1});
  const rejected = page.waitForResponse(limited);
  await open('Check D Failure'); await rejected; await close();
  const atLimit = calls.length;
  await open('Check A Notes'); await notes.waitFor({state: 'visible'});
  check(`${label}: cached rulings remain available during cooldown`, calls.length === atLimit);
  await close();
  await open('Check D Failure'); await page.waitForTimeout(500);
  check(`${label}: a 429 stops uncached requests and leaves the panel usable`,
    calls.length === atLimit && !(await notes.isVisible()) && await page.isVisible('#card-close'));
  await close();
}

// Exercise the same form, Git database operations and offline Python build
// as Update. Every export, printing and token here is fictional.
async function checkBatch(page, label, data, {shot, wide}) {
  const [base] = data.cards;
  const card = {...base, name: 'Test, Variant', set: 'msh', collector_number: '7a', id: '11111111-1111-4111-8111-111111111111'};
  const twin = {...card, set: '9xx', id: '33333333-3333-4333-8333-333333333333'};
  data.albums = new Map([
    ['docs/sets/9xx.json', {version: 1, name: 'Alternate', code: '9xx', cards: [twin]}],
    ['docs/sets/msh.json', {version: 1, name: 'Test MSH', code: 'msh', cards: [card]}],
    ['docs/set-prices.json', {version: 1, date: '2026-02-10', cards: [[card.id, 125, 300, null], [twin.id, 400, null, null]]}],
  ]);
  const catalogPath = path.join(data.dir, 'docs/sets/msh.json');
  fs.mkdirSync(path.dirname(catalogPath), {recursive: true});
  const catalogText = JSON.stringify(data.albums.get('docs/sets/msh.json'));
  fs.writeFileSync(catalogPath, catalogText);
  const twinPath = path.join(data.dir, 'docs/sets/9xx.json');
  const twinText = JSON.stringify(data.albums.get('docs/sets/9xx.json'));
  fs.writeFileSync(twinPath, twinText);
  const raw = file => path.join(data.dir, 'data/raw', file);
  const cache = path.join(data.dir, 'data/cards.json'), saved = JSON.parse(fs.readFileSync(cache));
  saved.cards[card.id] = {...card, fetched: '2026-01-02'};
  saved.lookups['set:msh:7a'] = card.id;
  saved.cards[twin.id] = {...twin, fetched: '2026-01-02'};
  saved.lookups['set:9xx:7a'] = twin.id;
  fs.writeFileSync(cache, JSON.stringify(saved));
  const pass = (what, ok) => check(label + ': ' + what, ok);
  const tap = name => page.getByRole('button', {name, exact: true}).click();
  const see = text => page.getByText(text, {exact: false}).first().waitFor({timeout: 30000});
  const upload = (text, name = 'latest.csv') => page.setInputFiles('#up-file', {name, mimeType: 'text/csv', buffer: Buffer.from(text)});
  const show = async () => {
    await navigate(page, 'scan');
    await page.selectOption('#scan-set', 'msh');
    await page.fill('#scan-number', '7a');
    await tap('Find printing');
    await tap('Confirm preview');
    await tap('View batch');
    await tap('One more MSH #7a');
    await tap('One more MSH #7a');
    await tap('Prepare to save');
  };
  const details = async (probe = false) => {
    await tap('Split one copy');
    for (const [i, selections] of [['en', 'nonfoil', 'near_mint'], ['es', 'foil', 'lightly_played']].entries())
      for (const [j, value] of selections.entries())
        await page.locator('.scan-group').nth(i).locator('select').nth(j).selectOption(value);
    if (probe) {
      data.truncateTree = true;
      await tap('Review addition');
      await see('incomplete file list');
      pass('truncated tree stops before confirmation or any mutation', !writes().length
        && !await page.getByRole('button', {name: 'Save batch to collection'}).count());
      data.truncateTree = false;
      fs.writeFileSync(catalogPath, catalogText.replace('7a', '7b'));
      await tap('Review addition');
      await see('MSH catalog changed');
      fs.writeFileSync(catalogPath, catalogText);
      fs.writeFileSync(raw('new-source.csv'), moxfield([[2, 4]]));
      await tap('Review addition');
      await see('build is pending');
      fs.unlinkSync(raw('new-source.csv'));
      pass('stale catalog and unbuilt sources block review', !data.writes.length);
    }
    await tap('Review addition');
    await see('Save batch to collection');
    pass('additional copies require a separate confirmation', await page.getByRole('button', {name: 'Save batch to collection'}).isDisabled());
    await page.check('.scan-agree input');
  };
  const commit = () => tap('Save batch to collection');
  const writes = () => data.traffic.filter(r => r.method() !== 'GET');
  const count = () => readCollection(data.collection).items.reduce((sum, i) => sum + i.qty, 0);
  const paths = () => Object.keys(data.writes.at(-1).changed);
  if (label.startsWith('phone')) await page.setViewportSize({width: 320, height: 740});
  await show();
  await tap('Review addition');
  await see('Choose language');
  pass('no defaults, fits, no publication', !(await wide()) && !writes().length);
  await details(true);
  pass('new totals, price and coverage before commit', !(await wide()) && !writes().length
    && /2 → 5 cards/.test(await page.innerText('#scan-batch')) && /€5[.]50 · 3 of 3 priced/.test(await page.innerText('#scan-batch')));
  await tap('Edit details');
  await page.locator('.scan-group').nth(1).getByLabel('Finish').selectOption('etched');
  await tap('Review addition');
  await see('Save batch to collection');
  pass('no fallback for an unspecified reference', /Subtotal €2[.]50 · 2 of 3 priced/.test(await page.innerText('#scan-batch')));
  await tap('Edit details');
  await page.locator('.scan-group').nth(1).getByLabel('Finish').selectOption('foil');
  await tap('Review addition');
  await page.check('.scan-agree input');
  await shot('review-scan');
  await commit();
  await see('Contents read and write');
  pass('reader cannot add', !data.writes.length);
  await page.evaluate(t => localStorage.setItem('mtg-collection.token', t), WRITER);
  const again = async () => {
    await tap('Review batch');
    await tap('Prepare to save');
    await details();
  };
  await again();
  const simultaneous = path.join(data.dir, 'data/another.txt');
  fs.writeFileSync(simultaneous, 'different head');
  await commit();
  await see('GitHub changed');
  pass('stale head stops before publishing', !data.writes.length);
  await again();
  data.moves = 1;
  await commit();
  await see('No batch saved');
  pass('move at PATCH does not rebase', !data.writes.length);
  await again();
  const other = await page.context().newPage();
  await other.goto('https://jacagi.github.io/mtg/#scan');
  await other.selectOption('#scan-set', 'msh');
  await other.fill('#scan-number', '7a');
  const press = name => other.getByRole('button', {name, exact: true}).click();
  for (const name of ['Find printing', 'Confirm preview', 'View batch', 'Prepare to save']) await press(name);
  for (const [i, value] of ['en', 'nonfoil', 'near_mint'].entries())
    await other.locator('.scan-group select').nth(i).selectOption(value);
  await press('Review addition');
  await other.check('.scan-agree input');
  data.dropPatch = label.startsWith('phone') ? 'before' : 'after';
  await page.getByRole('button', {name: 'Save batch to collection'}).evaluate(b => { b.click(); b.click(); });
  if (label.startsWith('phone')) {
    await see('Retry same commit');
    pass('lost before publication preserves one prepared commit', !data.writes.length);
    const pending = await page.evaluate(() => JSON.parse(localStorage.getItem('mtg-collection.scan-pending')));
    pass('receipt contains only Git identifiers', Object.keys(pending).sort().join() === 'commit,file,parent,sha');
    fs.writeFileSync(raw(pending.file), 'different bytes');
    await tap('Retry same commit');
    await see('different contents');
    pass('a reused ID cannot overwrite different contents', !data.writes.length && fs.readFileSync(raw(pending.file), 'utf8') === 'different bytes');
    fs.unlinkSync(raw(pending.file));
    await page.reload();
    await tap('Check save status');
    await tap('Retry same commit');
  }
  await see('Source verified');
  await press('Save batch to collection');
  await other.getByText('GitHub changed', {exact: false}).waitFor();
  await other.close();
  pass('second session must review after the first wins', data.writes.length === 1);
  await data.building;
  const file = fs.readdirSync(raw('')).find(n => n.startsWith('scan_'));
  const csv = fs.readFileSync(raw(file), 'utf8');
  pass('lost reply and double tap add exactly once', data.writes.length === 1 && paths().length === 1 && count() === 5);
  pass('mixed details reach the build with suffix, no purchase or derived data', csv.includes('"7a"') && !/price|image/i.test(csv)
    && readCollection(data.collection).items.some(c => c.qty === 1 && c.lang === 'es' && c.finish === 'foil' && c.condition === 'lightly_played'));
  await page.goto('https://jacagi.github.io/mtg/#update');
  await page.reload();
  await see('Scanner batches');
  pass('scan separate from removable sources', !(await wide()) && !await page.getByRole('button', {name: 'Take it out: ' + file}).count());
  await upload(csv, 'renamed.csv');
  await see('Scanner files cannot be imported');
  const update = page.getByRole('button', {name: 'Update the collection', exact: true});
  const fields = page.locator('.transfer input');
  await upload('Name,Count\nTest,1\n');
  await fields.first().waitFor();
  await fields.first().fill('1');
  await fields.last().fill('0');
  pass('ambiguous rows cannot retire scans', await update.isDisabled());
  await upload('Name,Count,Edition,Collector Number\nTest,1,oth,7a\n');
  await update.waitFor();
  pass('other set is independent', !await fields.count() && await update.isEnabled());
  const head = 'Name,Count,Edition,Collector Number,Foil,Condition,Language\n';
  const one = '"Test, Variant",1,msh,7a,,Near Mint,English\n';
  const manual = fs.readFileSync(raw('manual_test.csv'), 'utf8');
  const second = 'scan_22222222-2222-4222-8222-222222222222.csv';
  fs.writeFileSync(raw(second), csv.replaceAll(file.slice(5, -4), second.slice(5, -4)));
  await upload(head + one);
  await fields.nth(3).waitFor();
  for (const [i, qty] of ['1', '0', '1', '0'].entries()) await fields.nth(i).fill(qty);
  pass('two batches cannot consume one exported copy', await update.isDisabled());
  fs.unlinkSync(raw(second));
  await upload(head + one);
  await fields.first().waitFor();
  pass('no batch checkbox and manual source kept', !await page.locator('fieldset').getByText(file).count() &&
    !await page.locator('fieldset label').filter({hasText: 'manual_test'}).locator('input').isChecked() && await update.isDisabled());
  await fields.last().fill('1');
  await fields.first().fill('0');
  pass('different finish, language and wear cannot transfer', await update.isDisabled());
  await fields.last().fill('0');
  await fields.first().fill('2');
  pass('cannot claim more copies than the export', await update.isDisabled());
  await fields.first().fill('0');
  pass('explicit zero keeps all copies', /6 cards/.test(await page.innerText('.update .sum')));
  await fields.first().fill('1');
  pass('quantity control fits several digits', await fields.first().evaluate(e => e.clientWidth > 65));
  pass('one included copy offsets one addition', /5 cards/.test(await page.innerText('.update .sum')) && !(await wide()));
  await shot('reconcile');
  fs.writeFileSync(simultaneous, 'another update');
  await update.click();
  await see('Check the sources');
  pass('conflict preserves both sources', data.writes.length === 1 && !fs.existsSync(raw('latest.csv')) && csv === fs.readFileSync(raw(file), 'utf8'));
  await upload(head + one);
  await fields.first().fill('1');
  await fields.last().fill('0');
  await update.click();
  await page.waitForURL('https://jacagi.github.io/mtg/');
  await data.building;
  pass('partial transfer in a single commit', count() === 5 && data.writes.length === 2 && paths().includes('data/raw/latest.csv')
    && paths().includes('data/raw/' + file) && fs.readFileSync(raw(file), 'utf8').includes('"1","Test, Variant"'));
  await page.goto('https://jacagi.github.io/mtg/#update');
  const full = 'Name,Quantity,Set code,Collector number,Foil,Condition,Language,Scryfall ID\n'
    + '"Test, Variant",2,msh,7a,normal,near_mint,en,' + card.id + '\n'
    + '"Test, Variant",1,msh,7a,foil,light_played,es,' + card.id + '\n';
  await upload(full, 'combined.csv');
  data.dropPatch = 'after';
  await fields.first().fill('1');
  await fields.last().fill('1');
  await update.click();
  await page.waitForURL('https://jacagi.github.io/mtg/');
  await data.building;
  pass('full transfer removes only the reviewed source and selected export', data.writes.length === 3 && count() === 5
    && !fs.existsSync(raw(file)) && !fs.existsSync(raw('latest.csv')) && fs.readFileSync(raw('manual_test.csv'), 'utf8') === manual);
  // A separately acquired batch with identical copies must survive zero transfer.
  fs.writeFileSync(raw(second), csv.replaceAll(file.slice(5, -4), second.slice(5, -4)));
  const identical = fs.readFileSync(raw(second), 'utf8');
  await page.goto('https://jacagi.github.io/mtg/#update');
  await upload(head + one, 'separate.csv');
  await fields.first().waitFor();
  for (const b of await page.locator('.update fieldset input').all()) await b.uncheck();
  await fields.first().fill('0');
  await fields.last().fill('0');
  await update.click();
  await page.waitForURL('https://jacagi.github.io/mtg/');
  await data.building;
  pass('explicit zero saves only the new export and retains the entire batch', data.writes.length === 4 && count() === 9
    && fs.readFileSync(raw(second), 'utf8') === identical && !paths().includes('data/raw/' + second));
  // A legacy single-set file remains alongside a new mixed batch. Deliberately
  // use the very same name, number and details in two unrelated catalogs.
  await page.goto('https://jacagi.github.io/mtg/#update');
  await navigate(page, 'scan');
  for (const code of ['msh', '9xx']) {
    await page.selectOption('#scan-set', code);
    await page.fill('#scan-number', '7a');
    await tap('Find printing');
    await see(code === 'msh' ? card.id : twin.id);
    await tap('Confirm preview');
    await tap(code === 'msh' ? 'Scan another' : 'View batch');
  }
  await see('2 cards · 2 printings');
  await tap('Prepare to save');
  for (const group of await page.locator('.scan-group').all())
    for (const [i, value] of ['en', 'nonfoil', 'near_mint'].entries())
      await group.locator('select').nth(i).selectOption(value);
  fs.writeFileSync(twinPath, twinText.replace(twin.id, card.id));
  await tap('Review addition');
  await see('9XX catalog changed');
  fs.writeFileSync(twinPath, twinText);
  fs.writeFileSync(catalogPath, catalogText.replace(card.id, twin.id));
  await tap('Review addition');
  await see('MSH catalog changed');
  fs.writeFileSync(catalogPath, catalogText);
  pass('every set revalidated before mixed batch save', data.writes.length === 4);
  await tap('Review addition');
  await see('Save batch to collection');
  pass('independent prices, slot totals and mobile layout', /€5[.]25 · 2 of 2 priced/.test(await page.innerText('#scan-batch'))
    && /0 → 1/.test(await page.innerText('#scan-batch')) && !(await wide()));
  await shot('mixed-scan');
  await page.check('.scan-agree input');
  await commit();
  await see('Batch saved.');
  await data.building;
  const mixedFile = fs.readdirSync(raw('')).find(n => n.startsWith('scan_') && n !== second);
  const mixed = fs.readFileSync(raw(mixedFile), 'utf8');
  pass('one additive CSV with both canonical IDs and exact numbers', count() === 11 && data.writes.length === 5
    && paths().length === 1 && mixed.includes('"9xx","7a","' + twin.id + '"') && mixed.includes('"msh","7a","' + card.id + '"'));
  await page.goto('https://jacagi.github.io/mtg/#update');
  const fromTwin = id => full.split('\n')[0] + '\n"Test, Variant",1,9xx,7a,normal,near_mint,en,' + id + '\n';
  await upload(fromTwin(card.id));
  // Two groups in the legacy file plus one for each set in the mixed file.
  await fields.nth(3).waitFor();
  pass('conflicting ID cannot transfer either printing', await fields.count() === 4
    && (await fields.evaluateAll(nodes => nodes.every(n => n.placeholder === '0–0'))));
  await upload(fromTwin(twin.id).replace('7a', '007a'));
  await fields.first().waitFor();
  pass('padded lookalike cannot retire a copy', await fields.count() === 1 && await fields.first().getAttribute('placeholder') === '0–0');
  await upload(fromTwin('invalid').replace('Scryfall ID', 'Scryfall Card ID'));
  await fields.first().waitFor();
  pass('malformed ID cannot retire a copy', await fields.count() === 1 && await fields.first().getAttribute('placeholder') === '0–0');
  await upload(fromTwin(twin.id), 'twin.csv');
  await page.locator('.transfer input[placeholder="0–1"]').waitFor();
  pass('same number in other sets ignored', await fields.count() === 1 && (await page.innerText('.reconcile')).includes(twin.id));
  pass('no unrelated exports preselected by reprint name', !await page.locator('.update fieldset input:checked').count());
  await fields.first().fill('1');
  await update.click();
  await page.waitForURL('https://jacagi.github.io/mtg/');
  await data.building;
  const left = fs.readFileSync(raw(mixedFile), 'utf8');
  pass('atomic transfer leaves other set, legacy and manual bytes untouched', count() === 11 && data.writes.length === 6
    && paths().includes('data/raw/twin.csv') && paths().includes('data/raw/' + mixedFile)
    && left === mixed.split('\n').filter(line => !line.includes(twin.id)).join('\n')
    && fs.readFileSync(raw(second), 'utf8') === identical && fs.readFileSync(raw('manual_test.csv'), 'utf8') === manual);
  // A second path with identical bytes is neither another holding nor a replacement.
  const duplicate = 'z_manual_copy.csv';
  const rebuild = () => execFileSync('python3', ...offlineBuildArgs(data.dir));
  await page.goto('https://jacagi.github.io/mtg/');
  await show();
  fs.writeFileSync(raw(duplicate), manual);
  for (const [i, value] of ['en', 'nonfoil', 'near_mint'].entries())
    await page.locator('.scan-group').first().locator('select').nth(i).selectOption(value);
  await tap('Review addition');
  await see('build is pending');
  pass('new duplicate requires a completed build', data.writes.length === 6);
  rebuild();
  await tap('Review addition');
  await see('Save batch to collection');
  pass('confirmed duplicate counts once and does not lock scanning', count() === 11 && !(await wide())
    && (await page.innerText('#scan-batch')).includes('11 → 14 cards')
    && (await page.innerText('#scan-batch')).includes(duplicate));
  await page.check('.scan-agree input');
  await commit();
  await see('Batch saved.');
  await data.building;
  pass('scanner only adds the new batch', paths().length === 1 && count() === 14 && data.writes.length === 7);
  await page.goto('https://jacagi.github.io/mtg/#update');
  await page.reload();
  await see(duplicate);
  await upload('Name,Count,Edition,Collector Number\nIndependent,1,oth,11\n', duplicate);
  await update.waitFor();
  const locked = page.locator('fieldset label').filter({hasText: 'manual_test.csv'}).locator('input');
  pass('repeated group locked, physical and effective counts shown', await locked.isDisabled()
    && !(await locked.isChecked()) && (await page.innerText('.update')).includes('Identical files')
    && (await page.innerText('.update .sum')).includes('14 to 15') && !(await wide()));
  await shot('duplicates');
  await update.click();
  await page.waitForURL('https://jacagi.github.io/mtg/');
  await data.building;
  pass('colliding duplicate name saved separately, all previous bytes retained', count() === 15
    && paths().includes('data/raw/z_manual_copy 2.csv') && fs.readFileSync(raw(duplicate), 'utf8') === manual
    && fs.readFileSync(raw('manual_test.csv'), 'utf8') === manual);
  await page.goto('https://jacagi.github.io/mtg/#update');
  fs.writeFileSync(raw('z_renamed.csv'), identical);
  rebuild();
  await upload(head + one, 'conflict.csv');
  await see('Repeated scanner files');
  pass('renamed scan duplicate blocks edits', data.writes.length === 8 && !await update.count());
  pass('no generated files, history, decks or Wantlist in any source commit', data.writes.every(w => Object.keys(w.changed).every(f => f.startsWith('data/raw/') || f === 'data/refresh.txt')));
  pass('no remote lookup, photo or credential leakage', data.traffic.every(r =>
    (!r.headers().authorization || r.url().startsWith('https://api.github.com/repos/jacagi/mtg-data/'))
    && !r.url().includes('api.scryfall.com') && !/image\/|data:/.test(r.postData() || '')));
}

// The parts of the check that run on their own, and the made-up collection they open.
const PARTS = {
  legendary: { check: checkLegendary, made: legendaryCollection },
  rules: { check: checkRules, made: rulesCollection },
  mana: { check: checkMana, made: manaCollection },
  builder: { check: checkBuilder, made: builderCollection },
  ideas: { check: checkIdeas, made: ideasCollection },
  shared: { check: checkShared, made: sharedCollection },
  value: { check: checkValue, made: valueCollection },
  moves: { check: checkMoves, made: () => movedCollection().D },
  price: { check: checkPrice, made: () => costsCollection().D },
  rulings: { check: checkRulings, made: rulingsCollection },
  want: { check: checkWants, made: () => ({ ...albumExample().D, value: daysOf(MOVED_DAYS) }) },
  sets: { check: checkSets, made: () => albumExample().D },
  editor: { check: editDecks },
  update: { check: checkUpdate, made: manaCollection, exports: EXPORTS },
  batch: { check: checkBatch, made: manaCollection, exports: {'base.csv': moxfield([[1, 2]]), 'manual_test.csv': moxfield([[1, 3]])} },
};

(async () => {
  const browser = await chromium.launch({ args: ['--lang=en-US'] });
  const screens = [['desktop', { viewport: { width: 1280, height: 860 } }], ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]];
  try {
    const parts = [['look', ''], ['legendary', ' legendary'], ['rules', ' rules'], ['mana', ' statistics'], ['ideas', ' suggestions'], ['builder', ' builder'], ['shared', ' shared cards'], ['value', ' value'], ['moves', ' price changes'], ['price', ' price'], ['rulings', ' rulings'], ['sets', ' sets'], ['want', ' wantlist'], ...(REPO ? [['editor', ' editor'], ['update', ' update'], ['batch', ' batch']] : [])].filter(([part]) => !only.length || only.includes(part));
    if (synthetic) {
      if (only.some(name => !parts.some(([part]) => part === name))) throw new Error('Unknown or private test part');
      await checkIsolation(browser);
    }
    await Promise.all(screens.flatMap(([label, options]) => parts.map(([part, name]) => run(browser, label + name, options, part === 'look' ? '' : part))));
  } finally {
    await browser.close();
  }
  results.sort((a, b) => a.name.split(':')[0].localeCompare(b.name.split(':')[0])); // each screen's in the order they ran
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok || r.detail === undefined ? '' : '  ' + JSON.stringify(r.detail)}`);
  for (const n of notes) console.log(`note: ${n}`);
  console.log(`${results.filter(r => r.ok).length}/${results.length} passed. Screenshots: ${out}`);
  process.exit(results.every(r => r.ok) ? 0 : 1);
})();

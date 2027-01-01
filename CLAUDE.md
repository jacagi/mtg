# mtg

The page that shows the owner's Magic: The Gathering collection, online at
https://jacagi.github.io/mtg/. This repository is public: never commit anything private
to it, the collection or a token included. Whatever is committed here stays public:
GitHub keeps the commits of every pull request, so erasing an early copy of the
collection took deleting this repository and creating it again.

The collection is in the private repository `jacagi/mtg-data`, whose CLAUDE.md
describes each update. Its README.md, HISTORY.md and IDEAS.md hold the whole project's
documentation: how everything works, what the owner decided and why, and the ideas not
built yet. Read them before you start.

The page fetches `docs/collection.js` from that repository's `master` through GitHub's API,
in the browser, with an access token the owner enters once per browser. It fetches
`data/prices.json` too, once it shows the price changes or a card's price over time. The token is for
that repository only, with Contents set to "Read and write" so that the page can save decks
and new exports, or to "Read-only" in a browser that only looks. The page keeps it in
localStorage (`mtg-collection.token`) and sends it only to api.github.com. The
Content-Security-Policy in its `<head>` allows connections there and to api.scryfall.com,
where the deck editor looks cards up, and to the same origin for local assets and previews. localStorage also keeps the
visitor's choice of sort, view, currency, app to export for and period of the value over
time (`mtg-collection.sort`, `.view`, `.currency`, `.export` and `.span`), and whether a
deck's statistics and the editor's suggestions are open (`.stats` and `.ideas`). On
localhost the page reads `collection.js` and `prices.json` beside it instead, for previews
(`.gitignore` keeps those copies out of git), and can't save anything.

A click on a card opens its panel, a `<dialog>`: the picture, the rules text and stats
that mtg-data's build keeps from Scryfall, its price over time, and the copies in the
collection. Its arrows, the arrow keys and a swipe go through the cards that were listed
(`openCard(g, list)`).
The **Rules & interactions** section (`ruleNotes`, `rulingsFor`) opens below the Oracle text
only when the card has official Wizards rulings from Scryfall. It uses
`GET /cards/<Scryfall printing id>/rulings`, shows the two latest distinct rulings first and
folds the rest. The text is in English and attributed to Scryfall; these are rule clarifications,
not invented combos or AI summaries. It waits 250 ms after opening or switching a card, caches
successful responses (including empty ones) per Oracle ID for the page's session, and ignores
responses for a closed or replaced panel. Failures leave the panel usable. A pause blocks
new requests but leaves cached rulings available.
The `rulings` part of `tools/check-page.js` covers the preview, expansion, duplicate and empty
rulings, caching, failed requests and late responses on desktop and phone.

Mana symbol pictures come from svgs.scryfall.io. A panel (`openPanel`) adds a step to the
browser's history, so the back button, or a phone's back gesture, closes it.

The page has three sections, each with its own address. Sets uses `#sets` or `#sets/<code>`. The others are the collection (no `#`), with `#update`
to update it and `#value` for what it was worth, and the decks, `#decks` for the list and
`#decks/<id>` for one deck, where `<id>` is the deck's `id` in collection.js. Going from one
to another adds a step to the history (`pushState`), and `popstate` draws the part the
address names, so the back button works there too. The decks come from `decks` and
`deckCards` in collection.js; a deck counts a card as in the collection if the collection
has it in any printing or language (the same `oracle_id`), and a card can be in several
decks (see "Shared cards").

## Wantlist

`#wantlist` belongs to Sets. Entering either view loads the private
`data/wantlist.json` and `docs/set-prices.json` once per page session. Local
previews read the ignored filenames beside index.html and disable writes.
Use `node tools/check-page.js ../mtg-data /tmp/mtg-check want sets` for the
browser tests. They use fictitious cards, prices, product IDs and GitHub replies.

A version 1 target stores the lowercase set, exact number string, catalog ID and
display name. Count a slot once across languages and finishes. Reuse confirmed
album holdings, including after a new inventory loads. Look up prices by catalog
ID even if the panel displays a localized copy. Rows in the weekly snapshot give
the ID, regular and foil EUR cents and Cardmarket product ID. Null means unknown.
The visible price date is the source date. Keep estimates independent of the
collection currency, historical value, search and ownership filters.

Validate the Contents response before editing. Save the versioned list with
the last SHA, replaying only the requested add or removal on conflict, up to
three attempts. Refresh explicitly to see changes from other devices. On an
uncertain outcome keep the last readable list and require a refresh before
another write. Never embed user data in the page, URLs, logs or browser tests.

## Legendary cards

Collection and Sets each have a Legendary checkbox. `isLegendary` looks for the
whole word in the loaded `type_line` or any face's type line. Keep `isA` separate
for deck rules that use the front. Clear filters resets Collection's checkbox.
Changing sets resets the album's checkbox. Like search, it narrows the ownership
counts without changing progress. Run the `legendary` and `sets` browser checks.

## Set albums

`renderSets` lists codes from collection items with confirmed copies. The private
build supplies `docs/sets/<lowercase-code>.json` on master. On localhost place the
same files in the ignored `sets/` folder beside the page. Never commit catalogs or
screenshots here. `catalogFor` uses the existing GitHub raw contents helper, shares
pending requests, drops failed loads and ignores obsolete responses. The catalog
is version 1 with a code, name, optional printed_size, count and cards in the build's
trimmed format. It has no private holdings or prices. An invalid or absent file can
be retried without reloading Collection.

Match by set and exact collector number, including suffixes. Subtract each item's
`unverified` quantity before grouping languages and finishes. Never fill a slot
from a shared Oracle ID, a name or a deck. The scope applies before the search and
the status filter. Main set means decimal numbers from 1 to the known boundary.
Use the actual number of matching slots for progress. The private README documents
the boundary sources. Load the grid in batches of PAGE with a keyboard fallback.
The existing panel steps through all filtered entries and labels other printings
separately. Use drawn gray slots for missing cards to keep Scryfall pictures
unaltered ([image guidelines](https://scryfall.com/docs/api)).

Run the `sets` part of tools/check-page.js on desktop and phone. Its synthetic
catalogs cover empty and corrupt responses, slow set changes, search, ownership,
card faces, narrow screens, request destinations and history.

## The design

The owner asked for the design to be polished on December 22, 2026. It kept the brown and
gold of the icon, and Cinzel for titles over Inter for everything else.

- **Colors** are the variables at the top of the styles, each with its light and dark value
  (`light-dark()`). Use those, not new ones. `--accent` marks links, the focus and what is
  chosen, and `--gold` does on the brown band. Red (`--bad`, `--red`) only means missing, a
  broken rule, an error, deleting, or cards that are worth less at new prices.
- **The brown band** at the top holds the collection's figures, or a deck's name over its
  commander's art. Magic's colors have steps of their own there (`.band` sets them again):
  they were checked for color-blind readers against the band's brown, so check them again if
  you change one. Black is too dark for the band, so it has a ring. The two charts are also
  filters: each color and each set is a button.
- **Sizes**: controls are 40px high, and 44px on touch screens (`--ctl`). Most layouts change
  at 560px (phones), 760px (the lists), 900px (the filters fold away below it) and 1000px
  (the editor's side column). Nothing may be wider than the screen, down to 320px.
- **Pictures**: `sized` asks Scryfall for the size a place needs. Until a picture loads, or
  if it doesn't, a drawn card in its colors shows its name (`art`).
- **Icons** are `<symbol>`s at the top of the page: `icon('name')` for `#i-name`. The policy
  allows no `data:` pictures.

### Section navigation

After unlock, the header keeps the currency switch and a right-aligned disclosure
(`#menu-toggle` controls `#tabs`). Use real links with `navTo` and keep the current
section in `paint`. Sets includes Wantlist, Decks includes the editor, Collection
includes Value. Scan and Update are separate destinations. The Collection shortcut
still opens Update. Opening the menu reads only local state for the Scan badge.
It must never repaint, start a camera or submit a change. Escape and outside taps
return focus to the trigger. Tabbing away closes it without stealing focus.
The first outside tap hits the toggle's transparent backdrop.

## Scryfall access

The page shares one `scryfallClient` queue across autocomplete, exact name, pasted lists
(up to 75 identifiers each) and rulings. Keep [Scryfall's limits](https://scryfall.com/docs/api/rate-limits)
in mind when adding callers. Wait 120 ms after each response and at least 550 ms between
the end of one named or collection lookup and the start of the next lookup of either kind.
These limits apply within one page. Other tabs and the offline build have separate clocks.
The browser supplies User-Agent. Requests accept JSON and omit credentials. Image and
symbol URLs use separate CDNs. The scanner matches cards locally.

A request times out after 12 seconds. A 429 pauses all four routes for at least 30 seconds.
Honor a longer Retry-After and also respect it on a 503, in seconds or as an HTTP date
when the browser can read the header. A 403 stops API access until the page reloads.
Reject requests during a pause instead of replaying them later. Never retry automatically.
A hidden page starts no new requests. Failed lookups leave local suggestions and pasted
names available. Only a successful list response can mark a name unknown.

The editor cancels the autocomplete timer and request on new input, blur, dismissal,
page hiding or exit. The search generation also guards against late responses. Switching
back to text or leaving the editor cancels pending exact names and list batches.
Run `node tools/check-scryfall.js` with Node 18+ for deterministic network and timing
checks and the `editor rulings` parts of `tools/check-page.js` for both screen sizes.

## GitHub access

Keep authenticated requests inside `githubClient` in index.html. It accepts a fetch
function and a token getter. The collection request tries the supplied token with
`no-cache` and returns the response for sign-in to interpret. All other requests
use the current stored token at dispatch and `no-store`. Keep the fixed repository,
raw bytes for exports (including BOM), raw text for page data and JSON metadata
for Contents and Git operations. Local previews and Scryfall stay separate.

- **Reads.** A call makes one attempt. A network failure has status 0. HTTP
  failures retain their status. Keep view-specific caches, explicit retry buttons
  and the existing post-save build polling in their callers. Do not add automatic
  retries on 401, 403, 404, 429 or server errors. An incomplete tree blocks saves.
- **Writes.** Never replay a request in the transport. Deck edits may retry a
  409 only after checking the file SHA. Ordinary Git commits may retry a 409
  or 422 with a fresh snapshot and another check of the proposed changes.
  Both allow up to four attempts. Wantlist conflicts (409 or 422) reload the
  latest revision and reapply just the intent, at most three attempts in all.
- **Uncertain outcomes.** A connection failure or 5xx is not permission to
  retry. Refresh an uncertain Wantlist or check the saved file. Reviewed
  imports require the original parent and may confirm a lost ref update by
  checking every expected blob and deletion together on a changed head.
  Scanner recovery uses the receipt and an explicit retry of the verified
  commit only. Never force a ref update.

Run `node tools/check-github.js` with Node 18+ and the browser checks for
`editor update batch want` with synthetic builds. Keep credentials and exports
out of fixtures and logs.

## Updating the collection

The owner asked for it on December 22, 2026. `#update` (`renderUpdate`) takes a new export,
shows what changes, and saves it in `data/raw/` of jacagi/mtg-data, whose README.md says how
it works for the owner ("Updating the collection").

- **Reading.** `readExport` repeats mtg-data's `mtgdata/parse.py` in JavaScript, so change
  both sides together. The build stops at an export that it can't read, so the page has to
  turn it down first. Keep `tools/imports.json` and the data checkout's
  `tests/imports.json` identical. Run `node tools/check-imports.js ../mtg-data`
  for row identity, quantity, binder and rejection parity, then the Update and
  batch browser checks. The Node check alone can run on the public checkout.
  The page keeps the original bytes for saving. Validate decimal spelling before
  trusting rounded JSON numbers. A blank count still defaults to one. A missing
  cell in a declared count column, an unreadable count or conflicting aliases
  stop the file. Extra columns can indicate an unquoted decimal comma.
- **Duplicates.** `inspectSources` groups the current Git tree by blob SHA.
  With repeats or a scanner addition, verify the build's effective paths,
  hashes, counts and total. Each counted source can list other physical paths
  in `duplicates`. Older snapshots identify them by the exact build warning.
  Keep the complete physical path/SHA list for commit checks and name allocation.
  Lock repeated groups, including manual files. Reject uncertain, mixed-format
  or scanner duplicates. No automatic cleanup. Roll out the reader first and
  reload old clients before stricter build validation.
- **Scanner reconciliation.** `planTransfers` takes the effective sources,
  incoming rows and known card map. It returns ordered choices and shared
  limits. `reviewTransfers` takes that plan and the input strings in the same
  order. It returns null for incomplete or invalid input, otherwise a count,
  kept rows and proposed edits by path. Recompute from the original rows each
  time. Keep row identity across the plan and review, even for equal copies
  in distinct batches. Only `renderTransfers` creates controls, reads their
  values and shows messages. Keep requests and the explicit save in Update.
  Run `node tools/check-imports.js` for both pure functions, then the Update
  and batch browser checks for the full workflow.
- **Comparing.** The page compares with the exports that are on GitHub at that moment, read by
  their IDs (`filesNow`), and not with collection.js, which may be older. It compares by name,
  and then by printing, finish, language and condition (`changesOf`), whose names differ
  between the apps (`importLanguage`, `importCondition`). An export here is checked to be replaced if the new
  one has at least half of its cards. Manual supplements and scanner batches
  are excluded from preselection. The visitor can change ordinary replacements.
- **Saving.** `commit` puts all the changes in one commit, through GitHub's Git database API:
  the new files, a tree with them, the commit, and the branch moved to it. If the branch moved
  meanwhile, GitHub turns that down (422), and `commit` starts again on top, four times at
  most for ordinary updates. Scanner commits and imports with scanner sources or duplicate groups
  instead require their reviewed parent. The export is saved byte for byte. If the exports there are no longer the ones that
  the page showed, it shows the changes again instead of saving.
- **Prices.** `data/refresh.txt` asks mtg-data's build to get every card again. The page writes
  it with each export, or alone from "Update the prices", but only when the prices are from
  before today, in UTC. It has the time too, because the workflow only starts if the file
  changes. The workflow also gets every card once a day by itself, from 10:37 UTC on, and the view
  says that new prices come. The button is for the hours before that, and for a day when GitHub
  doesn't start that run or it fails.
- **Waiting** goes as for a deck (see "The deck editor"). Once it is built, the page loads
  again, unless the visitor is in the middle of something, and links back here if the build
  has a warning (`notes` in collection.js).
- A file dropped on the collection comes here, and one dropped on the decks is a deck list.

## The value over time

The owner asked for it on December 23, 2026, and then for the price changes. `#value`
(`renderValue`) shows what the collection was worth each day and which cards' prices changed, and the
line under the headline (`renderTrend`) what changed since the day before.
The README.md of jacagi/mtg-data says what they show ("The value over time").

The price calculations live together outside `show` in the same HTML file.
They read their arguments without changing them or consulting the DOM, cache
or browser preferences. Keep fetching and retries in `getDaily` and `withDaily`.
Pass the current currency when rendering, including after a pending load.

- `daysInSpan(days, span)` includes the last snapshot at or before the start
  of the collection period. Zero selects all days. `changeOver(list, currency)`
  splits the change for that nonempty period into prices and cards.
- `movesIn(table, list, {currency, groups, byName})` takes the full collection
  groups and the existing tie-breaker. Preserve the group objects for navigation.
- `priceSeries(table, {id, finish, currency, cutoff})` returns null without
  usable quotes. Otherwise it supplies ordered dates, values, line breaks,
  total change and exact comparison windows for `priceOver` and `windowChanges`.
  A window without a baseline supplies only its length and date. The card
  comparisons never use the collection period's fallback to an earlier day.

- **The days** are `value` in collection.js: `day`, `cards`, the value in `eur` and `usd`, and how
  much of the change since the day before came from prices (`eur_from_prices`, `usd_from_prices`).
  mtg-data's build works them out (its `mtgdata/value.py`). The rest of a change came from cards
  that were added or taken out (`changeOver`). A day can be missing. A collection.js without
  `value`, or with a single day, has no line under the headline.
- **The last day has to be what the headline says**, in both currencies, so the build and the page
  must add up the same prices. `tools/check-page.js` compares them.
- **The curve** (`curveOf`, which draws with `plotOf`) is drawn at the size it has
  (`ResizeObserver`), with the days at their place in time. Its scale covers a tenth of the value
  at least (`boundsOf`), so that a small change looks small. The dots, for days when cards came or
  went, are left out when there is no room for them. The pointer, a finger or the arrow keys pick
  a day, and a touch anywhere else puts it away (`unpick`), because on some phones the curve keeps
  the focus then. To a screen reader it is a slider, whose text says what the box does. The table
  has every day too.
- Only what came from prices is green or red (`--good`, `--bad`), with its sign: adding cards is
  neither good nor bad.
- The periods (`SPANS`) are there once the days go back further than they do.
- **The price changes** (`movesOf`) are the cards whose prices rose or fell the most in the period, by
  what that made with all their copies. They need `data/prices.json`, with the copies and the prices
  of each card on each day, which the page gets once, for this view or a card's panel (`getDaily`).
  `movesIn` adds up each card as mtg-data's build does (`price_made` in `mtgdata/value.py`): on each
  day, the copies of the day before at the difference. So the lists have to add up to "From prices",
  to the cent. Change both sides together. A card that is gone has only its name there, and opens no
  panel. If the file is newer than the page, its last days wait until the page loads again.
- **One card's price** (`priceOver`) is in its panel, under the market price, if the collection
  has the card. The owner asked for it on December 23, 2026 too. It comes from the same file,
  which the page gets when the first card is opened (`withDaily`). It shows what one copy cost on
  every day since it came: that printing and finish, or else, for a deck's card, the first copy
  that the panel lists, and then the title says which. A price that never changed, or a single
  one, gets a line and no curve. The curve is small, so the line above it says what the day that
  is chosen cost (`tell`): a box would cover it. On the curve, the arrow keys and a finger go from
  day to day, and elsewhere in the panel to the next card. Until the prices are there, `.wait`
  keeps the room of the curve, so its height in the styles goes with `height` in `priceOver`.

### Daily comparisons in the card panel

Keep one cached private daily table and one plot. Match the Scryfall ID and
finish, then use only positive prices in the selected currency up to the loaded
collection date. Reject ambiguous rows and duplicate dates. Sort UTC dates,
break lines over missing days and compare the latest quote to exact offsets
of 7, 30 and 90 days. No interpolation or nearest-date substitution.
Missing album slots can use their own earlier daily record, regular by default
or foil when indicated by the loaded weekly reference. Never take an owned
sibling's price or insert a weekly estimate into the chart. Preserve the
separately labeled deck fallback. Test with the price, sets and want checks.

## The rules of the formats

The owner asked for deck rules on December 22, 2026. The page checks each deck against the
rules of its format, and says on the decks, on the deck itself and in the editor whether it
is legal, or why not.

- **The format** is in the "About" block of the deck's list, as `Format Commander`, and
  mtg-data's build gives it as the deck's `format`. A deck whose list names none is Commander
  if it has a commander or 100 cards, and otherwise Casual, which has no rules (`formatOf`).
  A format the page doesn't know, such as Brawl, is shown as it is written and not checked.
  `FORMATS` here has the formats whose banned lists mtg-data's build keeps (`FORMATS` in its
  `mtgdata/scryfall.py`), and Casual: change both together.
- **`checkDeck`** checks a deck, for every place that shows the result: `verdict` (a line on
  the decks and on a deck), `showBreaks` (the reasons on a deck) and the editor (`brokenBy`
  and `misfits` for a card, `whyNot` for the deck). It returns the broken rules (`faults`)
  apart from what the deck still lacks (`short`, `leaderless`, `unknown`). Only broken rules
  are red: a deck that isn't finished isn't wrong.
- **Commander**: 100 cards with the commander, who can be one, which two can be one together,
  one copy of each card, the commander's colors, and the banned list. A companion is not one
  of the 100. The sideboard doesn't count, and isn't checked, as the format has none.
  **The others**: 60 cards or more, 15 at most in the sideboard with the companion, four
  copies of a card between the two, or one if Vintage restricts it, and only the cards that
  the format allows.
- **What cards say themselves** counts too, read from their text (`rulesText`): "can be your
  commander", Partner in all its kinds, Choose a Background, Doctor's companion, "A deck can
  have any number of cards named", commanders that choose a color, and Rulebreaker. A new
  wording goes there, and into the made-up cards and decks of `tools/check-page.js`
  (`RULE_CARDS`, `RULE_DECKS`).
- **Not checked**: whether a deck meets its companion's condition, Commander's brackets, and
  other formats.
- The rules are those of the
  [Comprehensive Rules](https://magic.wizards.com/en/rules) of November 6, 2026: 903.3 to
  903.5 and 702.124 for Commander, 100.2, 100.4 and 100.5 for the others. Which cards a
  format bans is what Scryfall said when mtg-data was last built with `--refresh`, or, for a
  card just looked up in the editor, what it says now.

## A deck's statistics

The owner asked for them on December 22, 2026. The README.md of jacagi/mtg-data says what they
show and how they count ("A deck's statistics").

- **The numbers** come from `manaOf`, for a deck and for the editor. It gives the bars of the
  curve and the colors, each with the cards that count in it and a line that says so (`says`).
- **What a card makes** (`makes`) is Scryfall's `produced_mana`, which mtg-data's build keeps
  for this. A land that looks for another one also makes what the deck's lands that it can find
  do, read from its text. A new wording goes there, and into the made-up cards and decks of
  `tools/check-page.js` (`MANA_CARDS`, `MANA_DECKS`).
- **The charts** (`manaCharts`) are buttons on a deck: `picked` is the pressed one, and only its
  cards show below. In the editor they are only to look at. `manaBox` puts them in the box that
  folds, on a deck and above the cards in the editor. From 1000px, the editor has them in its
  side column instead.
- The bars are `--accent` for the costs and `--edge` for the lands, which color-blind readers
  can tell apart. The mana symbols name the colors, so the bars don't take Magic's. The number
  beside a bar is what its length shows, a share. The counts come after it where there is room.
- **The usual lands** (`LANDS`, `usualLands`, `landHint`) are what the middle half of a format's
  decks have, from the first quartile to the third, for the whole format and by average mana
  value. So "most" is true of each row. It is a hint, so a deck outside the range gets no
  warning. To bring the numbers up to date:
  - Commander's are the "middle half" in the table of
    [Playgroup.gg](https://playgroup.gg/commander/how-many-lands), as it was on December 22,
    2026. It counts the lands and the average as the page does.
  - The others were counted in the [table of tournament
    decks](https://www.kaggle.com/datasets/frankkarsten/mtg-lands) behind
    [Frank Karsten's article](https://www.tcgplayer.com/content/article/How-Many-Lands-Do-You-Need-in-Your-Deck-An-Updated-Analysis/cd1c1a24-d439-4a8e-b369-b936edb0b38a/),
    from July 2020 to July 2022: 60,583 decks of 60 cards. Those with a spell that has a land on
    its back were left out, because they have fewer other lands. Rows are joined where one or
    two kinds of decks would decide a range alone, such as in Modern above 2.5. Legacy and
    Vintage have a single row, because the average says little about their lands.
  - His formula was tried and dropped: it is far off for some decks, such as red ones in Modern.

## Shared cards

The owner asked for them on December 23, 2026: a card can be in several decks, so the page marks
those that several need when there are too few copies. The README.md of jacagi/mtg-data says what it
shows ("Cards that several decks need").

Create one `createDeckAvailability({owned, lots, decks, decksOf, keyOf, samePrint})`
per loaded collection. Keep the indexes read-only. Pass the original saved deck
object alongside the draft rows so the deck excludes its own reservations.
A new draft has no saved deck to exclude.

- `stockFor(rows, deck)` returns missing and shared totals and the ordered groups
  for Deck check. Preserve the last playable row in each group for product links.
- `preferredLot(key, deck)` takes a key with confirmed stock. It accounts for
  explicit printing and finish requests using temporary counts. If all lots
  are reserved it still returns the first one for display. Use `freeOf` for
  availability. Keep the preferred lot cache local to the open editor.
- Keep filtering, ranking, rendering and adding to the draft in their existing
  callers. Run `node tools/check-page.js --synthetic "$(mktemp -d)" builder ideas shared`
  to exercise these boundaries through the page.

- **What a deck shares** (`sharing`) are copies: those that it needs and the collection has, but that
  it couldn't have if the other decks had theirs. `othersWith` gives the other decks that need a card,
  and `freeOf` the copies that they leave. `sharingIn` says it for each card of a deck, on its page and
  in the editor, and `sharedBy` for the whole deck, as "Missing" does: without its sideboard.
- **What a deck needs** is what it takes to play it (`DECK`): the sideboard counts, and the maybeboard
  and tokens don't. A deck's own copies go to its main deck first. Basic lands count like other cards.
- **A plan** (`plan` in collection.js, `Plan yes` in the list's "About" block, "Only a plan" in the
  editor) takes nothing from the other decks. It marks what they need itself.
- **Where it shows**: two arrows (`alsoMark`) on the cards, with what they mean above them and a button
  that shows only these (`picked`, with the key `also`); a line and the hatched part of the bar on the
  list of decks; a line in a card's panel; the editor's rows, search, suggestions, sum and what it says
  of a card just added (`alsoFact`, `oneMore`); and a choice in the export (`exportRows`, with `also`).
  As a list, the cards name the other decks, unless there is only one, which stands above them. On a
  phone, the arrows stand further out from the cards, to leave the mana cost free.
- The arrows aren't red: a shared card isn't missing. A card that the collection lacks is only missing.
- A new way for decks to share a card goes into the made-up ones of `tools/check-page.js`
  (`SHARED_CARDS`, `SHARED_DECKS`).

## Suggestions

In the existing picker, Build around uses one current playable row as a focus.
Score matches in both directions with the local profile rules, rank distinct reasons
and keep legality and Commander identity checks separate. Clear the focus if the
card leaves the playable rows. Never store the focus or availability filter.

Group confirmed inventory by Oracle key and retain lots for the panel and draft.
Free copies subtract active other decks, including sideboards. Prefer lots left
after explicit printing requests. Treat versions as interchangeable for shortages.
Deck check uses DECK, including sideboard, while deck size still excludes it.
Its optional links reuse the private weekly reference cache. Never fetch offers
or update the collector list. Test builder, ideas, shared, rules and editor in
tools/check-page.js with synthetic inventory for the helper checks.

The owner asked for them on December 22, 2026. While a deck is made, the editor suggests cards
of the collection for it. The README.md of jacagi/mtg-data says what they show ("Suggestions
from your cards").

- **The box** (`drawIdeas`) is drawn again with each change of the deck. For a deck with a
  commander, `ideasFor` gives three lists: `fit` has the cards with a reason, `often` the others
  and `lands` the lands. For a Commander deck without one, `leadersFor` gives the cards that can
  lead it, by how many others go with each. Never suggested: cards that the deck has, that
  aren't in the collection or that break the format's rules, and basic lands.
- **What goes with what** is read from the cards (`profileOf`). `THEMES` and `RARE` have, for
  each theme, what a commander that is about it says, and what a card that has it says or is.
  What tells is a commander that does something with a thing ("whenever you gain life"), and not
  one that only has it. So a card's own name doesn't count (it is `~`), and neither does what it
  only takes aim at, as in "destroy target artifact" (`AIMS`). A creature type counts if the
  commander names it, and less if the commander only is one. `aboutOf` adds what at least three
  of the deck's cards share, more than cards usually do, which weighs less than the commander:
  with more, each card taken would bring on more of the same.
- **The order** (`fitOf`) is the logarithm of a card's place among those that Commander decks
  play most, plus `WEIGHT` for its reasons and colors. That place is counted by EDHREC. It comes
  from Scryfall (`edhrec_rank`), and mtg-data's build keeps it.
- **How good they are**: `node tools/rate-suggestions.js` gives them the official Commander
  decks, and for each a made-up collection of 250 cards that fit, 40 of them the deck's. This is
  how many of the first suggestions the deck plays, on December 22, 2026. By chance it is 16%.

  | The deck has | Best fit: first 10 | first 20 | Often played: first 10 | first 20 |
  | --- | --- | --- | --- | --- |
  | only its commander | 63% | 57% | 52% | 37% |
  | 5 of its cards too | 66% | 58% | 52% | 37% |
  | 15 of its cards too | 68% | 62% | 50% | 35% |

  Run it before and after a change to the themes or the weights. It may flatter them a little:
  cards are also played more for being in those decks. Hardly any single weight or theme changes
  it, so also read what the page suggests for a few commanders, and why.
- A new theme goes into `THEMES`, or into `RARE` if few cards have it. If it works in a new way,
  it also goes into the made-up cards and decks of `tools/check-page.js` (`IDEA_CARDS`,
  `IDEA_DECKS`).
- **Never fetch anything from EDHREC**, such as its lists of what is played with each commander
  (json.edhrec.com). Its [terms](https://edhrec.com/terms) forbid scripts that ask the site for
  data, and sites like it that use its content. A link to it that the visitor presses is fine.
- [Scryfall's tags](https://scryfall.com/docs/api/tags), which say what cards do, were tried and
  left out: they added 2 or 3 points.

## The deck editor

`#decks/new` makes a deck, and `#decks/<id>/edit` changes or deletes one (`renderEditor`
in `index.html`). The collection's figures and filters are hidden there.

- **Cards.** The search box suggests the collection's cards by name, type, color, rarity
  or set, then Scryfall's by name (`/cards/autocomplete`). A pasted list is read as
  mtg-data's build reads it: `readList` repeats `mtgdata/decks.py` in JavaScript, and
  `fromScryfall` repeats `trim_card`, so change both sides together.
- **Importing.** `#decks/new/import` takes a pasted list or a file (`renderImport`); a file
  dropped, or a list pasted, in Decks goes the same way (`bring`). `standard` turns
  what other apps write into the format above *before* the editor reads it: tables (CSV,
  tabs), MTGO's `.dek` and Cockatrice's `.cod`, `SB:` lines, the set before the name, a
  sideboard after an empty line, and so on. So a new format goes there, and the two readers
  stay the same. It returns `notes` on what it did and which lines it left out, which the
  editor shows. A list never takes the place of an unsaved deck without asking.
- **Exporting.** `EXPORTS` has an entry for each app, with what its lists look like. A
  printing is written only when the deck's list names it or the collection has that very
  one, so that other apps choose freely otherwise. What each app reads was taken from its
  help pages, not tried in the apps (HISTORY.md in mtg-data has the sources).
- **Drafts.** Until a deck is saved, its changes are in localStorage:
  `mtg-collection.draft.new`, or `.draft.<file>` for a deck that exists.
- **Saving.** The page writes the list to `data/decks/<name>.txt` on mtg-data's `master`
  with GitHub's contents API (`repo.writeDeck`, `change` and `write`), under an "About" block with
  the deck's name and format, and `Plan yes` if it is only a plan. A deck keeps its file
  when it is renamed. GitHub wants the `sha` of the file being replaced, which
  collection.js gives for each deck, and refuses the save when the file has another by
  now. The page then looks at the file. If it changed or was deleted somewhere else, it
  asks what to do; if it didn't, the branch only moved during the save, and the page tries
  again. When the token can't write, it asks for a new one (`WRITE_TOKEN` is the link that
  fills in GitHub's form; README.md has the same link).
- **Waiting.** A save starts the workflow `.github/workflows/build.yml` in mtg-data, which
  builds the collection again in some 15 seconds. `mtg-collection.saving` lists what this
  browser waits for, for up to 30 minutes: decks, exports and prices (`isIn` says when each
  is there). The page fetches collection.js every few
  seconds until it has them, then loads again to show the deck, or offers to, if the
  visitor has gone to another part of the page. `mtg-collection.saved` carries the
  message over that. A deck can't be edited again while its last save is being built.

The workflow in `.github/workflows/pages.yml` publishes `index.html`, `icons/` and
the verified files in `ocr/6.0.1/` with GitHub Pages after each push to `master`. `icons/favicon.svg` is the
icon; the two PNG files in `icons/` are pictures of it, for browsers and phones that
don't use SVG icons: redraw them if it changes.

### Multi-set scanner, batch review and optional save

Open `#scan` from Menu → Scan or by direct link. The private directory listing for `docs/sets` is the
scanner's index. Cache its promise in memory, accept only lowercase alphanumeric
codes of 2–6 characters with a JSON extension, and use the existing album
index for labels. On listing failure, show the limited owned-set fallback and
retry on reopening. Local previews use the album index alone. Refresh the page
to discover new files. If the directory approaches GitHub's 1,000-entry limit,
switch to a generated manifest or the Git tree before extending it further.

Require a deliberate set choice. Use the printed code only to suggest a listed
set and stop on a conflict. Fetch only that catalog via `catalogFor`. Invalidate
stale matches on a change. Check unique lowercase printing UUIDs and exact
collector numbers before offering a preview. Number normalization is for
candidate search only. Explicit confirmation always uses the original catalog
fields including symbols and suffixes. Support manual face names and reuse
`picture` with sanitized CDN images for reversible cards. OCR still targets the
modern English layout. An older frame or missing symbol needs a manual check.

Preview is read-only. Keep the original catalog entry
separate from the copy shown in Sets so a translated printing cannot change the
match. Keep suffixes, reject conflicting evidence, and let the user choose between
duplicate names. Never trust OCR to determine finish, condition or ownership.
The candidate uses the existing CDN image helper. No Scryfall API calls are needed.

Keep recognition inside the single HTML file, outside `show`. Each `renderScan`
creates one `createScanRecognition({scanNumber, fold})` session. Its synchronous
`match(list, fields, label)` also handles manual input without loading OCR.
Only `read(canvas)` starts the worker. Use `busy` and `warm` for the controls,
`cancel()` to discard an active read and `stop()` to release even an idle worker.
A discarded crop can finish after another read starts. Check worker identity
inside the session and the view generation before updating the UI. The view
owns camera access, catalog selection, preview and batch actions.

Capture requires a secure context and an explicit tap. Keep the photo and extracted
text in this view only. Stop tracks on capture, cancel, page hide and navigation.
Only three cropped strips go to the local worker. Initialize once per worker
and run one read at a time. Keep it warm for up to 90 seconds after a successful
read. Terminate on cancellation of an active read, failure, clearing the batch,
hiding the page or leaving the scanner. Ignore late results and stop late streams.
The page uses the pinned Tesseract.js 6.0.1 worker protocol directly, with the
6.0.0 LSTM core and English 1.0.0 data. No vendor script runs in the page with
the token. Keep the worker, core and language URLs same-origin. Verify the npm
SHA-512 pins and licenses when updating. A bad archive must stop the build.

Keep the confirmed batch inside `show` only. Group by set, exact collector number
and catalog UUID. Sort the review by set and number. A repeated printing requires
a deliberate extra copy. A replacement
moves one copy only after confirmation. Switching views keeps confirmed rows in
this tab. Reload or tab eviction loses them even if the browser skips the unload
warning. Never put drafts in storage, URLs or logs. Only the explicitly reviewed
CSV may leave the page for the private repository. Keep OCR output and pixels out
of every request.

Opening Review batch reuses the existing `loadReferences` cache and prices by
catalog ID. Multiply positive EUR cents by quantity, show the date and priced
copy count, and label a foil fallback. With incomplete coverage show a subtotal,
or unknown if there are no priced copies. At the final review use only the
selected finish and report missing prices. Never infer a purchase price.

**Write boundary.** Keep every group blank until the user chooses language,
finish and condition. Require the total for each printing to match the batch.
Recheck each distinct catalog once by blob SHA in the same Git tree. Require
the reviewed names, IDs and numbers to match within their own set. Verify that
the built collection lists every source at its current blob SHA. Only the final
confirmation writes an additive `data/raw/scan_<uuid>.csv`. Keep the UUID column
so the Python reader can distinguish two legitimate identical batches. Its
Scryfall ID identifies the catalog printing. The existing build can localize it
from the explicit language. Do not set purchase or account fields.

**Recovery.** Before publishing the commit, record only filename, blob SHA,
parent and commit in `mtg-collection.scan-pending`. If the ref update loses its
reply, compare those IDs against GitHub. Retry only an unchanged, verified
single-file addition with the original parent. No force or automatic rebase.
With a different blob at the same path, stop and inspect the source history.
After a verified save, the existing build watcher checks the source SHA.
An overdue build needs investigation, never another batch. See README for undo.

**CSV imports.** Never offer scanner files as ordinary replacements. Manual
supplements start unchecked. With active scans, suppress name-based replacement
suggestions for exports containing set codes missing from the incoming file.
Exclude renamed scanner exports, reject unreadable
or modified scanner schemas, and ask about possible overlaps separately. Match
by exact set, number, printing ID, finish, language and condition. Keep the
existing header and batch UUID column so single-set MSH sources round-trip
unchanged. With no ID in a Moxfield export, accept only a unique scanned ID for
the exact set and number. Missing slots, padded lookalikes and conflicting or
translated IDs give no transfer credit. Never match across sets by name. One
incoming copy covers at most one scanned copy, even across several files.
Explicit zero keeps all copies. In one non-forced commit,
write the original export bytes and the reviewed remaining rows or remove fully
transferred files. Any head change with active scan sources requires re-review.
Remind users to reload older clients and avoid direct uploads to raw. Keep price failures retryable.

For a check using Playwright Chromium, stage a fresh directory outside the checkout.

```sh
preview=$(mktemp -d)
cp -R index.html icons "$preview/"
python3 tools/prepare-ocr.py "$preview"
node tools/check-scan.js "$preview"
```

This uses synthetic cards and the real reader behind intercepted HTTPS requests.
For a private desktop preview, copy `docs/collection.js`, `docs/set-prices.json`
and the desired `docs/sets/<code>.json` files
from mtg-data into the same relative paths under the preview root, omitting
`docs/`. Serve only on loopback with
`python3 -m http.server 8080 --bind 127.0.0.1 --directory "$preview"` and open
`http://127.0.0.1:8080/#scan`. Never publish that directory. For an iPhone trial,
serve only the public build over trusted HTTPS on an approved, isolated preview
origin. Use the normal sign-in with read-only access on that trusted origin.

Try 30 physical cards spread across several sets, including reprints, double
faces, symbols, alternate art and foils. Add five wrong-set controls. Repeat
in diffuse light and with glare.
Manually tally first-read exact set and number, incorrect strong matches, and
the share needing correction or a retry. Time Read card to result, separating
first download from repeat median and p95. Record no photos or tokens. Suggested
targets are at least 90% exact in diffuse light, zero false strong matches,
at most 20% requiring correction and repeat p95 under 5 seconds. Report glare
separately. A small trial cannot establish general accuracy.

For the batch trial, mix sets. Include two copies of one printing and another
variant of the same name. Check that changing sets and replacing one copy keeps
the correct counts for both printings. Repeat one capture by mistake and skip it, add a legitimate copy,
replace a single copy, cancel a correction, adjust counts and remove a row.
Compare the final batch against a hand tally. Check the dated subtotal including
a missing price where available. Lock the phone during a capture, return and
check that the camera stopped and confirmed rows remain if the tab survived.
Time matched images with a new worker and a reused worker separately.

Require a correct final tally, no silent additions and no photo or credential
leak. Stop the physical trial at Review addition. Exercise writes only against
the mocked GitHub API with `node tools/check-page.js <mtg-data> <screenshots> batch`.
This check uses temporary synthetic exports, the real offline Python build,
a second browser page, stale heads and dropped replies on either side of the
ref update. The mixed batch check reuses the same name and number in separate
sets and verifies a partial transfer alongside a legacy batch and a manual file.
Keep screenshots outside both repositories.

## Offline web checks

`.github/workflows/check-web.yml` checks pull requests to master without
requesting GitHub token permissions (`permissions: {}`). It fetches the public
merge commit anonymously and exports only the page, icons, test scripts, import
cases and OCR preparation code. Do not add a private checkout, secrets, caches
from other runs or screenshot uploads. Pages publishes independently.

Setup needs public Git, package archives and container images. The workflow
checks SHA-512 for both Playwright packages and uses the existing OCR checksums.
Keep the two Playwright packages and the browser image on the same version.
Container tags pin releases but can be rebuilt upstream. Both containers have
networking disabled, no runner credentials and read-only inputs. Only the OCR
preparation step can write to its temporary site. The test step writes to
temporary storage and discards its screenshots.

For a local run use Node 24, Playwright 1.62.1 with Chromium and Python 3.12.
With the three verified npm archives for `prepare-ocr.py` in `$ARCHIVES`, run
these commands from this repository. Use a clean copy without local previews.

```sh
site=$(mktemp -d)
cp index.html "$site/"
python3 -IB tools/prepare-ocr.py "$site" "$ARCHIVES"
bash tools/check-public.sh "$site"
```

For one browser group use `node tools/check-page.js --synthetic "$(mktemp -d)" look rulings`.
This mode builds the landing page from two invented cards and a deck. The other
sections reuse their own examples. It blocks service workers, mocks external
resources, rejects unexpected requests and checks the guard with an unhandled
address. Docker provides the independent network boundary in CI.

The public suite covers both clients, imports, scanner transfers, local OCR
and 13 browser sections on phone and desktop. Keep running the full integration
checks separately when a change needs the Python build. These include editor
saves, Update, batch reconciliation, comparing the two import readers and
checking the generated price series. Never put build outputs in this repository.

## Checking the offline build clock

`tools/check-page.js` uses `offlineBuildArgs` for the initial fixture build,
the simulated post-save build and the rebuild with older prices. Keep UTC
scoped to these Python subprocesses. The browser retains its local time zone
while refresh requests and daily value checks use the same UTC day as Actions.

Run the same Update scenario on opposite sides of the date line to catch
a local date slipping into a daily snapshot. These checks need the Python
package in a directory, Playwright and Chromium. They use synthetic exports,
temporary builds and a simulated GitHub API. Keep screenshots outside the repo.

```sh
out=$(mktemp -d)
TZ=Pacific/Kiritimati node tools/check-page.js ../mtg-data "$out/east" update
TZ=Pacific/Honolulu node tools/check-page.js ../mtg-data "$out/west" update
```

Both runs must pass the desktop and phone checks for the day, card count,
total and price delta. A standalone collection.js skips the Update tests.
The runner still uses the real UTC clock, so a run spanning UTC midnight can
cross two different days.

## Do the work yourself

The owner wants every step done for them: never ask them to run a command, move a file
or merge.

- Before merging a change to `index.html`, check it in a browser with
  `node tools/check-page.js <path to mtg-data>`. It needs Playwright with Chromium, as
  Claude Code's cloud sessions have, and Python. It opens the page as if it were online,
  stands in for GitHub's and Scryfall's APIs, and goes through the token form, the
  collection, a card's panel, the filters, the decks and one deck, on a computer screen and
  on a phone screen. It also imports lists as other apps write them (`FOREIGN`: add one for
  each new format), and makes, saves, exports, changes and deletes a deck, in a temporary
  copy of mtg-data that it builds after each save, as the workflow there does. It checks the
  formats' rules on made-up decks, one for each rule (`RULE_DECKS`: add one for each new
  rule), the statistics on others (`MANA_DECKS`, `LAND_DECKS`), the suggestions on others
  (`IDEA_DECKS`), and the shared cards on others (`SHARED_DECKS`). It checks the value over time with made-up days (`DAYS`, `manyDays`), and the
  price changes with made-up cards, one for each way that a price and its copies can go (`MOVED`),
  and with the real ones, which have to add up to what the build says. It checks the price over time
  of each of those cards too (`COSTS`), and what the panel of every real card says of it. And it
  updates a made-up collection with new exports, and asks for new prices (`checkUpdate`). The
  twenty runs go at once, so it takes some 40 seconds. While you work on
  one part, name it after the folder for the screenshots, such as `update`, and run them all
  before merging. It fails on script errors, Content Security Policy reports (a new host for
  pictures, fonts or data must be added to the policy), missing files and pages wider than the
  screen. Look at the screenshots it keeps, then check what your change does.
- It can't show that GitHub takes a save: only the owner's token can, on the page itself.
  After changing how the page saves, ask the owner to save a deck, or to update the prices,
  and tell you what the page says.
- Its screenshots show the collection, so it keeps them outside this repository. Never
  commit them or a copy of the collection.
- To test with other decks, use a copy of mtg-data outside both repositories: add deck
  lists to its `data/decks/`, run `python3 -m mtgdata build` there, and give the check
  that copy.
- To look at the page by hand, put copies of `docs/collection.js` and `data/prices.json` beside
  `index.html`, serve this folder (`python3 -m http.server`) and open http://localhost:8000/.
- Commit, push your branch, open a pull request to `master` and merge it yourself with a
  rebase merge. The owner asked for this, so don't ask first.
- Merging starts the workflow. Check that the run succeeds
  (`gh api "repos/jacagi/mtg/actions/runs?per_page=1"`) and that
  https://jacagi.github.io/mtg/ serves the new page. Without the owner's token it shows
  only the token form; the check above covers the rest.

## Write everything down

The owner wants to be able to go on from the repositories alone if a conversation is
lost, so whatever someone would need to continue goes into the files:

- In the same pull request as a change to the page, update this file (how the page
  works) and README.md (what it does, for the owner and for visitors).
- Then add an entry to HISTORY.md in `jacagi/mtg-data`, in a pull request there that you
  merge the same way: what changed, why, what was decided, and the pull requests. Its
  CLAUDE.md says how.
- Ideas and questions that aren't settled go in IDEAS.md in `jacagi/mtg-data`.
- Keep details about the collection out of this repository: out of its files, commit
  messages and pull requests. They go in `jacagi/mtg-data`.

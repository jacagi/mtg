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

The page fetches `docs/collection.js` from that repository's `master` through GitHub's
API, in the browser, with an access token the owner enters once per browser. The token is
for that repository only, with Contents set to "Read and write" so that the deck editor
can save, or to "Read-only" in a browser that only looks. The page keeps it in
localStorage (`mtg-collection.token`) and sends it only to api.github.com. The
Content-Security-Policy in its `<head>` allows connections there and to api.scryfall.com,
where the deck editor looks cards up, and nowhere else. localStorage also keeps the
visitor's choice of sort, view, currency and app to export for (`mtg-collection.sort`,
`.view`, `.currency` and `.export`). On localhost the page reads `collection.js` beside it
instead, for previews (`.gitignore` keeps that copy out of git), and can't save decks.

A click on a card opens its panel, a `<dialog>`: the picture, the rules text and stats
that mtg-data's build keeps from Scryfall, and the copies in the collection. Its arrows,
the arrow keys and a swipe go through the cards that were listed (`openCard(g, list)`).
Mana symbol pictures come from svgs.scryfall.io. A panel (`openPanel`) adds a step to the
browser's history, so the back button, or a phone's back gesture, closes it.

The page has two parts, each with its own address: the collection (no `#`) and the
decks, `#decks` for the list and `#decks/<id>` for one deck, where `<id>` is the deck's
`id` in collection.js. Going from one to another adds a step to the history
(`pushState`), and `popstate` draws the part the address names, so the back button
works there too. The decks come from `decks` and `deckCards` in collection.js; a deck
counts a card as in the collection if the collection has it in any printing or language
(the same `oracle_id`), and a card can be in several decks.

## The design

The owner asked for the design to be polished on December 22, 2026. It kept the brown and
gold of the icon, and Cinzel for titles over Inter for everything else.

- **Colors** are the variables at the top of the styles, each with its light and dark value
  (`light-dark()`). Use those, not new ones. `--accent` marks links, the focus and what is
  chosen, and `--gold` does on the brown band. Red (`--bad`, `--red`) only means missing, an
  error or deleting.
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

## The deck editor

`#decks/new` makes a deck, and `#decks/<id>/edit` changes or deletes one (`renderEditor`
in `index.html`). The collection's figures and filters are hidden there.

- **Cards.** The search box suggests the collection's cards by name, type, color, rarity
  or set, then Scryfall's by name (`/cards/autocomplete`). A pasted list is read as
  mtg-data's build reads it: `readList` repeats `mtgdata/decks.py` in JavaScript, and
  `fromScryfall` repeats `trim_card`, so change both sides together.
- **Importing.** `#decks/new/import` takes a pasted list or a file (`renderImport`); a file
  dropped, or a list pasted, on the Decks tab goes the same way (`bring`). `standard` turns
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
  with GitHub's contents API (`github`, `change` and `write`), under an "About" block with
  the deck's name. A deck keeps its file when it is renamed. GitHub wants the `sha` of the
  file being replaced, which collection.js gives for each deck, and refuses the save when
  the file has another by now. The page then looks at the file. If it changed or was
  deleted somewhere else, it asks what to do; if it didn't, the branch only moved during
  the save, and the page tries again. When the token can't write, it asks for a new one
  (`WRITE_TOKEN` is the link that fills in GitHub's form; README.md has the same link).
- **Waiting.** A save starts the workflow `.github/workflows/build.yml` in mtg-data, which
  builds the collection again in some 15 seconds. `mtg-collection.saving` lists the decks
  this browser waits for, for up to 30 minutes. The page fetches collection.js every few
  seconds until it has them, then loads again to show the deck, or offers to, if the
  visitor has gone to another part of the page. `mtg-collection.saved` carries the
  message over that. A deck can't be edited again while its last save is being built.

The workflow in `.github/workflows/pages.yml` publishes `index.html` and `icons/`, and
nothing else, with GitHub Pages after each push to `master`. `icons/favicon.svg` is the
icon; the two PNG files in `icons/` are pictures of it, for browsers and phones that
don't use SVG icons: redraw them if it changes.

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
  copy of mtg-data that it builds after each save, as the workflow there does. The four runs
  go at once, so it takes some 30 seconds. It fails on script
  errors, Content Security Policy reports (a new host for pictures, fonts or data must be
  added to the policy), missing files and pages wider than the screen. Look at the
  screenshots it keeps, then check what your change does.
- It can't show that GitHub takes a save: only the owner's token can, on the page itself.
  After changing how the page saves, ask the owner to save a deck and tell you what the
  page says.
- Its screenshots show the collection, so it keeps them outside this repository. Never
  commit them or a copy of the collection.
- To test with other decks, use a copy of mtg-data outside both repositories: add deck
  lists to its `data/decks/`, run `python3 -m mtgdata build` there, and give the check
  that copy.
- To look at the page by hand, put a copy of `docs/collection.js` beside `index.html`,
  serve this folder (`python3 -m http.server`) and open http://localhost:8000/.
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

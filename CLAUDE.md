# mtg

The page that shows the owner's Magic: The Gathering collection, online at
https://jacagi.github.io/mtg/. This repository is public: never commit anything private
to it, the collection or a token included. Whatever is committed here stays public:
GitHub keeps the commits of every pull request, so erasing an early copy of the
collection took deleting this repository and creating it again.

The collection is in the private repository `jacagi/mtg-data`, whose CLAUDE.md
describes each update. The page fetches `docs/collection.js` from that repository's
`master` through GitHub's API, in the browser, with a read-only access token the owner
enters once per browser. It keeps the token in localStorage (`mtg-collection.token`)
and sends it only to api.github.com; the Content-Security-Policy in its `<head>` allows
no other connections. On localhost it reads `collection.js` beside it instead, for
previews (`.gitignore` keeps that copy out of git).

A click on a card opens its panel, a `<dialog>`: the picture, the rules text and stats
that mtg-data's build keeps from Scryfall, and the copies in the collection. Mana symbol
pictures come from svgs.scryfall.io. The panel adds a step to the browser's history, so
the back button, or a phone's back gesture, closes it.

The page has two parts, each with its own address: the collection (no `#`) and the
decks, `#decks` for the list and `#decks/<id>` for one deck, where `<id>` is the deck's
`id` in collection.js. Going from one to another adds a step to the history
(`pushState`), and `popstate` draws the part the address names, so the back button
works there too. The decks come from `decks` and `deckCards` in collection.js; a deck
counts a card as in the collection if the collection has it in any printing or language
(the same `oracle_id`), and a card can be in several decks.

The workflow in `.github/workflows/pages.yml` publishes `index.html` and `icons/`, and
nothing else, with GitHub Pages after each push to `master`. `icons/favicon.svg` is the
icon; the two PNG files in `icons/` are pictures of it, for browsers and phones that
don't use SVG icons: redraw them if it changes.

## Do the work yourself

The owner wants every step done for them: never ask them to run a command, move a file
or merge.

- Before merging a change to `index.html`, look at it in a browser: put a copy of
  `docs/collection.js` from `jacagi/mtg-data` beside it, serve this folder
  (`python3 -m http.server`) and open http://localhost:8000/. Watch the console for
  Content Security Policy errors: a new host for pictures, fonts or data must be added
  to the policy.
- Commit, push your branch, open a pull request to `master` and merge it yourself with a
  rebase merge. The owner asked for this, so don't ask first.
- Merging starts the workflow. Check that the run succeeds
  (`gh api "repos/jacagi/mtg/actions/runs?per_page=1"`) and that
  https://jacagi.github.io/mtg/ serves the new page. Without the owner's token it shows
  only the token form; check the collection itself in the preview.

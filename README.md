# mtg

My Magic: The Gathering collection: **https://jacagi.github.io/mtg/**

Search the cards, filter them by set, color, rarity, finish and deck, sort them by value,
name, set or date, and see them as cards or as a table. Tap a card to read what it does,
to see your copies of it, with their prices, and the decks it is in. Card details, images
and market prices come from [Scryfall](https://scryfall.com): euros from Cardmarket,
dollars from TCGplayer.

The Decks tab shows each deck's cards by type, with the ones not in the collection marked.
It also makes, changes and deletes decks. Pick cards by name, your own first and then any
that Scryfall has, or paste a list from Moxfield, Archidekt, MTG Arena or MTGO.

The collection itself is private. It is built from my Moxfield and ManaBox exports in
the private repository `jacagi/mtg-data`. The page fetches it from there, and saves decks
there, through GitHub's API, with an access token for that repository only. The first
time the page is opened in a browser, it asks for the token. It keeps it in that browser's
storage and sends it only to GitHub; "Forget it", at the bottom of the page, removes it.

| File | What it is |
| --- | --- |
| `index.html` | The page. |
| `icons/` | The page's icon, for browser tabs and phone home screens. |
| `.github/workflows/pages.yml` | Publishes the page with GitHub Pages whenever `master` changes. |
| `tools/check-page.js` | Checks the page in a browser before a change is merged. It isn't published. |
| `CLAUDE.md` | How Claude works on the page. |

The documentation for the whole project, with what was decided and why and the ideas
not built yet, is in `jacagi/mtg-data`: its README.md, HISTORY.md and IDEAS.md.

## The access token

1. Create it with
   [this link](https://github.com/settings/personal-access-tokens/new?name=Magic+collection+decks&description=Reads+the+Magic+collection+and+saves+decks+in+mtg-data&target_name=jacagi&expires_in=none&contents=write),
   which fills in most of the form. Under "Repository access", choose "Only select
   repositories" and pick `jacagi/mtg-data`. Under "Permissions", "Contents" must be "Read
   and write": the page saves decks there. Then click "Generate token".
2. Copy the token and paste it into the page, once on each browser you use.

With "Contents" set to "Read-only", the page shows the collection but can't save decks.
When you save one, it asks for a token that can; delete the old one on GitHub then.

Whoever has the token can change the files in `jacagi/mtg-data`, though git keeps every
earlier version. So if you lose a device that has it, delete the token in GitHub's
settings (Developer settings, Personal access tokens, Fine-grained tokens) and make a new
one.

Magic: The Gathering is a trademark of Wizards of the Coast. This page is unofficial fan
content.

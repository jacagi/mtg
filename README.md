# mtg

My Magic: The Gathering collection: **https://jacagi.github.io/mtg/**

Open **Menu** at the top right to switch between Collection, Sets, Decks and About.
Choose **Scan** to identify cards or **Update** to import a collection export.
The currency switch stays in the header.

**Sets** shows an album for each set with confirmed copies. Browse by collector
number or filter the album to see which printings you have and which are missing.
**About** explains what you can do with the collection and where the data comes from.

In **Sets**, open a card and choose **Add to Wantlist**. A star marks it in the album.
**Wantlist** shows targets across sets, with **Missing** and **Owned** filters. Use
**Refresh list** to see changes from another device. Saving needs write access to the
private data repository. The list stays readable with read-only access.

The album estimate covers its selected range, even while searching. Both estimates
count one copy per missing collector number, including variants, in any language or
finish. They use weekly Scryfall EUR references, regular first and foil as a fallback.
Check the date and unpriced count next to a subtotal. Shipping is excluded. Cardmarket
links open product pages where available. No seller offers are collected.

In Collection and Sets, tick **Legendary** to see cards with that supertype on
either face. You can combine it with the other filters.

Search the cards, filter them by set, color, rarity, finish and deck, sort them by value,
name, set or date, and see them as cards or as a list. The figures at the top filter them
too: tap a color or a set there. Tap a card to read what it does, to see how its price changed
since you have it, your copies of it, with their prices, and the decks it is in; the arrows, or a
swipe, go on to the next card. **Rules & interactions** shows the two most recent official
card-specific rulings when available, with more in an expandable list. They explain edge cases
and how abilities resolve, in English, from Scryfall.
Card details, images, market prices and banned lists come from
[Scryfall](https://scryfall.com): the euros from Cardmarket, the dollars from TCGplayer.

**Price over time** shows the daily Scryfall record for one printing and finish.
Compare the last dated quote with the same currency exactly 7, 30 and 90 calendar
days earlier. Each comparison gives the amount and percentage change. “No quote”
means the comparison date has no usable price. Gaps break the line. The weekly
EUR estimate in Sets and Wantlist stays separate. A missing card can still show
a daily record if the exact printing and finish have been tracked before.

The line under the headline says what the collection gained or lost since the day before. It opens
**Value over time**: a curve of what it was worth each day, which tells apart what came from prices
and what from cards that were added or taken out. Under it, **Price changes** lists the cards whose
prices rose or fell the most, over the last day, week or month, or since the start.
If the collection has no snapshot on the first day of a selected period, the
chart starts at the last available snapshot before that day. Individual card
comparisons still require exact dates.

**Update**, under the figures, brings the collection up to date. It takes a new export from
Moxfield or ManaBox, shows which cards it adds and which are gone, and saves it once you say
so. New prices and banned lists come by themselves every day, or at once with an export or the
button for them.

**Decks** shows each deck's cards by type. It marks the ones that aren't in the collection,
and those that other decks need too, if there are too few copies for all of them. It also makes,
changes and deletes decks:

- **New deck** makes one by picking cards by name, your own first and then any that
  Scryfall has. Changing or dismissing the search cancels old suggestions. If Scryfall
  asks the page to wait, you can still search your own cards and read previously loaded
  rulings. Try a new search after the pause.
- **Import a list** reads one from another app: Moxfield, ManaBox, Archidekt, MTG Arena,
  Magic Online, Deckstats, Cockatrice or a spreadsheet. Paste the list, choose its file, or
  drop the file on the decks. You see the cards before you save the deck.
- **Format**: a deck is for Commander, Standard, Pioneer, Modern, Legacy, Vintage or
  Pauper, or Casual, which has no rules. The page checks it against its format's rules: the
  number of cards, repeated and banned ones and, in Commander, the commander and its
  colors. It says why a deck isn't legal, and the editor marks each card that breaks a rule.
- **Suggestions**, while you pick cards for a deck with a commander, are cards of the
  collection that go with it, each with the reason and a button that adds it: those that share
  something with the commander or the deck, those that many Commander decks play, and lands.
  For a Commander deck without a commander, they are cards that can be one.
- **Build around** lets you pick a core card already in the main deck, command zone
  or companion slot. In Commander choose your commander first. Suggestions match
  rules text and creature types in either direction. Review the cards together
  before adding one with **+**. Only **Save deck** writes the deck to GitHub.
- **Free copies only** hides cards needed elsewhere when none are left for you.
  **Deck check** counts confirmed copies across languages and finishes, including
  demand from the sideboard. It separates missing copies from those you would
  need to move from another active deck. Expand it to review printings and
  optionally show available Cardmarket product links. Nothing goes into Wantlist.
  When another active deck requests a specific printing and finish, suggestions
  prefer a spare copy if one is available. Review the selected version in the
  draft before saving.
- **Statistics**, on a deck, are its mana curve, its average mana value, how many lands it has
  beside how many such decks usually have, and how much its cards need each color beside how
  many of its lands make it. Tap a bar or a color to see its cards. The editor shows them too,
  while you pick cards.
- **Shared cards**: when several decks need more copies of a card than there are, each of them
  marks it and says which others need it, on the deck, in the card's panel and in the editor. A
  deck that you mark as "Only a plan" takes no cards from the others.
- **Export**, on a deck, writes its list as the app you choose reads it, to copy, download
  or share. "List what is missing" does the same with only the cards you lack, such as for
  a Cardmarket wants list. It can also have those that you share with other decks.

The collection itself is private. It is built from my Moxfield and ManaBox exports in
the private repository `jacagi/mtg-data`. The page fetches it from there, and saves exports
and decks there, through GitHub's API, with an access token for that repository only. The first
time the page is opened in a browser, it asks for the token. It keeps it in that browser's
storage and sends it only to GitHub; "Forget it", at the bottom of the page, removes it.

If a read fails, use the view's retry or refresh control. If a save loses its
reply, check the current file or refresh the list before repeating the change.
For scans, use the [batch recovery steps](#saving-a-batch) to check the original
save before adding any more copies.

| File | What it is |
| --- | --- |
| `index.html` | The page. |
| `icons/` | The page's icon, for browser tabs and phone home screens. |
| `.github/workflows/pages.yml` | Publishes the page with GitHub Pages whenever `master` changes. |
| `.github/workflows/check-web.yml` | Checks pull requests with made-up data, without deploying or connecting to a collection. |
| `tools/check-public.sh` | Runs the [offline web checks](CLAUDE.md#offline-web-checks) with a staged scanner and Playwright. |
| `tools/prepare-ocr.py` | Verifies and stages local OCR assets at build time. |
| `tools/check-scryfall.js` | Checks request spacing, cancellation and recovery with a simulated clock and network. |
| `tools/check-github.js` | Checks credentials, request formats and error handling with simulated GitHub responses. |
| `tools/check-imports.js` | Checks synthetic imports, scanner transfer limits and exact CSV changes without a browser. Pass the data checkout to compare both readers. |
| `tools/check-scan.js` | Tests the scanner with synthetic cards, a simulated camera and a delayed crop failure after cancellation. |
| `tools/check-page.js` | Checks the page in a browser. Simulated offline builds use UTC. See [time zone checks](CLAUDE.md#checking-the-offline-build-clock). |
| `tools/rate-suggestions.js` | Measures how good the suggestions are, with official decks. It isn't published. |
| `CLAUDE.md` | How Claude works on the page. |

The documentation for the whole project, with what was decided and why and the ideas
not built yet, is in `jacagi/mtg-data`: its README.md, HISTORY.md and IDEAS.md.

### Scan a card (experimental)

Choose **Menu → Scan** or open [Scan](https://jacagi.github.io/mtg/#scan) directly.
Leaving Scan stops the camera. Return through the same menu to resume a batch in
this tab or check a pending save. Choose **Set to search**. The list comes
from the private set catalogs. New catalogs appear on reload. The scanner keeps
the chosen set between captures in this tab. Switch it for the next card whenever
needed. If the printed code disagrees, check the card and either correct the code
or tap **Search** for the suggested set. A name or number alone never selects a set.

Use the camera over HTTPS or choose a photo. Keep a single card upright in even
light. Drag, rotate and zoom so the title and the two lines at bottom left sit inside the
guides. Tap **Read card**. The first read loads about 7 MB of English OCR files.

Compare the picture, set code and exact collector number with the card. Check
the catalog ID before confirming. Use **Turn over** when both images are available.
A strong match requires all three text fields to agree with a single catalog
entry. Reflections, alternate
frames and non-English titles can confuse the reader. Correct the fields and tap
**Find printing**, or clear the name and look up the printed number. You can also
search by name or face without a photo and pick a variant. For older layouts,
letters, stars and other symbols, type the complete number including the suffix.
Skip any printing you cannot verify. The language shown belongs to
the catalog entry. The scanner does not determine language, foil or condition.

**Confirm preview** discards the photo and adds one reviewed copy to a temporary
batch. **Next with camera** opens the camera for the next card. **Scan another**
also lets you use a photo or enter the details by hand. **Try again** clears a
reading. If the printing is already in the batch, choose **Skip this reading** or
**Add another copy**. The app never uploads or stores photos.

Open **Review batch** to see printings and copy counts grouped by set. Use **+** and **−**
to change a count. **Rescan one** lets you replace a single copy by scanning or
typing the correct printing. The original stays until you confirm. **Remove**
takes out that entire row. **Clear batch** discards all rows after confirmation.

The estimate uses the same weekly Scryfall EUR references as Sets. Each copy
counts once. A foil fallback is labeled and says nothing about your card's finish.
The date and coverage appear with the estimate. A subtotal omits unpriced copies.
Once you choose the finishes, **Review addition** uses only matching finish
prices. An unavailable foil or etched price stays unknown.
Reference art comes from Scryfall's image CDN. Read-only access is enough to
scan and review. An estimate is never recorded as a purchase.

### Saving a batch

Unsaved cards stay in memory in this tab. Reloading, closing the page or losing
a background tab discards the draft. To add cards, open **Review batch → Prepare
to save**. Choose language, finish and condition for every group. Use **Split one
copy** when copies differ. The quantities must add up to the original count.

**Review addition** checks the current collection and each set in the batch.
Check each set code, number and catalog ID. Review the increase per printing
and the new total. Confirm that
these are additional physical copies. Only **Save batch to collection** writes
a new CSV to the private repository. It needs Contents read and write. A change
on another device requires another review.

If the connection drops, use **Check save status**. **Retry same commit** is
available only after verification. Never rescan a batch to retry it. A saved
source may take a few minutes to appear. Check the build status in the banner
and the scanner files under **Update**. For a failed build, fix or rerun the
build without adding another file.

### Checking collection exports

**Update** accepts UTF-8 CSV or JSON, including a leading BOM. A blank or
absent quantity means one copy. Zero leaves out that row. Use whole decimal
counts. A zero fractional part such as `2.0` or quoted `"2,0"` is allowed.
Avoid thousands separators. Fractions, signs, exponents, conflicting counts
and totals above 9,007,199,254,740,991 stop the import. Correct the original
file before trying again. No partial selection of valid cards is saved.

If multiple files have identical bytes, the build counts one source. Update
shows which files stay together and protects the group from replacement.
A new export using one of those filenames gets a separate name. Review any
overlap before adding it. A confirmed group can coexist with a new scanner
batch. If the build is pending, wait for it to finish. A renamed scanner file
or a CSV copied as JSON needs inspection before another update.

### Later exports and recovery

Use the updated **Update** page for subsequent Moxfield or ManaBox exports.
Reload old tabs first. Check which earlier exports the file replaces. When scans
exist, exports with missing or different set codes start unchecked. Keep
supplemental manual files unless you deliberately
replace them. Scanner files are separate. For each possible overlap, enter the
number of physical copies already included in the incoming file. Use **0** to
keep all scanned copies if the exported ones are separate. If one of three
copies is now in the export, enter **1** and two remain in the batch. A single
exported copy cannot cover two batches. Older MSH batches work unchanged.
Use the exact set, number, language, finish and condition. A supplied printing ID
must match. For exports without one, the set and exact number must identify a
single scanned ID. Never transfer copies just because the name looks right.

If details are missing or conflict, correct the export before transferring
copies. Verify the new total before **Update the collection**. The export and
any scanner adjustments are one commit. Uploading directly to GitHub skips
these checks. Earlier scanner versions reject mixed files during import.

To undo a mistake, identify the private source commit by its filename. Check
for subsequent imports involving that file. If untouched, revert that single
source commit in the private repository and let the build run. After later
edits, compare the affected sources with their previous versions and restore
only the outstanding quantities together in a reviewed commit. Restoring a
whole batch after a transfer can double count copies.

## The access token

1. Create it with
   [this link](https://github.com/settings/personal-access-tokens/new?name=Magic+collection&description=Reads+the+Magic+collection,+and+saves+it+and+its+decks,+in+mtg-data&target_name=jacagi&expires_in=none&contents=write),
   which fills in most of the form. Under "Repository access", choose "Only select
   repositories" and pick `jacagi/mtg-data`. Under "Permissions", "Contents" must be "Read
   and write": the page saves the collection and the decks there. Then click "Generate token".
2. Copy the token and paste it into the page, once on each browser you use.

With "Contents" set to "Read-only", the page shows the collection but can't save anything.
When you save something, it asks for a token that can; delete the old one on GitHub then.

Whoever has the token can change the files in `jacagi/mtg-data`, though git keeps every
earlier version. So if you lose a device that has it, delete the token in GitHub's
settings (Developer settings, Personal access tokens, Fine-grained tokens) and make a new
one.

Magic: The Gathering is a trademark of Wizards of the Coast. This page is unofficial fan
content.

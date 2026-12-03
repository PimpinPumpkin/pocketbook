# <img src="icons/icon.svg" width="40" align="top" alt=""> Pocketbook

A quick, phone-first monthly spending tracker. Free and open source (MIT).

The same files run two ways:
- **As a Standard Notes editor.** Your data lives in a note: end-to-end encrypted and synced by Standard Notes.
- **On its own**, from any static host (GitHub Pages, Cloudflare Pages, your own server). Open it in a browser and
  optionally install it to your home screen. It works offline, and your data stays in that browser on that device:
  there is no server, account, tracking or outside request.

<p>
  <img src="docs/screenshots/phone-add.png" width="270" alt="Adding an entry on a phone: typing 'groc' suggests Groceries">
  &nbsp;
  <img src="docs/screenshots/phone-stats-dark.png" width="270" alt="Monthly totals per category in dark mode">
</p>

![On a wider screen the totals sit beside the list](docs/screenshots/desktop.png)

<details><summary>Dark mode on a wider screen</summary>

![Dark mode on a wider screen](docs/screenshots/desktop-dark.png)
</details>

<sub>Screenshots use made-up sample data (`dev/screenshot-sample.json`); `node dev/screenshots.mjs` regenerates them.</sub>

- **Quick add**: amount, description, charge code. Every entry starts dated today; tap **Today** to pick another
  day for the next one (it goes back to today afterwards).
- **Keyboard stays down after adding** on phones, so you can see the new entry and totals. Turn on "Open the keyboard again" in ⚙ if you add several in a row.
- **No code memory**: the code starts empty each time, so autofill or a tap picks it (tap a chip again to unselect).
  If you'd rather keep the last code selected, turn that on in ⚙.
- **Autosuggest**: start typing and it offers matches with their code ("groc" → Groceries · `F`, "ga" → Gas · `G`).
  Enter (or Tab) takes the highlighted one; tap any suggestion to pick it. It learns from your entries, and your own
  past code for a description beats the built-in starter list (`SEED` in `app.js`).
- **Layout**: on a phone the entry box comes first, with a one-line total under it. Tap it to expand the full stats.
  On a wider screen the stats sit in a column beside the list.
- **Income / refunds**: type a minus (or tap **$**) and it becomes **−$**; type a plus or tap again to go back.
  Negative amounts count as money in. The amount box also does math: `12+8.50`, `3*4.25`.
- **Remembered amounts**: picking a suggestion fills in what it cost last time if the amount box is empty.
- **Undo**: adding, editing, deleting, reordering and adding bills all show an Undo bar for a few seconds.
- **Typo guard**: an amount way above what a description usually costs asks for a second press of +.
- **Last month's bills**: a month with no recurring entries offers to copy last month's, on the same days.
- **Search** every month from the magnifier; the totals show how you compare with last month (to the same day, for the current month).
- **Totals card**: spent vs. the monthly target, plus actual vs. target per code. Tap a code to filter the list.
- **Months**: ‹ › to move between months; tap the month name to jump back to this month. One note holds every month.
- **Tap an entry** to edit or delete it. **Drag the dots** on the left to reorder a day's entries.
- **Colors and themes**: each code has its own color (change it in ⚙). Everything else follows your Standard Notes
  theme (light, dark, Dracula and the rest), and code colors are blended with the theme so they read on any of them.
- **Guided tour**: a new note offers a short walkthrough that spotlights each part of the editor; **?** replays it.

## Totals (same as the old spreadsheet formulas)
| Shown as | Meaning |
| --- | --- |
| Spent | sum of everything (negatives included) |
| Without negatives | sum of positive amounts |
| Money in | absolute sum of negative amounts |
| Non-recurring | codes whose type is *Spending* (leaves out *Recurring* and *Growth* codes) |
| Non-rec. + growth | Non-recurring + the *Growth* codes' total |

Code names, colors, targets and types (Spending / Recurring / Growth) are editable in ⚙. Renaming a code moves its entries with it.

## Presets: your codes without your data
A new note starts with generic codes (Groceries, Eating out, Gas, …) and a generic starter autofill list.
Your own setup lives in the note, and you can move it around as a **preset**: codes, colors, targets and
autofill words (including descriptions you've typed before), with no amounts or dates.

- ⚙ → **Export preset** copies it (and downloads `pocketbook-preset.json` where the platform allows).
- ⚙ → **Import preset**: paste one in, or use **Import a file**. Codes are replaced (any code still used by entries
  is kept), autofill words are merged.
- ⚙ → **Autofill words**: one per line, `Netflix = M`.

Keep personal presets out of this repo: `private/` is git-ignored.

## Sync safety
Every entry has an id and an edit time. When Standard Notes delivers a change from another device while this one has
unsaved edits, the two are merged entry by entry (newest edit wins, deletions stick) instead of one overwriting the other.
If Standard Notes still makes a "conflicted copy", open it, ⚙ → **Copy all data**, then in the main note ⚙ → **Merge in another copy**.

## Tests
```bash
npm test
```
Totals, amount math, merging, bills, the typo guard and search live in `core.js` (no DOM) and are covered by `tests/core.test.js`.

## Moving an existing spreadsheet note over
1. Optional but recommended: duplicate the note first.
2. Switch the note's editor to **Pocketbook**. It detects the spreadsheet and shows what it found (entries and `… Target` values).
   Nothing is written until you tap **Convert this note**.
3. The original spreadsheet JSON is kept inside the note. ⚙ → **Put the original spreadsheet back** restores it, after which you switch the editor back.

⚙ also imports more spreadsheet backups (`.txt`/`.json`) or CSV files (duplicates are skipped) and exports everything as CSV.

## Starting each month fresh
Keeping every month in one note is simplest: each month already starts empty, and last month's bills, comparisons and
search all work across months. If you'd rather have a note per month, duplicate last month's note, open the copy and use
⚙ → **Start fresh**. Older entries leave the copy; last month stays as read-only reference (so comparisons, bills and the
typo guard still work) and everything you've typed before is kept for autofill.

## Install in Standard Notes
Standard Notes → Preferences → **Install Custom Plugin**:
```
https://pimpinpumpkin.github.io/pocketbook/ext.json
```
Installed it back when it was called Spending (`…/sn-spending/ext.json`)? That address no longer works: remove that plugin
and install from the address above. Your notes and their data are unaffected and should reopen in Pocketbook.
If you host your own copy, use your own URL and change `url` / `latest_url` in `ext.json` to match.

## Run it on its own (self-host)
It's plain static files with no build step. Any of these work:

**GitHub Pages**: fork the repo, then Settings → Pages → Deploy from a branch → `main`, folder `/ (root)`.
Your copy is at `https://<you>.github.io/pocketbook/`.

**Cloudflare Pages**: Workers & Pages → Create → Pages → connect the repo. Framework preset *None*, build command
empty, output directory `/`. The `_headers` file keeps the service worker fresh. To keep the page itself private,
put it behind Cloudflare Access (free for small teams) so only your email can open it.

**Your own server**: serve the folder with anything:
```bash
docker run -d -p 8080:80 -v "$PWD":/usr/share/nginx/html:ro nginx:alpine
```
or `caddy file-server --root .`, or `python3 -m http.server`. Use HTTPS (or localhost) for install and offline to work.

**Using it standalone**
- Open the URL. On a phone, use Share → Add to Home Screen (iPhone) or Install app (Android/Chrome) if you want an icon.
- Data is stored in that browser only. ⚙ → **Download backup** saves everything to a file; a reminder shows up every
  30 days once you have entries. **Import a file** restores or merges a backup (nothing doubles up), which is also how
  you move data between devices.
- Two tabs open at once stay in sync with each other.
- Light/dark follows your device.

## Develop
```bash
python3 -m http.server 8765
```
- `http://localhost:8765/` runs standalone (saves to localStorage). `?fixture=dev/kendo-sample.json` loads a test note.
- `http://localhost:8765/dev/harness.html?fixture=kendo-sample.json` runs it inside a fake Standard Notes host to test the real save path.

To release: `node bump-version.js X.Y.Z`, then commit and push. It updates `ext.json`, `app.js`, the `?v=` cache-busters
in `index.html`, and `sw.js` (so both Standard Notes and the offline app pick up the new version).

`sn-api.js` / `sn.min.css` are vendored from [sn-extension-api](https://github.com/nienow/sn-extension-api) 0.4.0 (MIT).

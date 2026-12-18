# Instagive Builder

An internal RKD Group tool. RKD staff use it to build Instagive campaigns for clients: the printed mailer, its QR code, 3–5 vertical story videos with a Give button, the donation page with the appeal code, checkout (mock or hand-off) and the thank-you. It exports one static site. It follows `digital-stories/docs/digital-stories-blueprint.md`.

## Run it

Requires Node 22.18+ and, for the media pipeline, `ffmpeg`/`ffprobe`, poppler (`pdftoppm`, `pdfinfo`) and `zip`.

```bash
npm install
npm run seed:komen   # optional, local only: the Komen reference project (needs scripts/seed-komen.ts, see below)
npm start            # http://localhost:5280
```

## Run it from a link

The same builder also runs as a static site, with nothing to install. `npm run build:pages` writes it to `dist/`, and `.github/workflows/pages.yml` builds and publishes it to GitHub Pages on every push to `main` (the repository's Pages source must be set to GitHub Actions). `npm run preview:pages` serves the built site at http://localhost:5281 to check it first.

Each publish replaces the site's files, so a tab opened before it still asks for the old ones. So does a page reopened within ten minutes of a publish, because GitHub Pages lets a browser keep the page that long. The first time such a page needs a part of the builder that's gone (reading a PDF, a video, the export), it fetches itself again, past the cache, onto the new build and says so; whatever was being added then has to be added again. Campaigns already saved are untouched.

The hosted build is public and isn't an RKD site, so it neither serves a font file from its own address nor loads RKD's licensed typefaces: it shows the brand's fallbacks, Times New Roman, Arial and Courier New. `npm run build:pages` ends with `scripts/check-hosted-fonts.ts` (also `npm run check:pages`): it fails the build, and with it the publish, if the built site carries a font file other than pdf.js's open-licensed stand-ins, names RKD's webfont host, or takes a font from anywhere but Google Fonts. A test fails if a font file is added to the repository. A client's font files added on the hosted builder stay in that person's browser.

In that version the browser does the work the local server does here:

- **Campaigns stay in that browser.** They're kept in the browser's own storage on that computer, so they aren't shared between people or devices and aren't backed up. Download the zip from the Export step to hand a campaign on. Clearing site data removes them, a private window may not keep them, and Safari can clear a site's storage after a week without a visit.
- **The link is public.** Anyone who has it can open the builder. They see only their own campaigns.
- **Deleting is final.** There is no trash: a deleted campaign or client is gone, and saving a client again replaces the earlier copy.
- **Print PDFs** are drawn and read by pdf.js instead of poppler, with the same crop to the trim (TrimBox, or crop marks), sizes and headline rules.
- **Videos** are converted by the browser's own encoder (WebCodecs) to 720×1280 H.264 with AAC, with a poster. Loudness is measured the same way (BS.1770) and brought to −16 LUFS with one gain and a limiter at −1.5 dBFS, so a clip with loud peaks can land a little under the target. It needs a current Chrome, Edge or Safari.
- **Not available:** reading the client's website (a page can't fetch another site), making transcripts from the audio (transcript files still work), and "Show in Finder".

The local version is unchanged and is still the one to use for the website scan and automatic transcripts.

## How it fits together

| Path | What it is |
| --- | --- |
| `shared/` | The config schema and defaults, color math (contrast, derived link/tint), fonts, and the validator for the blueprint's §14.2 rules. Also the logic both the server and the browser version run: page rendering, print-text layout, the logo and color finder, QR drawing, loudness, and the export README. |
| `runtime/` | The Instagive page itself (`instagive.js` + `instagive.css`). It reads one config object. The builder preview and the export run this same code. |
| `src/web/` | The browser's stand-in for `server/`, used only by the static build: campaigns in IndexedDB, files served by a service worker (`public/sw.js`), PDFs with pdf.js, video with WebCodecs, zip in the page. |
| `server/` | Vite middleware: project storage, uploads, the video pipeline (720×1280 H.264, two-pass loudnorm to −16 LUFS, poster), PDF import (each page cropped to its trim at 300 dpi), QR generation and burn-in, and export. |
| `src/` | The builder UI: the five-step rail, one page of settings per step, and a live preview. The preview has two views, Preview and Journey. Phone and Desktop are on its toolbar and the other sizes are in the menu next to them. |
| `tests/` | Tests for the code that reads files and judges the page: the print PDF reader and its crop, the logo finder, transcripts, the fit results and the export pieces. `npm test` runs them. |
| `src/brand/` | RKD Group brand tokens and logos, copied unchanged from the rkd-web-tokens package. The builder's own styling uses only these. Don't edit them: update them from the brand hub. |
| `projects/<slug>/` | One folder per campaign: `project.json` (config), `assets.json`, `assets/`, `qr/`, `uploads/`. Not in git. |
| `clients/<slug>/` | One folder per saved client: `client.json` and its logo files. Not in git. |
| `exports/<slug>/` | `site/` (upload its contents to the published URL) and a versioned zip. Not in git. |

The preview iframe loads `/preview/<slug>`, then receives the unsaved config over `postMessage`, so edits show without a reload.

## Starting a campaign

The first page asks for one thing: the client's files. Drop the print PDF and the story videos (logo files and transcripts help too). They collect in a list, so you can add them in several goes and take any out; nothing is uploaded or read until you press Continue. Then Instagive makes the campaign, reads the files and opens a setup page with what it could tell:

- **Client**, from who the check is payable to, the 501(c)(3) line or the name repeated across the pieces.
- **Campaign**, from the PDF's file name.
- **Client website**, from the address printed on the mailer.
- **Start from**: a new client, a saved client, or the brand, gift form and payment page of an earlier campaign for the same client. A saved client with the same name is picked for you; failing that, an earlier campaign with the same client name.

A green check marks each answer the files gave; hover it to see the source. Under those four answers, "Read from the files" lists every other value the files filled in (logo, main color, headline, body, appeal code, match, gift amounts, give label, sign-off, story titles and credits), each in the same field the editor uses. Change anything that's wrong right there. A value that's right needs nothing: there is no accepting or ticking off, here or in the editor.

### The brand, from the files

- **From the print PDF.** The client's logo is cropped from the art as printed, never redrawn or recolored. The main color is the logo's own color; without a logo, it's the flat color the pieces use most. The logo is found by where it sits: a graphic with the client's name or return address, near the top of a piece, repeated from piece to piece. Both are guesses, so they're first in the list to check. Art on colored stock, or with only a reversed (white) logo, gives no logo.
- **From logo files.** PNG, SVG or JPG files dropped with the rest go to the slot they fit: a wide one is the color logo, a square one the compact mark, a white one the white logo ("white", "reversed" or "mark" in the file name settles a close call). The color logo's own color becomes the main color. Logo files replace anything guessed from the print.
- **From a saved client or the website.** Either one replaces what was guessed from the print.

A compact mark supplied as a PNG, JPG or WebP on a white background has the white cleared, so it sits cleanly on the story header. The cleared copy is saved beside the original as `<name>-clear.png` and used in its place; the original file is kept. Only white that reaches the edge is cleared, so white inside the mark stays. SVG files are left as drawn.

The typeface is one choice, made on the Details page from five tiles, each showing "Ag" in its own face:

| Tile | Headlines | Everything else |
| --- | --- | --- |
| Sans serif | Inter, light | Inter |
| Serif | Source Serif 4, light | Source Serif 4 |
| Bold | Inter ExtraBold | Inter |
| Script | Caveat, bold | Inter |
| Add | The client's own face | The client's own face |

Bold and Script change the large headlines only (the gift page, the thank-you, the checkout sheet and the desktop side headline) and the mailer's title, so forms and buttons stay easy to read. Next to the tiles, the campaign's headline, body and Give button are shown as chosen. The handwritten scan note stays in Caveat.

Add takes either a Google Fonts family name or the client's font files. A name is checked against Google Fonts and saved in Google's spelling; a name it doesn't carry is refused with a note. Font files (TTF, OTF, WOFF, WOFF2; pick every weight at once) are saved in the campaign's `assets/fonts/` and go out with the export, so the page doesn't ask Google for that face. The family and each weight are read from a TTF or OTF file itself, and from the file name for WOFF and WOFF2 (`Client-Bold.woff2` is weight 700). Use only fonts the client is licensed to put on a website.

In `config.json` this is `brand.fonts`: `body`, `head` and `headWeight` (the headline face and weight; an empty `head` means the body face), `mailerTitle`, `handwriting`, and `files` (each uploaded file's path and weight). A campaign made earlier keeps its face, shown as a tile of its own, until someone picks another.

### Saved clients

On the Details page, "Save this client" keeps the client's name, brand, gift form, checkout, thank-you and payment page in `clients/<name>/` on this computer. The next campaign for that client starts with them: pick the client under "Saved clients" on the first page, or drop the new files and the setup page picks the saved client whose name matches the print. The campaign's own copy, stories, mailer and QR code are never saved with the client. Saving the same client again replaces it; the earlier version, and any client you remove, moves to `clients/.trash`. The folder is not in git.

## The five steps

The rail has five steps, in the order a campaign is put together. Each is one page, and each group of settings on it is a card with its own title bar. The preview follows the part of the page you're working in. Two steps take the preview's room as well: Details is a page of settings, with the client's brand and the campaign side by side and the typeface tiles below, and Mailer is a canvas (see below).

| Step | What's on the page |
| --- | --- |
| Details | The client's brand (name, logos, colors), the campaign copy, and the typeface. |
| Mailer | The mailer as donors see it, to arrange by hand: the title, the pieces on the desk, the scan note and the open button. |
| Stories | The stories as a row of circles across the top: pick one, drag to reorder, add one. Below, that story's video, title, credit and captions. The title is one line, with *asterisks* around the words to show in the client's color. |
| Giving | The Give button, the gift page (amounts first), checkout and the thank-you. |
| Export | The checklist, the QR code, then the export itself. |

Each page opens on the few things that change from campaign to campaign. Everything else (the other logos and colors, a piece's exact numbers, giving options, dedication, sheet copy, interface text, build switches) is under "More options", closed, with working defaults. A closed "More options" row shows a count when something inside still needs attention, and opens by itself when something inside is broken.

The Give button's card "Shape" has two settings. "Arrow on the right" (`cta.arrow`, on to begin with) shows or hides the arrow box; without it the label sits in the middle and the button stays the same height. "Corners" (`cta.corners`) is one choice for every button on the page, the Give button, the mailer's open button, the amounts and the checkout buttons alike: Sharp (4px, the default), Soft (12px) or Rounded (rounded all the way, with the arrow in a circle). The radii are in `shared/schema.ts` (`CORNERS`) for the builder and in `runtime/instagive.css` (`--r-btn`) for the page, and a test keeps the two in step.

A story's two labels follow its title: the line next to the mark in the story header is the title (cut at a word if it's long), and the label under the story circle is the title's colored words when they're short, otherwise "Story 1", "Story 2". Write your own under the story's "More options" only to say it differently; clear the field to follow the title again.

### The mailer canvas

The Mailer step draws the mailer the way the donor's page does and everything on it is selected by clicking it. The settings for whatever is selected open in a box that floats over the foot of the canvas. The box takes no room of its own, so the desk stays one size whatever is selected. When it would sit on the thing selected (the scan note, the open button, a piece low on the desk) it floats over the head of the canvas instead, and it fades while a piece is being dragged.

- **A piece**: drag it to place it (it snaps to a tenth of an inch; hold Alt to place it freely), drag a corner to size it (it keeps its shape and its center), drag the round handle above it to tilt it. Arrow keys move the selected piece a tenth of an inch, or an inch with Shift. The box holds its name, alt text and QR hotspot, with arrows for its place in the reading order, Replace art and Delete. "More options" opens the exact numbers beside the box: size, position, layer, tilt, phone tilt, zoom width and the lay-down group.
- **The title, the scan note and the open button**: click one to edit its words in the box. The scan note's color is there too.
- **Desk**, in the toolbar: the desk's size, the piece scale, the inch grid (a builder aid) and the logo splash.

The numbered badge on each piece is its place in the reading order. A piece's size is what donors read under it when they open it, so size it to the printed piece. Tilting a piece on the canvas also sets its tilt on phones, at two fifths of the angle; set the phone tilt by hand under "More options" to change that. Click the empty desk or press Escape to select nothing. "Show the mailer", in the toolbar, turns the whole view off, and the page then opens on the stories.

### Click to edit

In the preview, click anything (a title, the Give button, an amount, a logo, a mail piece) and the editor turns to its field, opens the section it's in and puts the cursor there. The pointer button in the preview's toolbar turns this off, so the page works as it will for a donor: taps move between stories, amounts select, the checkout opens.

The checklist on the Export page has two parts. "To fix" and "to do" are what the page needs before it goes out: a missing video, placeholder copy, example links, the published address. Each line has a Go button that opens the right page at the right part. "Optional" holds notes that have a fallback, so they never hold up an export:

- No compact mark: the story header shows the client's name on its own.
- No white logo: the mailer splash shows the color logo, as supplied, on white.
- No appeal code, a long client name, a title too long for the story header, or an amount count other than six.

### The fit check

The builder measures the page at 13 screen sizes by itself, a couple of seconds after you stop editing: there is nothing to open or run. Anything that doesn't fit (a Give label that wraps, a header label that's cut off, a sub-line that pushes the button into the title) goes on the checklist as one line, on the step that fixes it, with the sizes it shows at. Its Go button opens that field and turns the preview to the first of those sizes. The header of the checklist says "Checking fit…" while a pass is running and "Fits 13 sizes" when the latest one found nothing. The results are saved with the campaign and written into the export's README.

While a story is being edited the preview holds it on one frame, 1.2 seconds in. If the story's captions start earlier than that, the hold moves back to just before the title card leaves, so a title edit shows as you type it.

The QR code is made for you once the published address is the campaign's real one, and made again when that address changes. The QR part of the Export page still has the ink, error correction and a Regenerate button. A code already placed on the print art is not replaced: press Update on that piece after the address changes.

## Autofill

**Autofill** starts from what the client already has. The first page runs it on the files you drop; it's also in the top bar and on the Details, Mailer and Stories pages.

| Source | What it fills |
| --- | --- |
| Client website | Name and short name, logos (color, compact mark, white), primary color, payment page, footer and help links. Sites that block automated visits aren't read; add their logos and colors on the Details page. |
| Print PDF | One piece per page, cropped to its trim, so the bleed and printer's marks of a print-ready file don't come in: the file's TrimBox says where the cut is, and for a file without one its crop marks do (at three corners or more). A page with neither comes in whole. Each piece is named by what it looks like, with alt text from its printed copy and printed QR codes found. Then the logo and main color (when the brand is still empty), the headline, body, ask amounts, appeal code, match line and cap, reply line and signer, for review. |
| Story files | Videos fill the placeholder stories in order. A transcript with the same file name (SRT, VTT or text) gives a title idea, the credit and, for placeholders, the script as timed captions. Videos without one are transcribed on this computer (below). |

### Transcripts on this computer

Story videos are transcribed after processing with [whisper.cpp](https://github.com/ggml-org/whisper.cpp), so the audio never leaves the machine. The transcript is kept with the story, gives a title idea while the title is still a placeholder, and can become captions from the story's transcript panel. One-time setup:

```bash
brew install whisper.cpp
npm run setup:transcribe            # small.en, 488 MB, checksum-verified into models/
```

`npm run setup:transcribe -- base.en` is smaller and faster; `-- small` is multilingual, for campaigns whose language isn't English. An 85-second story takes about 5 seconds on an M1 Pro.

Nothing is written from scratch: every value comes from the client's site, print or recordings, and Autofill in the editor shows what it found before applying it. Filled fields carry no mark and there is nothing to press on a value that's right: change the ones that are wrong, on the setup page or later in the editor.

## Tests

```
npm test             # the readers and checks in tests/, with Node's own test runner
npm run typecheck
```

The tests read only the sample mailer in `examples/` and data made up in the test, never a client's files. `.github/workflows/check.yml` runs the type check, the tests and the static build on every pull request, and the Pages workflow runs the first two again before it publishes.

## Sample material

[`examples/sample-mailer`](examples/sample-mailer/README.md) is a complete year-end mail package for a fictional multi-program nonprofit: envelope, two-page letter, reply form, lift note, program card and reply envelope, as one print PDF. Use it for demos and training instead of client files.

## Client settings vs. the builder

Everything client-specific is campaign config, edited in the builder and stored in `projects/<slug>/project.json`. That covers the client's logos, colors, fonts, copy, stories, amounts, appeal code, links, payment page and published URL. The Komen project (`npm run seed:komen`) is one client's configuration, kept as the reference build. Nothing Komen-specific is built into the runtime or the builder. The seed script, `scripts/seed-komen.ts`, holds that client's copy, so it stays out of this repository (see `.gitignore`); `npm run seed:komen` works only where the file has been added locally, next to a checkout of `../digital-stories` on its komen branch.

The builder's own interface follows the RKD Group brand: tokens from `src/brand/rkd-tokens.css`, the RKD mark, and the RKD voice for its copy. GT Alpina, Early Sans and GT Alpina TW are licensed fonts and aren't in this repository. The local builder links to RKD's own webfont files (`src/brand/rkd-fonts.css`, loaded by `src/main.tsx`); the hosted build leaves them out, and where they don't load the token stacks fall back to Times New Roman, Arial and Courier New.

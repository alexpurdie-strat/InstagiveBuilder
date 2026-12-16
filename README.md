# Instagive Builder

An internal RKD Group tool. RKD staff use it to build Instagive campaigns for clients: the printed mailer, its QR code, 3–5 vertical story videos with a Give button, the donation page with the appeal code, checkout (mock or hand-off) and the thank-you. It exports one static site. It follows `digital-stories/docs/digital-stories-blueprint.md`.

## Run it

Requires Node 22.18+ and, for the media pipeline, `ffmpeg`/`ffprobe`, poppler (`pdftoppm`, `pdfinfo`) and `zip`.

```bash
npm install
npm run seed:komen   # optional, local only: the Komen reference project (needs scripts/seed-komen.ts, see below)
npm start            # http://localhost:5280
```

## How it fits together

| Path | What it is |
| --- | --- |
| `shared/` | The config schema and defaults, color math (contrast, derived link/tint), fonts, and the validator for the blueprint's §14.2 rules. |
| `runtime/` | The Instagive page itself (`instagive.js` + `instagive.css`). It reads one config object. The builder preview and the export run this same code. |
| `server/` | Vite middleware: project storage, uploads, the video pipeline (720×1280 H.264, two-pass loudnorm to −16 LUFS, poster), PDF import (TrimBox crop at 300 dpi), QR generation and burn-in, and export. |
| `src/` | The builder UI: the journey rail, step editors, and a live preview. The preview has three views: Preview, Journey and Fit check (the 13 QA sizes). |
| `src/brand/` | RKD Group brand tokens and logos, copied unchanged from the rkd-web-tokens package. The builder's own styling uses only these. Don't edit them: update them from the brand hub. |
| `projects/<slug>/` | One folder per campaign: `project.json` (config), `assets.json`, `assets/`, `qr/`, `uploads/`. Not in git. |
| `exports/<slug>/` | `site/` (upload its contents to the published URL) and a versioned zip. Not in git. |

The preview iframe loads `/preview/<slug>`, then receives the unsaved config over `postMessage`, so edits show without a reload.

## Starting a campaign

The first page asks for one thing: the client's files. Drop the print PDF and the story videos (transcripts help too). They collect in a list, so you can add them in several goes and take any out; nothing is uploaded or read until you press Continue. Then Instagive makes the campaign, reads the files and opens a setup page with what it could tell:

- **Client**, from who the check is payable to, the 501(c)(3) line or the name repeated across the pieces.
- **Campaign**, from the PDF's file name.
- **Client website**, from the address printed on the mailer.
- **Start from**: a new client, or the brand, gift form and payment page of an earlier campaign for the same client. An earlier campaign with the same client name is picked for you.

A green check marks each answer the files gave; hover it to see the source. Change anything that's off, then open the campaign. For a new client with a website, Autofill opens on the site scan next. With no files yet, "Start with the details" asks the same four questions and creates the campaign once it has a name.

## Autofill

**Autofill** starts from what the client already has. The first page runs it on the files you drop; it's also in the top bar and in the Brand, Mailer and Story editors.

| Source | What it fills |
| --- | --- |
| Client website | Name and short name, logos (color, compact mark, white), primary color, typefaces (licensed fonts get the nearest Google match), payment page, footer and help links. Sites that turn away automated requests can be scanned from pasted page source. |
| Print PDF | One piece per page, named by what it looks like, with alt text from its printed copy and printed QR codes found. Then the headline, body, ask amounts, appeal code, match line and cap, reply line and signer, for review. |
| Story files | Videos fill the placeholder stories in order. A transcript with the same file name (SRT, VTT or text) gives a title idea, the credit and, for placeholders, the script as timed captions. Videos without one are transcribed on this computer (below). |

### Transcripts on this computer

Story videos are transcribed after processing with [whisper.cpp](https://github.com/ggml-org/whisper.cpp), so the audio never leaves the machine. The transcript is kept with the story, gives a title idea while the title is still a placeholder, and can become captions from the story's transcript panel. One-time setup:

```bash
brew install whisper.cpp
npm run setup:transcribe            # small.en, 488 MB, checksum-verified into models/
```

`npm run setup:transcribe -- base.en` is smaller and faster; `-- small` is multilingual, for campaigns whose language isn't English. An 85-second story takes about 5 seconds on an M1 Pro.

Nothing is applied without review, and nothing is written from scratch: every value comes from the client's site, print or recordings. Each filled field carries a "From website" (or mailer, transcript, file name) tag until someone checks it or edits it, and the Publish checklist counts what's left to check per step.

## Sample material

[`examples/sample-mailer`](examples/sample-mailer/README.md) is a complete year-end mail package for a fictional multi-program nonprofit: envelope, two-page letter, reply form, lift note, program card and reply envelope, as one print PDF. Use it for demos and training instead of client files.

## Client settings vs. the builder

Everything client-specific is campaign config, edited in the builder and stored in `projects/<slug>/project.json`. That covers the client's logos, colors, fonts, copy, stories, amounts, appeal code, links, payment page and published URL. The Komen project (`npm run seed:komen`) is one client's configuration, kept as the reference build. Nothing Komen-specific is built into the runtime or the builder. The seed script, `scripts/seed-komen.ts`, holds that client's copy, so it stays out of this repository (see `.gitignore`); `npm run seed:komen` works only where the file has been added locally, next to a checkout of `../digital-stories` on its komen branch.

The builder's own interface follows the RKD Group brand: tokens from `src/brand/rkd-tokens.css`, the RKD mark, and the RKD voice for its copy. GT Alpina, Early Sans and GT Alpina TW are licensed fonts and aren't bundled. Until RKD's licensed webfont files are added, the token stacks fall back to Times New Roman, Arial and Courier New.

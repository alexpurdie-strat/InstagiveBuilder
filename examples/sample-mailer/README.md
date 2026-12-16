# Sample mail package: Hollowbrook Community Fund

A complete year-end direct-mail package for a **fictional** nonprofit, for demos, training and testing the builder without client material. Every piece says it's a sample. Addresses, phone numbers and web addresses use reserved placeholder ranges (`555-01xx`, `example.org`, ZIP `00000`), so nothing points at a real person or organization.

Hollowbrook runs four programs from one help line: **food, housing, health and youth**. The appeal asks for one gift that supports all four, matched until December 31.

## What's in the package

| # | Piece | Trim size | Builder names it |
| --- | --- | --- | --- |
| 1 | Outer envelope, #10 window | 9.5 × 4.125 in | Envelope |
| 2 | Letter, page 1 | 8.5 × 11 in | Letter |
| 3 | Letter, page 2 | 8.5 × 11 in | Letter |
| 4 | Reply form, with QR code | 8.5 × 3.667 in | Reply form |
| 5 | Lift note from the match donors | 5.5 × 8.5 in | Note |
| 6 | Program card: four kinds of help, with QR code | 5 × 7 in | Card |
| 7 | Business reply envelope, #9 | 8.875 × 3.875 in | Envelope |

- `hollowbrook-year-end-2026.pdf`: all seven pieces, one page each, at trim size with no bleed.
- `previews/`: a PNG of each piece.
- `package.html`: the source. Open it in a browser to see every piece side by side.
- `assets/`: the logo (`logo.svg`), the compact mark (`mark.svg`), a white logo (`logo-white.svg`) and the QR code.

## Campaign facts, as printed

| | |
| --- | --- |
| Appeal | Year-end 2026, appeal code `26YE042` |
| Match | Dollar for dollar up to $50,000, by the Neighbors Circle, until December 31 |
| Goal | $100,000 by December 31 |
| Ask amounts | $35, $60 (circled), $100, $250, $500, other |
| Reply line | YES! Count me in. |
| Signer | Simone Hartley, Executive Director |
| Stories the mail points to | Marcus, Rosa, June and Teo, through the QR code |
| Colors | Brook `#145A55` (primary), Ember `#D9622B` (accent), Cream `#FBF6EC` |
| Type | Avenir Next for headings and forms, Georgia for the letter |

## Using it in the builder

1. Create a campaign and open **Autofill → Print PDF**.
2. Drop in `hollowbrook-year-end-2026.pdf`. All seven pieces arrive named, with alt text from their printed copy, and the QR codes on the reply form and program card are found.
3. Review the copy Autofill read: headline, letter body, ask amounts, appeal code, match and its cap, Give label and signer.
4. In **Client brand**, upload the three logos from `assets/` and set the primary color to `#145A55`.

There are no story videos. Use placeholder stories for Marcus, Rosa, June and Teo.

## Changing it

Edit `package.html`, then rebuild the PDF, QR code and previews (needs Google Chrome and poppler):

```bash
npm run build:sample-mailer
```

The type is set in macOS system fonts, so builds on other systems substitute similar ones.

# Brand masters

The one source for every FamilyFi brand picture, in every repository. See [Brand](../docs/design.md#brand).

| Master | What it is |
| --- | --- |
| `shield-family.svg` | The shield with the family inside, with its point |
| `parents.svg` | The two parents side by side with their phones, to the belt line (every FamilyFi app icon is a crop of it) |
| `kid-phone.svg` | The middle child with a phone, head to ankles (FamilyFi Me's icon is its top 1024 × 1024) |
| `kid-reading.svg` | The middle child with a book, the same (FamilyFi Me paused, and the ask alert) |
| `kid-girl-phone.svg`, `kid-girl-reading.svg` | The middle child as a girl, the same age (about 13): the same body, face, phone and book, with shoulder-length hair |
| `man.svg`, `woman.svg` | Each parent alone, to the belt line, as the shield draws them |
| `kid-left-phone.svg`, `kid-right-phone.svg` | The shield's left and right children with their phones, to the legs |
| `kid-left-book.svg`, `kid-right-book.svg` | The same children with an open book instead, drawn for these files |
| `family-dinner.svg` | The family at the dinner table, phones away, under a lamp: drawn, not traced, by `family-dinner.py` (FamilyFi Me's TV pictures) |
| `check-shield-light.svg` | The check shield that dots the ı of Fi, on a white backing |

The figures are drawn for the brand navy and leave it transparent. Built from those, by `lockup.py`:
`check-shield-dark.svg`, and `wordmark-*.svg`, `tagline-*.svg` and `lockup-*.svg` in a light and a dark
version (light for a light ground, dark for the brand navy). Text in them is outlined Inter.

## Render the PNGs

```sh
node scripts/brand/render.mjs brand/assets.json           # this repository's PNGs
node vendor/familyfi/scripts/brand/render.mjs assets/brand.json   # an app's, from its own checkout
```

An app adds `@resvg/resvg-js` at familyfi's pinned version as a devDependency, since the script runs from its
checkout. A manifest gives each PNG its size, the master it draws, where, and its ground; `render.mjs` explains
the fields. `tests/unit/brand-assets.test.ts` fails when a committed PNG differs from its render (more than 0.2% of its pixels off by more than 24 in a
channel, which leaves room for rasteriser differences between machines). Change
a master, render again, and never edit a PNG by hand.

## Redraw the dinner table

```sh
python3 brand/family-dinner.py
```

## Rebuild the lockup pieces

```sh
pip install fonttools uharfbuzz
python3 brand/lockup.py inter-600.ttf inter-700.ttf
```

The fonts are `@fontsource/inter` 5.3.1's `files/inter-latin-600-normal.woff2` and `-700-`, saved as TTF.

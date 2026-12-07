# Brand masters

The one source for every FamilyFi brand picture, in every repository. See [Brand](../docs/design.md#brand).

| Master | What it is |
| --- | --- |
| `shield-family.svg` | The shield with the family inside, with its point |
| `parents.svg` | The two parents with their phones, from the waist up (the FamilyFi app's icon) |
| `kid-phone.svg` | The child with a phone (FamilyFi Me's icon) |
| `kid-reading.svg` | The child with a book (FamilyFi Me paused, and the ask alert) |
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

## Rebuild the lockup pieces

```sh
pip install fonttools uharfbuzz
python3 brand/lockup.py inter-600.ttf inter-700.ttf
```

The fonts are `@fontsource/inter` 5.3.1's `files/inter-latin-600-normal.woff2` and `-700-`, saved as TTF.

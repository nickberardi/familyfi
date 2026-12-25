# Design sync notes

FamilyFi is a Next.js app, not a component package, so this sync builds its own package first.

## How the build works

- `node .design-sync/build.mjs` (the `buildCmd`) bundles `.design-sync/entry.ts` with esbuild into `.ds-sync/pkg/dist/`, emits types with `tsc -p .design-sync/tsconfig.types.json`, and compiles `.design-sync/styles.src.css` through Tailwind.
- The driver (`resync.mjs`) does not run `buildCmd`. Run `node .design-sync/build.mjs` first, every time.
- `.ds-sync/` needs `esbuild` and `playwright@1.65.2` installed in it (`npm i` there). Playwright must match the cached Chromium (1255).
- With no cached Chromium, set `DS_CHROMIUM_PATH` to an installed Chrome for the driver run (done on 2026-12-25 with `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`); nothing is downloaded.
- The driver: `node .ds-sync/resync.mjs --config .design-sync/config.json --node-modules ./node_modules --entry .ds-sync/pkg/dist/index.js --out ./ds-bundle` (add `--remote` when the anchor step gives one).
- `eslint.config.mjs` ignores `.ds-sync/`, `ds-bundle/` and `.design-sync/.cache/`; without that, `make lint` fails on the build output after a local sync. The committed files under `.design-sync/` are linted.
- `react-native` is aliased to `react-native-web`, and `.web.tsx` files win, as in the app's own web build.
- `next/link`, `next/navigation` and `next/image` are replaced by the stubs in `.design-sync/stubs/`. Pictures (`.png`) become data URLs.
- Types of `X.web.tsx` are renamed to `X.d.ts`. Without this, Tag, Logo, Shield, Wordmark and Tagline vanish from the component list.
- react-native-web's `<style id="react-native-stylesheet">` is renamed to `ff-react-native-stylesheet`. The render check treats any element whose id starts with "r" as a preview root and reads that empty element as a failed render.
- `docs/design.md` and `docs/voice.md` are copied into the package so `guidelinesGlob` ships them. No other file under `docs/` is shipped.

## Choices

- `GroupCard` and `PageHeader` need the app's own providers (`AppDataProvider`, `AppShell`), so they are left out. `GroupCardFrame` with `groupCardControls` is the same card without the app's data. `InternetMark` is left out (it needs live state).
- `.design-sync/demo.ts` is a made-up household exported as `demo`, used by previews and by designers. Its moment is fixed (Thursday 4:30 PM in New York).
- 24 components have authored previews in `.design-sync/previews/` (Nick chose the core set of 25 on 2026-12-11; `Mark` left the product in the dead-code pass, commit 1e5a6d23, so its export and preview were deleted on 2026-12-25). The rest ship with the converter's default card.

## Known warnings

- `[RENDER_THIN]` for ChoiceRow, ChoiceLinkRow, Disclosure, Field and FormField: no authored preview yet.
- `[RENDER_BLANK]` for VerdictChip: no authored preview, and its default card has no label to draw.
- `[RENDER_THIN]` for Modal ("variants render identically"): it has one story, drawn in a fixed frame.
- `[FONT_REMOTE]`: Inter and JetBrains Mono come from Google Fonts by `@import`. The app itself loads them through `next/font`, which leaves no font files in the repository.
- Each preview shows a grey area under its content: `globals.css` gives `html` the page colour.

## Re-sync risks

- A component removed from the product breaks the build at `.design-sync/entry.ts` ("Could not resolve"); delete its export and its preview.
- Nothing has been published from this setup. On 2026-12-25 Nick said other processes keep the artifact updated and this sync must not write to it; ask before any publish.
- The artifact still has the layout the move from claude.ai/design left, with no `_ds_sync.json`; a first publish would ask to take that layout over.
- A new component is not synced until it is added to `.design-sync/entry.ts`.
- A component that starts to read an app provider will fail its render check; export a presentational part instead.
- A change to `Group`, `Rule` or `ScreenTime` types can break `.design-sync/demo.ts`; the types step prints the first lines of the error and the build still exits 0, so read its output. `make typecheck` does not cover `.design-sync/`.
- If react-native-web renames its stylesheet id, the build stops with a message.

# Design sync notes

FamilyFi is a Next.js app, not a component package, so this sync builds its own package first.

## How the build works

- `node .design-sync/build.mjs` (the `buildCmd`) bundles `.design-sync/entry.ts` with esbuild into `.ds-sync/pkg/dist/`, emits types with `tsc -p .design-sync/tsconfig.types.json`, and compiles `.design-sync/styles.src.css` through Tailwind.
- The driver (`resync.mjs`) does not run `buildCmd`. Run `node .design-sync/build.mjs` first, every time.
- `.ds-sync/` needs `esbuild` and `playwright@1.65.2` installed in it (`npm i` there). Playwright must match the cached Chromium (1255).
- `react-native` is aliased to `react-native-web`, and `.web.tsx` files win, as in the app's own web build.
- `next/link`, `next/navigation` and `next/image` are replaced by the stubs in `.design-sync/stubs/`. Pictures (`.png`) become data URLs.
- Types of `X.web.tsx` are renamed to `X.d.ts`. Without this, Tag, Logo, Shield, Wordmark and Tagline vanish from the component list.
- react-native-web's `<style id="react-native-stylesheet">` is renamed to `ff-react-native-stylesheet`. The render check treats any element whose id starts with "r" as a preview root and reads that empty element as a failed render.
- `docs/design.md` and `docs/voice.md` are copied into the package so `guidelinesGlob` ships them. No other file under `docs/` is shipped.

## Choices

- `GroupCard` and `PageHeader` need the app's own providers (`AppDataProvider`, `AppShell`), so they are left out. `GroupCardFrame` with `groupCardControls` is the same card without the app's data. `InternetMark` is left out (it needs live state).
- `.design-sync/demo.ts` is a made-up household exported as `demo`, used by previews and by designers. Its moment is fixed (Thursday 4:30 PM in New York).
- 25 components have authored previews in `.design-sync/previews/` (Nick chose the core set on 2026-12-11). The rest ship with the converter's default card.

## Known warnings

- `[RENDER_THIN]` for ChoiceRow, ChoiceLinkRow, Disclosure, Field and FormField: no authored preview yet.
- `[RENDER_THIN]` for Modal ("variants render identically"): it has one story, drawn in a fixed frame.
- `[FONT_REMOTE]`: Inter and JetBrains Mono come from Google Fonts by `@import`. The app itself loads them through `next/font`, which leaves no font files in the repository.
- Each preview shows a grey area under its content: `globals.css` gives `html` the page colour.

## Re-sync risks

- A new component is not synced until it is added to `.design-sync/entry.ts`.
- A component that starts to read an app provider will fail its render check; export a presentational part instead.
- A change to `Group`, `Rule` or `ScreenTime` types can break `.design-sync/demo.ts`; the types step of the build fails and says where.
- If react-native-web renames its stylesheet id, the build stops with a message.

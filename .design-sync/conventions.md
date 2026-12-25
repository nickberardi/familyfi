# Building with FamilyFi's components

These are FamilyFi's own compiled components, from `src/ui` and `src/components/ui` of the familyfi repository. `guidelines/docs/design.md` is the source of truth for every rule (cards, colour, copy, Screen Time); `guidelines/docs/voice.md` covers the words. Read both before designing a screen.

## Setup

- No provider or wrapper is needed. Components read their theme from a built-in default.
- Load `components/bundle.css`. It carries the `--ff-*` tokens, the Phosphor icon font and the component styles. Without it the components draw with no colour or type.
- Components are on `window.FamilyFi`: `const { Button, Card, GroupCardFrame } = window.FamilyFi`.
- Many components are React Native primitives drawn through react-native-web. They take `onPress`, not `onClick`, and are styled by their props, never by `className`.
- `Modal` covers the whole frame with its scrim. Mount it only when the mock shows a dialog.

## Styling your own layout

Use the tokens as `var(--ff-*)` in inline styles. Never invent a colour.

| For | Tokens |
|---|---|
| Page and card ground | `--ff-page`, `--ff-card`, `--ff-rail` |
| Text | `--ff-ink`, `--ff-ink-2`, `--ff-ink-3`, `--ff-ink-4`, `--ff-ink-on-fill` |
| Lines | `--ff-line`, `--ff-hairline`, `--ff-hairline-card`, `--ff-control-line` |
| Interaction only | `--ff-accent`, `--ff-accent-hover`, `--ff-accent-tint`, `--ff-focus-ring` |
| Meaning | `--ff-danger`, `--ff-danger-tint`, `--ff-paused`, `--ff-paused-fill` |
| Type | `--ff-font`, `--ff-font-display`, `--ff-font-mono` |
| Shape | `--ff-radius-button`, `--ff-radius-control` |

Text is never smaller than 14px in your own layout. Everything sits on a `Card`. Accent blue marks something a person can press and nothing else.

## Where the truth is

- `components/index.d.ts`: every component's props.
- `components/<Name>/README.md`: usage for one component.
- `tokens.css` and `tokens.json`: every token and its value.
- `guidelines/docs/design.md`: the rules. `guidelines/docs/voice.md`: the copy.

## Demo data

`window.FamilyFi.demo` is a small made-up household (`group`, `rules`, `screenTime`, `timezone`, `now`, `catalogNames`) that fits the composite components. Use it instead of writing fixtures by hand.

## One example

```jsx
const { GroupCardFrame, ScreenTimeCard, Button, demo, groupCardControls, internetWindowsForGroup } = window.FamilyFi;

function ChildPage() {
  const [open, setOpen] = React.useState(false);
  const controls = groupCardControls(demo.group, demo.rules, demo.timezone, demo.now, () => {});
  return (
    <div style={{ background: "var(--ff-page)", padding: 24, display: "grid", gap: 16, maxWidth: 560 }}>
      <GroupCardFrame group={demo.group} rules={demo.rules} windows={internetWindowsForGroup(demo.rules, demo.group.id, demo.now)}
        timezone={demo.timezone} now={demo.now} open={open} onToggle={() => setOpen(!open)}
        action={controls.action} ask={controls.ask} menu={controls.menu} />
      <ScreenTimeCard group={demo.group} rules={demo.rules} screenTime={demo.screenTime} status="ready" device="on"
        onNew={() => {}} onOpenProfile={() => {}} onOpenAlwaysAllowed={() => {}} onRetry={() => {}} />
      <Button label="Save" kind="primary" size="md" onPress={() => {}} />
    </div>
  );
}
```

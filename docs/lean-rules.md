# Lean rules for the database and API


Every addition to the schema or the API must earn its place. These rules apply to unreleased work too: "it isn't released yet, we'll clean it up later" is how bloat gets in.

## Every proposal and every change

- Each added table, column, enum, endpoint, field or parameter has a **"Why can't existing X serve?"** line. It names what was considered and why that falls short.
- Each one names the parent-visible or child-visible outcome it serves. The UI or client that reads it is named.
- Nothing is added "for later", "for a future provider" or "for flexibility".
- One home per fact. Data that already lives somewhere is read from there, never copied.

## Database

- **Shared tables** describe the household and its people, devices and rules, whatever gateway or filter is behind them: `Household`, `Group`, `Device`, `Rule`, `RuleGroup`, `RuleDevice`, `RuleWindow`, `Ask`, `Account`, `Session`, `PairedDevice`, `Pairing`, `ConnectionEndpoint`, `PushRegistration`, `AlertEvent`, `SyncRun`, `ChangeResult`, `CheckupFinding`, `Upstream*`.
- No new provider-specific or UniFi-specific columns on shared tables. Provider data lives in the provider's own table or settings.
  - Known existing exceptions: `Household.unifi*`, `Household.console*`, `quarantineEnforced`, `Device.networkId`, `zoneId`, `connectionType` and `accessPointName`, and `Rule.networkIds`.
  - These are recorded, not to be copied.
- No temporary fields, no dual writes, and no rollback triggers for unreleased code.
- A migration that replaces something removes the old thing in the same change.
- No JSON blob where columns would be clearer, and no columns where one existing JSON settings field already holds that provider's data.

## API

- A write returns the result of the write: the changed record and the change id. It never returns a list or other data a GET already gives.
- No derived fields that a client can compute, or that only one screen uses. A view one client needs lives on that client's route.
- No new endpoint where an existing one fits, and no second route for the same data.
- No field that no client reads yet.
- Changes are additive. Removals of released fields go through deprecation with `x-removed-in`. Unreleased fields are removed outright.
- GETs that change rarely support caching (`ETag` / `Cache-Control`), so clients can rely on cheap reads.

## Agent instructions

- `AGENTS.md`, `CLAUDE.md`, `.claude/agents/*`, `.claude/skills/*`, hooks, `.codex` and `.agents` are never changed inside a feature change. Such an edit is its own task, approved by Nick. The one exception is a new invariant's one-line summary in `AGENTS.md`, which goes in with the invariant.

# Architecture

One Next.js App Router application serves the UI and `/api/v1`. All UniFi calls are server-side.
Read the system map, ownership, key flows and feature map first; the remaining sections explain
enforcement and DNS details. [Design system](design.md) owns design rules and [development conventions](development.md) coding
rules; [API guidance](api.md) owns the shared client contract.

## System map

```mermaid
flowchart LR
  Web[Web browser] -->|Cookie session and CSRF| API[Next.js /api/v1]
  Native[Native companion] -->|Paired by invite; bearer and refresh token| API
  Native -->|Remote route| Gateway[Phone-only gateway]
  Gateway -->|API only, cookies stripped| API
  API --> DB[(PostgreSQL)]
  API -->|Request reconciliation| Reconcile[Reconciler]
  Reconcile <--> DB
  Reconcile -->|Owned policies and discovery| UniFi[UniFi Integration API]
  Probe[DNS probe] <--> DB
  Probe -->|Observe filtering| DoH[DoH override or UniFi DHCP DNS servers]
```

The server owns durable household state and background work. Clients display that state and
request changes through the HTTP API. UniFi applies firewall policies; DNS probes independently
observe resolver behaviour. Neither a browser nor a native client gets a UniFi key or talks to
the gateway's management API.

```text
src/app          pages, layouts, api/v1 route handlers
src/components   web UI
src/ui           components shared with the native app (React Native, rendered on the web by react-native-web)
src/server       env, database, auth, schedule, UniFi, reconciliation
src/lib          client-safe constants, types, and pure logic (schedule windows)
src/proxy.ts     sends a page request with no session cookie to /login; every /api/ request passes through to its route's own guard
src/instrumentation.ts  starts the server's background work once per process (src/server/boot.ts)
src/i18n         the text shown, by language and area, and reading it
native           Expo native modules both apps link: the pinned transport, the QR scanner, the countdown outside the app, phone alerts (push token, key and the extensions' decryption), and the shared words native code reads
prisma           PostgreSQL schema and migrations
openapi          versioned HTTP contract
mcp              the MCP server an agent runs on a computer at home (one file, served to agents by the web app)
scripts          tooling: the test runner (scripts/test.py), CI and release scripts, and scripts/runtime, which the image runs at startup
tests            unit, integration, contract and browser tests, and the UniFi mock's fixtures
docker           Dockerfile and Compose files
```

Desired household configuration lives in PostgreSQL. UniFi firewall policies are enforcement only. The application never modifies, disables, deletes, or reorders administrator-created policies, and never calls the policy ordering PUT endpoint.

## Ownership and data relationships

The exact fields and relations live in [schema.prisma](../prisma/schema.prisma). This is a conceptual
map, not a second schema: one deployment serves one household, including tables without a household
foreign key.
Server code reads that household's id from `currentHouseholdId()` in
`src/server/household-context.ts`, never as a literal, so a hosted server can later choose the household
once per request or background pass ([#374](https://github.com/nickberardi/familyfi/issues/374)).

| Concept | Owns or relates to |
| --- | --- |
| `Household` | Gateway configuration, managed network scope, timezone, desired revision, resolver defaults and connection identity |
| `Group` → `Device` | Family/Things controls: its block, its unblock and one rule's lift; each discovered network device has an optional group. Unassigned devices are quarantined. |
| `Account` → `Session` | Login identity and permissions. An account can link to a family group; group membership and authentication are separate concepts. |
| `PairedDevice` → `Session` | Paired apps (on phones, tablets and Macs), Watches, agents and FamilyFi Me on children's phones (with their scope, the account they act as or, for a child's phone, its family group, and the parent app of a Watch or of an app's Siri and shortcuts sign-in) and their device-bound sessions. This is distinct from a network `Device`, even if the same physical phone appears in both. |
| `ConnectionEndpoint`, `Pairing`, `DeviceEdgeToken` | Routes, one-time enrollment and delivery records for encrypted edge credentials; see [connection guidance](api.md#companion-connection-and-https) |
| `Rule` → `RuleGroup`, `RuleWindow`, `RulePolicy`; `Group` → `AppPolicy` | A household rule blocks all internet, or filters categories, apps and websites, for one or more groups (or managed networks), always or in named windows. A rule is `internet` or `filter` in the database: the core keeps a rule's name, groups, schedule and pauses, and the filter plugin keeps what a filter rule blocks and the record of each UniFi policy it has, both in `PluginValue`. `RulePolicy` records one UniFi policy per window and zone for an internet rule and the built-in Lock DNS and Block countries rules. A group's `AppPolicy` is its pause policy, and app policies also represent quarantine. `PolicyOperation` records external write attempts and creation evidence. |
| `ChangeResult` → `SyncRun` | A requested revision and its outcome versus a reconciliation pass that may settle multiple requests. Actor account/device links attribute the request. |
| `RuleDevice` | What one device does apart from its group, one row per rule and device: that rule lifted for it, or on the group's hidden pause rule its own block or its lift of the group's pause. A row exists only while it applies; see [One device apart from its group](#one-device-apart-from-its-group). |
| `UpstreamCategory` → `UpstreamDomain`, `UpstreamCheck` | Domain lists and observed DNS results, and each curated slot's domains switched on to Block (`UpstreamDomain.blocked`), which its rules block too. A check belongs to a category and resolver context; an optional group selects a group override. |

### Data model

The tables in [schema.prisma](../prisma/schema.prisma) and how they point at each other. An arrow
reads "has many" (`o{`) or "has at most one" (`o|`); the label is the foreign key. Most of these
foreign keys are optional on the child's side (a `Device` may have no group, a `Session` no account);
the schema says which.

```mermaid
erDiagram
  Household ||--o{ ConnectionEndpoint : householdId
  Household ||--o{ Pairing : householdId
  Household ||--o{ PluginValue : houseId
  Account ||--o{ Session : accountId
  Account ||--o{ PairedDevice : accountId
  Account ||--o{ LoginAttempt : accountId
  Group ||--o{ Account : groupId
  Group ||--o{ PairedDevice : "groupId (FamilyFi Me)"
  Group ||--o{ Device : groupId
  Group ||--o{ AppPolicy : groupId
  Group ||--o| Rule : "systemGroupId (its hidden pause rule)"
  Group ||--o{ Ask : "groupId, fromGroupId"
  PairedDevice ||--o{ PairedDevice : parentDeviceId
  PairedDevice ||--o{ Session : deviceId
  PairedDevice ||--o| PushRegistration : deviceId
  PairedDevice ||--o{ AlertEvent : deviceId
  PairedDevice ||--o{ DeviceEdgeToken : deviceId
  PairedDevice ||--o| CloudflareAccessIdentity : deviceId
  ConnectionEndpoint ||--o{ DeviceEdgeToken : endpointId
  Rule ||--o{ RuleGroup : ruleId
  Rule ||--o{ RuleDevice : ruleId
  Rule ||--o{ RuleWindow : ruleId
  Rule ||--o{ RulePolicy : ruleId
  Group ||--o{ RuleGroup : groupId
  Device ||--o{ RuleDevice : deviceId
  SyncRun ||--o{ ChangeResult : syncRunId
```

```mermaid
erDiagram
  Group ||--o{ AppleScreenTimeProfile : groupId
  Group ||--o| AppleScreenTimeAlwaysAllowed : groupId
  AppleScreenTimeProfile ||--o{ AppleScreenTimeProfileRule : "profileId, groupId"
  RuleGroup ||--o| AppleScreenTimeProfileRule : "ruleId, groupId"
  UpstreamCategory ||--o{ UpstreamDomain : categoryId
  UpstreamCategory ||--o{ UpstreamCheck : categoryId
  Group ||--o{ UpstreamCheck : groupId
```

What the diagrams cannot show:

- **Only three tables hold a foreign key to `Household`** (`ConnectionEndpoint`, `Pairing`, `PluginValue`). Every other table belongs to the one household by being in its database.
- **Two rule references are plain columns with no foreign key:** `Group.blockButtonRuleId` and `Ask.ruleId`. The database does not keep them valid; code clears `Group.blockButtonRuleId` when its rule is deleted, stops covering the group or is saved as a mixed filter rule (`src/server/rule-lifts.ts`, `src/server/rules.ts`), and a deleted rule leaves its asks as they were.
- **`CheckupFinding`, `PolicyOperation` and `ReconciliationLock` have no relation,** so they are in neither diagram. `ReconciliationLock` is the one row a reconciliation pass holds.
- **`Pairing`, `ChangeResult` and `Ask` also point at accounts, groups and paired devices** (who an invite is for, who asked for a change, which phone asked), and `Pairing` at a `ConnectionEndpoint`; those arrows are left out to keep the diagram readable.
- **A FamilyFi Me device signs in for a group and has no account** (the comment on `PairedDevice.groupId`).
- **A `Device` with no group is unassigned** (`assignment` is `quarantined`); whether the gateway blocks it depends on the household's quarantine setting.

### Code boundaries

- [Route handlers](../src/app/api/v1) validate requests and apply [authentication guards](../src/server/guard.ts). Household logic lives in `src/server`, never in a route file: a route calls one function there, which returns a plain result and throws `ApiError` for a refusal. The [route boundary test](../tests/unit/route-boundary.test.ts) fails when a route file imports the database or a UniFi client, reads the household row or lists the site's networks. Routes read a JSON body with `readBody` from the guards' file. Authorization is specified per method in the [authorization matrix](../tests/integration/authorization-matrix.test.ts).
- [src/server](../src/server) owns database access, secrets and external effects. [src/lib](../src/lib) holds client-safe types and logic; the [boundary test](../tests/unit/client-boundary.test.ts) checks transitive imports.
- The [household store](../src/lib/household-store.ts) owns shared household state and mutation feedback for every client; [AppDataProvider](../src/components/AppDataProvider.tsx) wraps it for the browser, and the native app wraps it in its own provider. Pages compose it with domain components; feature-specific data may have a page-owned lifecycle.
- [Reconciliation](../src/server/reconciliation.ts) coordinates enforcement. [Policy ownership](../src/server/unifi/policy-ownership.ts) guards all updates and deletes; planners and the UniFi client live under [src/server/unifi](../src/server/unifi).
- Content filtering plugins implement the [plugin interface](../src/server/plugins/filter/plugin.ts) and must pass the [conformance cases](../src/server/plugins/filter/conformance-cases.ts). Sync hands every filter rule to the filter plugin ([active.ts](../src/server/plugins/filter/active.ts)), with the gateway facts a firewall policy is planned from (zones, the assigned devices, the managed networks, the websites Categories adds). A rule's selections and the plugin's own records live in `PluginValue`, and a plugin reaches storage only through its `PluginStore`. The UniFi plugin turns Basic filtering, Block ads (`ADVERTISEMENT`) and Safe Search into a content filtering policy, with a rule's websites as its block list when the rule's "Use content filtering" switch is on, and categories, apps and other websites into firewall policies: one per window and zone, an " (apps)" policy beside it when a rule blocks categories and apps, and a " (websites)" policy beside it for entered websites and the websites its categories add (Curated category slots, below). It plans them with the planner the core uses ([plan-rules.ts](../src/server/unifi/plan-rules.ts)), so a rule moved into the plugin keeps its policies' names, keys and contents (`tests/unit/filter-plugin-equivalence.test.ts`, `tests/integration/plugin-upgrade.test.ts`). Each firewall policy is recorded under `policy:rule:<rule id>:<window>|<zone>` in the plugin's scope for the console and site. Deleting a filter rule removes its policies at the sync that follows.
- The [native repository](https://github.com/nickberardi/familyfi-mobile) owns its implementation and platform guidance. This repository owns the [HTTP and shared behaviour contract](api.md#shared-behaviour-and-consumer-adoption), not a copy of native screen status.

## Key flows

### Startup and reads

[Instrumentation](../src/instrumentation.ts) calls [boot](../src/server/boot.ts) in the Node runtime outside
builds. `boot` loads configuration, ensures recovery/household/seed data, starts reconciliation and DNS
scheduling, starts update checking and phone alert delivery (not in demo mode), and resumes configured remote access. These are server process
responsibilities; visiting a page is not what starts enforcement.

The [household store](../src/lib/household-store.ts), through the browser's
[AppDataProvider](../src/components/AppDataProvider.tsx), reads the session, groups, devices,
rules, sync, gateway settings, household settings and accounts together. Every 15 seconds it rereads
what changes most on its own (groups, devices, rules and sync). Everything is reread every five
minutes, after a write's change is followed and whenever a refresh failed, so the gateway's status
and quarantine observation, which reconcile updates, can trail by up to five minutes on a page left
open. Showing the tab again runs the next refresh at once, unless one finished within the last 15
seconds. A read that brings nothing new keeps the previous references and
notifies no one, so pages do not render again. A hidden tab (or, natively, a backgrounded app passing
its own `Visibility`) sends nothing. Generation checks discard superseded reads. An unauthorized session redirects to login.
Initial read errors are shown; periodic refresh failures retain the previous data and mark it
`stale`, which the browser does not show. Do not interpret that retained snapshot as a fresh gateway
observation. A native client passes an offline guard instead: a stale view says so, and its
controls send nothing until a refresh succeeds.

### Block from intent to feedback

1. The browser selects an action through [group-actions.ts](../src/lib/group-actions.ts), and the shared [group-writes.ts](../src/lib/group-writes.ts) sends it through the store using [api.ts](../src/lib/api.ts), including the cookie session's CSRF header.
2. The [block route](../src/app/api/v1/groups/[id]/block/route.ts) checks authentication and request shape, then [blockGroup](../src/server/group-lifts.ts) enables the group's built-in block rule in PostgreSQL.
3. [enqueueChange](../src/server/changes.ts) increments the household revision, creates a pending `ChangeResult` with actor attribution and requests reconciliation. The route returns the updated group, the rules it changed and the change reference. A verb on a group or on one device runs its write, the ask it answers and the enqueue in one transaction (`withTransaction` in [db.ts](../src/server/db.ts)), so a failure leaves no yes without its lift; it takes its locks in [one order](#one-device-apart-from-its-group). Other writes, such as a rule's verbs for everyone, enqueue apart from the write: do not assume the entire path is one database transaction. Inside the transaction `prisma()` is the transaction's client, and the sync request and the child's alert wait for the commit (`afterCommit`). Nothing inside may call the gateway: the transaction holds the Household row, so every other write's revision bump waits on it, and Prisma gives it 5 seconds.
4. The browser applies the returned state through [household-state.ts](../src/lib/household-state.ts) and shows saved feedback. [mutate-gate.ts](../src/lib/mutate-gate.ts) prevents a superseded mutation response from replacing a newer one.
5. Reconciliation takes its database lock (renewed for as long as the pass runs), reads current desired state and writes only owned UniFi policies. A block enables the group's hidden block rule, whose one unscheduled block policy is planned like any rule's; resume switches the rule off and its policy is deleted. The run records outcomes and settles eligible changes; runs older than a week are deleted.
6. The browser polls this change's ID and reports applied, partial, failed or still pending, then refreshes. A polling failure leaves the saved state in place and reports a follow-up problem. A later global sync success is not proof that this particular request succeeded.

Evidence: [reconciliation tests](../tests/integration/reconcile.test.ts),
[reconciliation properties](../tests/integration/reconcile-properties.test.ts),
[household state tests](../tests/unit/household-state.test.ts),
[household store tests](../tests/unit/household-store.test.ts) and
[mutation ordering tests](../tests/unit/mutate-gate.test.ts).

### Pairing, sign-in and remote access

Every paired device joins through an invite (`/paired/invites`) and is managed through
`/paired/devices`. An administrator creates a one-time invite through the web Pair Device page,
choosing the adult the phone signs in as; the companion claims it and is signed in, with no
password. The code reaches the app as a QR, as text to paste, or, in a browser on a device the
app runs on, as a link in the app's own scheme (`src/lib/pairing-link.ts`); all three are the
same string, and the app confirms the household before it claims any of them. A code that carries a Cloudflare Access token is never offered as a link: a custom scheme belongs to whichever app registered it. The single-use claim in any other code accepts that risk: an app that registered the scheme first could claim it, which the Pair Device sheet would show as an unexpected device. A phone invites and claims its Watch itself (`?claim=true`). Pairing establishes both
device trust and the account the device acts as; the device's scope bounds what that session may
do, and the server checks it on each request. A Watch gets its own device identity and its
narrower `app:rulesOnly` scope. Only administrators sign in or have paired devices: an adult without
administrator access has no sign-in, session or device, and demoting one ends all three (see the
[invariant](invariants.md)). The one exception is FamilyFi Me on a child's phone (`me`,
`me:askOnly`): its invite names a family group, it signs in for that group as no account, and it
reads only that group's day and the Things a parent shares with children
([`src/server/child-day.ts`](../src/server/child-day.ts)) and asks for more time on them ([`src/server/asks.ts`](../src/server/asks.ts)), which only a parent's own write
answers; deleting the group revokes it ([API](api.md#familyfi-me-on-a-childs-phone)). Its Watch
(`me-watch`, the same scope) is set up by that phone, signs in for the same group, and is revoked
with it ([API](api.md#familyfi-mes-watch)). FamilyFi Me on a TV (`me-tv`, the same scope) signs in
for a Things group, reads and asks for that group alone, and connects from the home network only
([API](api.md#familyfi-me-on-a-tv)).

Remote routes reach the [phone-only gateway](../src/server/tunnel/phone-gateway.ts), which forwards
only API traffic, strips cookies and stamps tunnel provenance. The ordinary web UI is not exposed
through this path. The home port ([`src/server/tunnel/home-route.ts`](../src/server/tunnel/home-route.ts), `FAMILYFI_HOME_PORT`)
serves the same gateway over HTTPS on the home network, with a self-signed certificate phones trust by
its pin; its route, `Household.homeEndpointId`, stays on whatever Remote access publishes, so phones
pair with Remote access Off and pick up a new address on home Wi-Fi. Calls through it are marked as
remote like any tunnel's. A route the household runs behind Cloudflare Access may also name an assistant
address, a second hostname on the same tunnel behind its own Cloudflare Access application with Managed OAuth:
there the gateway passes only the MCP address, and Cloudflare's JWT, checked against the team's keys
and the application's AUD tag, is the assistant's sign-in; each Cloudflare identity is linked once to
the rules-only or read-only agent it connects with ([API](api.md#behind-cloudflare-access)). [API connection guidance](api.md#companion-connection-and-https) explains identity,
signed manifests, pins and revocation. Evidence lives in the
[connection tests](../tests/integration/connection-api.test.ts),
[remote access tests](../tests/integration/remote-access.test.ts), [home route tests](../tests/integration/home-route.test.ts) and authorization matrix.

### Saved, applied and observed

| State or failure | Meaning for callers |
| --- | --- |
| Configuration saved | PostgreSQL holds the requested state. This alone makes no claim about UniFi. |
| Change applied | Reconciliation reports the desired policy state applied. This is not an end-to-end traffic measurement. |
| Partial, failed or pending change | Inspect that change and Sync. Preserve saved intent and expose the incomplete enforcement result. |
| UniFi unavailable | Discovery and enforcement cannot be confirmed; existing gateway policies may remain. A successful database write does not repair connectivity. |
| DNS observation | A configured DoH override or DHCP-discovered resolver answered a probe from the FamilyFi host. A device on another VLAN may receive a different answer. |
| DNS unavailable or never checked | Report `unknown`; do not infer open access or successful blocking. |
| Client request fails | Report the request failure. If the response was lost, the client cannot conclude from that alone whether the server saved the request. |

## Where state lives

One rule covers every client and the server: durable household state is in PostgreSQL, and everything else is a copy that can be thrown away and read again.

### On the server

| State | Where | Rule |
| --- | --- | --- |
| The household's desired configuration | PostgreSQL, through `prisma()` in `src/server/db.ts` | A write that changes enforcement calls `enqueueChange` (`src/server/changes.ts`), which raises `Household.revision`, records a `ChangeResult` and asks for a reconciliation pass after the transaction commits. |
| Which household a request or pass is for | `AsyncLocalStorage` in `src/server/household-context.ts` (`withHousehold`, `currentHouseholdId`) | Never a literal id. |
| The open database transaction | `AsyncLocalStorage` in `src/server/db.ts` (`withTransaction`, `afterCommit`) | `prisma()` returns the open transaction's client inside one. No gateway call runs inside a transaction. |
| Who asked for a change | `AsyncLocalStorage` in `src/server/changes.ts` (`withChangeActor`) | Set by the route guard, read when the `ChangeResult` is written. |
| What a filter plugin keeps (what a filter rule blocks, its gateway records) | `PluginValue`, through `src/server/plugin-values.ts` | The one other writer in the server is `src/server/plugins/filter/active.ts`, which moves the rows to the new plugin's name when the household switches plugins. |
| Process-wide singletons: the database client, the reconcile queue, the app catalogue and network caches, the request meter, the mock gateway, the tunnel, the lookup publisher, the update check and the alert sender | `globalThis` in the file that owns each | Kept on `globalThis` because Next bundles instrumentation and the route handlers as separate copies of a module, so a module-level variable would exist more than once (the comment on the reconcile queue in `src/server/reconciliation.ts`). A new singleton does the same. |
| Sessions | `Session` rows: a cookie for the web, a one-hour bearer and a rotating refresh token for a paired device | See [Pairing, sign-in and remote access](#pairing-sign-in-and-remote-access). |

The server has no in-memory cache of the household. A route reads the database on each request, and polled reads answer `304` from an ETag hashed from the response body (`jsonWithETag` in `src/server/http.ts`), never from `Household.revision`.

### On a client

The web app and the FamilyFi app keep the household the same way: a plain TypeScript store with `getState` and `subscribe`, which React reads through `useSyncExternalStore`. FamilyFi Me uses the session and house stores below and reads its own, smaller day (its `docs/architecture.md`). None uses a state library.

| Store | File | What it holds |
| --- | --- | --- |
| The household | `src/lib/household-store.ts` (`createHouseholdStore`) | Groups, devices, rules, sync status, settings and accounts as last read, and every write to them. |
| A paired device's session | `src/lib/companion-session.ts` | The connection profile, edge credentials, bearer session and which routes last answered, in the phone's secure storage. |
| The houses a phone is paired with | `src/lib/companion-houses.ts`, `src/lib/house-shell.ts` | One session per house, and which one the screens show. |

How the household store behaves, which every screen relies on:

- **It polls.** Groups, devices, rules and sync every 15 seconds (`REFRESH_MS`), and the rest every 5 minutes (`FULL_REFRESH_MS`), only while the household is on screen.
- **A write shows at once, for groups and devices only.** `mutate` applies an optimistic change to those two lists; a rule change waits for the server's answer.
- **One write per group at a time** (`busyGroupIds`); a second tap on a busy group does nothing.
- **A read that began before a write is discarded** (`loadGen`), so an older answer never overwrites a newer change.
- **A write follows its `ChangeResult`** until the gateway applied or failed it, then reads the household again. Saved and applied are different states: see [Saved, applied and observed](#saved-applied-and-observed).
- **The FamilyFi app refuses a write from a view that may be out of date** (the offline guard) and to a server it is too old or too new for (`src/lib/api-compat.ts`). The web sets neither.

On the web the store is created once in `src/components/AppDataProvider.tsx`. The FamilyFi app wraps the same store in its own providers; see familyfi-mobile's `docs/architecture.md`.

## Feature map

Web pages live under [src/app/(app)](../src/app/\(app\)). Use this map to find the owning area,
then read its callers and focused tests. Native feature details belong in its own repository.

| Web area | Responsibility | Implementation and test starting points |
| --- | --- | --- |
| Family and Things | Group cards and details (what they show and do is [Group states](group-states.md)), membership, the group's schedule and category marks | [GroupGrid](../src/components/GroupGrid.tsx), [GroupDetail](../src/components/GroupDetail.tsx) on the shared [src/ui](../src/ui) components ([GroupSchedule](../src/ui/GroupSchedule.tsx)) and their logic ([group-actions](../src/lib/group-actions.ts), [device-actions](../src/lib/device-actions.ts), [group-schedule](../src/lib/group-schedule.ts), [day-timeline](../src/lib/day-timeline.ts), [internet-zone](../src/lib/internet-zone.ts), [category-marks](../src/lib/category-marks.ts), [group-form](../src/lib/group-form.ts), [filter-sheet](../src/lib/filter-sheet.ts), [group-resolver](../src/lib/group-resolver.ts), [device-assign](../src/lib/device-assign.ts)), [group routes](../src/app/api/v1/groups), [group API tests](../tests/integration/group-detail-api.test.ts), [display vectors](../tests/unit/display-vectors.test.ts) |
| Devices / Unassigned | Discovery, assignment, quarantine and last observed connection details within managed networks. A device opens as its page (`/devices/<mac>`) on a phone and as a modal over the current page (`?device=<mac>`, [DeviceLink](../src/components/DeviceLink.tsx), [DeviceDetailModal](../src/components/DeviceDetailModal.tsx)) from `md` up | [devices](../src/server/devices.ts), [device-lifts](../src/server/device-lifts.ts) and its [tests](../tests/integration/device-block.test.ts), [device-list](../src/lib/device-list.ts), [device-writes](../src/lib/device-writes.ts), [device-detail](../src/lib/device-detail.ts), [reconciliation](../src/server/reconciliation.ts), [quarantine tests](../tests/integration/quarantine-observe.test.ts) |
| Rules and group filter sheets | Household rules (internet, filter), their windows, groups and UniFi policy names | [rules](../src/server/rules.ts), [rule planner](../src/server/unifi/plan-rules.ts), [rule editor](../src/components/rules/RuleEditor.tsx) on the shared [RuleEditorForm](../src/ui/RuleEditorForm.tsx) and its logic ([rule-list](../src/lib/rule-list.ts), [rule-editor](../src/lib/rule-editor.ts), [rule-catalog](../src/lib/rule-catalog.ts)), [rules API tests](../tests/integration/rules-api.test.ts), [DPI tests](../tests/integration/dpi-rules.test.ts) |
| Categories | Domain lists, resolver configuration and DNS observations | [probe](../src/server/upstream/probe.ts), [upstream-writes](../src/lib/upstream-writes.ts), [category API tests](../tests/integration/upstream-categories-api.test.ts), [browser tests](../tests/browser/categories.spec.ts) |
| Checkup | Recommended protection (the built-in Quarantine and Block countries rules' switches, and Block countries' own editor) and the network checkup: read-only checks over what sync reads plus the Wi-Fi networks (FamilyFi rules changed in UniFi and changed back, Sonos wired and on Wi-Fi, private Wi-Fi addresses, mDNS and Wi-Fi settings, networks handing out their own DNS, unmanaged networks), a newer FamilyFi release from the hourly release check (recorded when Checkup or `GET /sync` is read; it links to Settings' Maintenance install card), problems on the nav badge and notes that may be on purpose. Private addresses also show on Devices and a device's page or modal (folded behind How to fix there), and outside DNS in the rule editor. The official UniFi API cannot read STP mode, port STP settings or IGMP snooping, so the checkup cannot check the switch side of the Sonos advice. Block countries matches where a server is, not who owns it | [checkup](../src/lib/checkup.ts) and its [runner](../src/server/checkup.ts), [CheckupContent](../src/ui/CheckupContent.tsx), [PrivateAddress](../src/ui/PrivateAddress.tsx), [countries](../src/lib/countries.ts), [countries editor](../src/lib/countries-editor.ts), [checkup tests](../tests/unit/checkup.test.ts), [checkup API tests](../tests/integration/checkup-api.test.ts) |
| First-time setup | While a household has no gateway, `/`, `/login` and `/setup` open setup before sign-in: its first step hands over the admin password (masked, to copy) and continuing signs the browser in with it. It then walks through the gateway, the networks it watches, the people who live there, the login of the adult setting it up (made through the accounts API, after which the browser signs in with it; asked only while no adult has an admin login) and a few suggested schedules, each saved through the gateway, group, account and rule APIs | [setup page](../src/app/setup/page.tsx), [SetupFlow](../src/components/setup/SetupFlow.tsx), [SetupWizard](../src/components/setup/SetupWizard.tsx), [setup](../src/lib/setup.ts), [setup tests](../tests/unit/setup.test.ts), [redirect tests](../tests/integration/setup-redirect.test.ts), [write tests](../tests/integration/setup-writes.test.ts), [browser test](../tests/browser/setup.spec.ts) |
| Settings | Gateway key/network scope, household settings, roles and logins | [gateway settings](../src/server/unifi-settings.ts), [accounts](../src/server/accounts.ts), [authorization matrix](../tests/integration/authorization-matrix.test.ts) |
| Diagnostics | Gateway load: each device's CPU, memory, load and uptime, and FamilyFi's own requests to the console | [gateway health](../src/server/gateway-health.ts), [request meter](../src/server/unifi/request-meter.ts) |
| Phone alerts | Settings' Phone alerts card (the household's relay switch and the phones getting alerts); new-device and sync-trouble alerts written to an outbox by the sync pass and delivered, encrypted per phone, through the push relay ([api](api.md#phone-alerts), [operations](operations.md#phone-alerts)) | [alerts](../src/server/alerts), [alert-kinds](../src/lib/alert-kinds.ts), [alert-copy](../src/lib/alert-copy.ts), [AlertsCard](../src/ui/SettingsCards.tsx), [registration tests](../tests/integration/push-registration-api.test.ts), [producer tests](../tests/integration/alert-producers.test.ts), [sender tests](../tests/integration/alert-sender.test.ts) |
| Update | Release notes, installing a newer release through the Watchtower sidecar, now or on the household's schedule, and the last install's outcome | [updater](../src/server/updater.ts), [update check](../src/server/update-check.ts), [UpdateContent](../src/ui/UpdateContent.tsx), [UpdateScheduleCard](../src/ui/UpdateScheduleCard.tsx), [update-copy](../src/lib/update-copy.ts), [Compose service](../docker/docker-compose.yml), [backup hook](../scripts/runtime/pre-update-backup.sh), [update API tests](../tests/integration/update-api.test.ts), [operations](operations.md#automatic-updates) |
| Backup | Exporting the household to a `.tar.gz` and importing one, from Settings or first-time setup | [household-export](../src/server/household-export.ts), [archive](../src/server/archive.ts), [database-dump](../src/server/database-dump.ts), [BackupImport](../src/components/BackupImport.tsx), [export tests](../tests/integration/household-export.test.ts), [operations](operations.md#backup-and-restore) |
| Sync | Reconciliation history and per-change outcomes | [reconciliation](../src/server/reconciliation.ts), [changes](../src/server/changes.ts), [reconciliation path tests](../tests/integration/reconcile-paths.test.ts) |
| Pair Device | Companion pairing and remote connection management, and where to get the app (App Store and Google Play badges, set by `appStoresFor` and `meAppStoresFor` for whether the server runs a pre-release, in [store-release](../src/server/store-release.ts)) | [pairing](../src/server/pairing.ts), [pair-device](../src/lib/pair-device.ts) and [AppStoresCard](../src/components/pair/AppStoresCard.tsx), [paired devices](../src/server/paired-devices.ts), [connection](../src/server/connection.ts), [remote access](../src/server/tunnel/remote-access.ts), the companion client shared with phones ([pairing code](../src/lib/pairing-code.ts), [trust](../src/lib/companion-trust.ts), [requests](../src/lib/companion-request.ts), [pairing](../src/lib/companion-pairing.ts), [session](../src/lib/companion-session.ts), [connection hops and offline policy](../src/lib/connection-hops.ts), [Watch setup](../src/lib/watch.ts), [watch app words](../src/lib/watch-app-copy.ts), [setup words](../src/lib/companion-setup.ts) and the phones' [setup step](../src/ui/SetupScreen.tsx) and [household check](../src/ui/SetupHousehold.tsx), which FamilyFi Me shares), [pairing browser tests](../tests/browser/pair.spec.ts), [companion tests](../tests/unit/companion-pairing.test.ts), [houses](../src/lib/companion-houses.ts) and [house detection](../src/lib/house-detect.ts) with its [detector](../src/lib/house-detector.ts), and the [house shell](../src/lib/house-shell.ts) that picks the session the screens use, for a family with more than one house |
| AI agents | Connect an agent from the Pair Agent header: a prompt with an agent pairing code, the `/agents.md` guide, and the scope that bounds every paired device | [Pair Agent](../src/components/agents/PairAgentPage.tsx), [device scopes](../src/server/device-scope.ts), [connection](../src/server/connection.ts), [guide](../openapi/agent-guide.md), [agent tests](../tests/integration/agent-pairing.test.ts), [API docs](api.md#agents) |
| Modes and the in-memory database | `FAMILYFI_MODE` (`prod`, `dev`, `test`, `demo`) picks the gateway, database, data and lock; `DB_MODE=memory` and demo run on in-memory PGlite | [env](../src/server/env.ts) and its [startup copy](../scripts/runtime/mode.mjs), [launcher](../scripts/runtime/memory-database.mjs) and its [database server](../scripts/runtime/pglite-server.mjs), [mode tests](../tests/unit/familyfi-mode.test.ts), [setup](setup.md#modes) |
| Demo mode | The hosted public demo (`FAMILYFI_MODE=demo`): the seed household in memory, its public route, the locked configuration, the banner and the nightly reset | [demo](../src/server/demo.ts), [lock tests](../tests/integration/demo-lock.test.ts), [operations](operations.md#demo-mode), [boot test](../tests/unit/demo-boot.test.ts) |
| API reference | Authenticated interactive HTTP documentation | [OpenAPI](../openapi/familyfi.v1.yaml), [contract validation](testing.md) |

## Desired internet block

What each request (block, unblock, resume and extend on a group, pause on a rule) does on the gateway is specified in [Group states, 3.7](group-states.md#37-what-each-request-does-on-the-gateway), with what a card shows. The invariant on pauses in [invariants](invariants.md) enforces it. This section covers one device's own state, the built-in rules and what limits enforcement.

### One device apart from its group

What a parent sees is [Group states, 4](group-states.md#4-one-device). A device's `RuleDevice` rows ([device-lifts.ts](../src/server/device-lifts.ts)) change which devices the group's policies name, never the group's rows, and add no policy per device ([plan-rules.ts](../src/server/unifi/plan-rules.ts); for a filter rule, [plugin-rules.ts](../src/server/plugins/filter/plugin-rules.ts), whichever filter plugin the household uses):

- **A rule lifted for the device** (`allow` from its unblock, `pause` for that rule alone) leaves it out of the rule's policies. A policy left with nobody stays disabled with its devices.
- **The group's hidden pause rule** has its policy while the group is paused or any of its devices has its own block (`pause` on that rule, which the API calls `block`). While the group is paused it names every device but those that lift the pause (`allow`); otherwise, and during a pause's break, only the devices with their own block. When every device lifts the pause it stays disabled with its devices; once the group isn't paused and no device is blocked it is deleted.

A child's phone matched to the device follows it in Screen Time too: its `routine.changed` pushes carry the device's own block and lifts (`routinePatternFor` in [producers.ts](../src/server/alerts/producers.ts)), as its own reads do, and while it is unblocked from its group's pause both say when that pause is back (`asPhoneGroup` in [device-overrides.ts](../src/lib/device-overrides.ts)), so its apps turn off then without another push. One case still needs the push: a device's own block that ends during its group's break hides when the group's pause resumes, so if the push sent as the block ends is missed, the phone learns it at its next push or read; the gateway blocks on time. The card on the child's page judges that phone by them.

The sync pass deletes a row whose time has passed, and reads ignore it before then. No policy ever names the computer FamilyFi runs on.

**Lock order.** Every verb on a group or a device takes its locks in one order, so two of them can't deadlock: the household, the group, its devices by id (a device's verb, only that device), then each rule by id with its cover of the group. The devices' own rows are written after. `lockGroup` ([rule-lifts.ts](../src/server/rule-lifts.ts)) does this for a group and `onDevice` in device-lifts.ts for a device; a new write that touches these rows takes the locks it needs in the same order. Saving a filter rule takes the household before the rule. Deleting a rule, or saving an internet rule, locks the rule and never the household; keep those from taking the household after it.

### Built-in rules and limits

Quarantined devices (null `groupId`) are desired-blocked independently of household rules, while `Household.quarantineEnforced` is on. Quarantine is also listed as the built-in rule `quarantine`: a `Rule` row created beside the household that holds only its pause. Its switch is `quarantineEnforced`, it never has `RulePolicy` rows, and while it is paused the quarantine `AppPolicy` policies are disabled in place, keeping their devices. It cannot be edited or deleted.

Lock DNS is the second built-in rule, `lock-dns`: an ordinary `Rule` row created off beside the household, whose groups or whole managed networks the household picks, as for any rule. On networks its policies take the networks as their source, as network-scoped rules do; if Settings stops managing all of them it goes back to people and things, off, and is never deleted. It never blocks the internet; it blocks the ways around the gateway's DNS, so website rules, which match the lookups the gateway sees, hold. Category and app rules match the traffic itself and don't depend on DNS. In each zone it has four always-on `RulePolicy` rows, keyed by part where a window id would be ([plan-rules.ts](../src/server/unifi/plan-rules.ts)): TCP and UDP 53 and 853 to the External zone (so the gateway and a DNS server on the home network still answer), the encrypted DNS services' IPv4 and IPv6 addresses (one policy per IP version), and their host names as a `DOMAIN` filter. The services are a seed shipped with each release ([encrypted-dns.ts](../src/lib/encrypted-dns.ts)); addresses go straight into the policy, so FamilyFi owns no traffic matching list. It leaves the household's own DNS alone ([lock-dns.ts](../src/server/unifi/lock-dns.ts)): the servers a managed network hands out by DHCP, unless on the home network itself, and the resolvers set in FamilyFi with the addresses their names resolve to (looked up at reconcile, remembered for an hour, never under the UniFi mock). The ports policy then blocks 53 and 853 to every address but those (an `IP_ADDRESS` filter with `matchOpposite` and a port filter), a service address or subnet holding one is left out of the address policies, and a resolver's name and the names above it are left out of the names policy; a part left with nothing to block has no policy. While a managed network's details cannot be read, its policies stay as they are and the pass is partial, so a missing server list never blocks the household's DNS. So a family that points its devices at a public filter, like Cloudflare for Families, keeps it. Each sync stores what it left open, named by where it comes from, on the rule (`openDns`), so its page lists it without a lookup. Its experimental Private Relay switch (`blockPrivateRelay`) adds a fifth policy that blocks Apple's relay names `mask.icloud.com` and `mask-h2.icloud.com` with a `DOMAIN` filter; Apple asks networks to fail those lookups, and an iPhone then turns iCloud Private Relay off for the network. Whether UniFi's domain filter fails the lookup rather than only the connection is unproven, hence experimental. It is paused like any rule. A device set to a private DNS host name (Android Private DNS) loses its internet until set back to automatic.

Timed pause and allowance expiry are the only clock-driven writes; membership and quarantine still go through reconciliation.

Discovery and quarantine only include clients whose UniFi **network (VLAN)** is in the household allowlist (`manageAllNetworks` or `managedNetworkIds`). New devices on other VLANs are not ingested and are not added to quarantine policies. Assigned devices that roam off a managed network are left out of FamilyFi policies until they return. UniFi still applies a MAC policy to every VLAN that shares that **firewall zone**; pick networks whose zones match what you want to enforce.

An unassigned device the gateway has not listed for a day (`UNASSIGNED_DEVICE_MS` in `src/server/reconciliation.ts`) is forgotten on the next pass, so visitors and phones that rotate their private address do not grow the device list (and every poll of it) forever; if it comes back it is discovered again, quarantined. A device in a group, one given a name in FamilyFi, and the computer FamilyFi runs on are never forgotten.

Days identify the local weekday a window starts. Windows are half-open. Evaluation uses the household IANA timezone and local wall time, including both occurrences of a repeated DST time. UniFi uses the console clock for native schedules; household timezone vs console timezone must be aligned or documented.

## Reconciliation

Each pass also leaves what Settings shows from the gateway, so the routes every open page polls never ask the console themselves: the site's networks, kept in memory for `GET /settings/unifi` (read from the console only when no pass has in the last two minutes), and each quarantine policy's `observedEnabled`, which `GET /settings/household` reports. Every request the server sends the console is counted by endpoint ([request-meter.ts](../src/server/unifi/request-meter.ts)); the server logs a summary every five minutes while there is traffic, and **Gateway load**, on the Diagnostics page, shows it beside each device's latest CPU, memory, load and uptime, gateway first ([gateway-device.ts](../src/server/unifi/gateway-device.ts): the device the console gives the `gateway` feature; else the one whose `ipAddress` is the gateway's `hostIpAddress` on any network, then the console's address in the integration URL; at worst a gateway model) (`GET /health?gateway=true`, which takes a session and is asked only when that page opens or on Check now; the plain `/health` others poll never reaches the console). A console with a self-signed certificate is reached over one kept-alive connection pool, not a TLS handshake per request.

A database-backed lock serializes startup, interval (~30s), and mutation-triggered runs. Overlapping writers, including container replacement, must not apply stale revisions. A pass renews only the lock it still holds, never one that lapsed, since another pass may have taken and released it in the gap. A pass that finds its lock gone stops before its next gateway write and before settling changes, which it leaves for the pass that took over. This fencing is best-effort: a gateway write already in flight still finishes. Interval work is discovery, membership, and pause and allowance expiry — not window start/end. Until a UniFi key is saved in Settings, reconciliation is a no-op.

A successful connected-client read marks observed devices online and previously known absent devices offline, preserving their last-seen time. It also records UniFi's connection start and wired/wireless type. One site-device read per pass resolves a wireless uplink to an access point name. The pass also records each device's IEEE MAC registrant from `src/server/mac-registrants.sqlite`, a committed, indexed snapshot that `scripts/update-mac-vendors.py` rebuilds on request and that records its source hashes. Only reconciliation opens it, read-only, so requests never load it; if it cannot be read, the last recorded manufacturer stays. A failed client read leaves the previous observation intact; API responses label observations older than 90 seconds as last known. These are observations, not traffic measurements.

Each pass reads the gateway's policy list. A recorded FamilyFi policy that is no longer there (someone deleted it on the console) is created again on that pass, even if nothing about its group changed; a stale record whose policy is already gone is simply cleared. A policy FamilyFi created on this console and site (an applied create operation) that no `AppPolicy` or `RulePolicy` record, and no record the filter plugin keeps, points at any more is deleted — that is what a failed UniFi delete during a rule, group or console change leaves behind. Its creation record is the evidence it is ours, never its name. The sweep covers only the current console and site, so saving a connection to a different one first deletes every policy FamilyFi owns on the old one (quarantine, rule and unclaimed created policies; one already gone counts as deleted) and drops those records; a create there whose answer was lost is matched first, so its policy goes too. The save holds the reconcile lock throughout, waiting up to a minute for a running pass, so no pass writes to the old console or records a policy there meanwhile, and it checks the network choice against the new site before touching the old one. If a delete fails (the old gateway is unreachable or refuses), the connection is left unchanged and the save answers `previous_gateway_unreachable`; the operator can then forget the old gateway (`forgetPrevious`), which drops its records without deleting anything there, so its FamilyFi policies stay on that console unclaimed.

A recorded policy someone **changed on the console** is changed back. When the gateway's copy of a policy FamilyFi last confirmed no longer carries FamilyFi's write (its switch, devices, schedule, name or anything else the write set), the pass records what differed on the row (`gatewayDrift`, `driftSeenAt`; device lists as MAC addresses) and writes FamilyFi's version back ([drift.ts](../src/server/unifi/drift.ts)). The row holds each change, unconfirmed, before the change is sent, so a pass that stops between the gateway's answer and the record never mistakes FamilyFi's own write for someone's. A policy whose last write failed, or that FamilyFi has not yet confirmed, differs because of FamilyFi, so it is not drift; FamilyFi changing the policy itself clears the record. After every pass Checkup's `gateway_drift` note shows, one per rule, what was changed and whether it was put back; it goes a week after the change was last seen. While writing it back fails, the note offers **Put it back**, which asks for a pass now.

Checkup lists **leftover policies**: firewall and content filtering policies on this console and site named with FamilyFi's prefix that no record claims (not an `AppPolicy` or `RulePolicy`, not one the household's filter plugin recorded, not an applied create, and not one a pending create may have made; for a content filter, one that wasn't there before a create whose answer never came). An earlier install, a reset database or a forgotten gateway leaves them, and sync never touches them. The name only decides what Checkup offers; FamilyFi deletes one only when an administrator ticks it and confirms (`POST /api/v1/checkup/leftover-policies/remove`). That route checks each policy against the gateway again, records the confirmation as a `delete` `PolicyOperation` with status `confirmed`, and only then deletes it. The removal holds the reconcile lock. The ownership guard allows that single delete, for two minutes and never as an update, and the record becomes `removed` once the policy is gone or `failed` if the gateway refuses; every sync pass fails a confirmation a stopped removal left behind before it writes (`src/server/leftover-policies.ts`).

A create whose answer was lost (a timeout, a dropped connection, or a 5xx a proxy may have sent after the gateway committed it) stays a pending operation; only a 4xx marks it failed. Each pass matches pending creates to policies on the gateway that no record claims and that carry the whole write the create sent, which the operation records: every field it set, with the same value, whatever key or list order and defaults the gateway answers with. A match is recorded as that create's policy. When the same pass would create that very write again (an always-on write takes only a policy with no schedule), it takes the matched policy as the record's instead, so the policy that already enforces is never deleted in favour of a create the gateway might refuse; any other match is unclaimed and the orphan sweep deletes it, so a lost answer never leaves a duplicate enforcing. A create that applied but whose record was never written (the process stopped, or the database refused the write) is taken back by the same match, and the sweep never deletes a policy the pass itself made or took back. An operation's stored write is cleared once it is applied or failed. Never by name or `FamilyFi ` prefix alone. A pending create still unmatched ten minutes later made nothing, and is marked failed; pending creates are never pruned. Do not delete administrator rules to recover. Every UniFi client the app hands out (`clientForHousehold`, and the fixture client tests inject into reconcile) refuses to update or delete a policy whose id is not on record for the current console and site: an `AppPolicy` or `RulePolicy` row, or an applied create operation. During reconcile the refusal is recorded as that policy's error and shows on Sync.

The filter plugin keeps its creates in its own records, not in `PolicyOperation`. It records the write as pending before sending it and matches it to the gateway's policies the same way. An unanswered create that another create replaces, or whose rule no longer wants it, keeps a record of its own for ten minutes. A policy that turns up in that time is taken back when its rule wants one and has none on the gateway, stays while its rule is refused, and is deleted otherwise. Moving to another console deletes everything the plugin made on the old one, those included. The plugin stops before its next write when the pass has lost its lock, as the rest of the pass does. A rule deleted while a pass waits for the gateway doesn't fail the pass: what it made for the rule is unclaimed and removed.

## UniFi client

`src/server/unifi` talks to the official Network Integration API (contract v10.4.57; live Network 10.6.106) with `X-API-KEY`. Pagination uses limit 200. Internet-block policies use firewall action `BLOCK` (live check: more effective than `REJECT` on this gateway). Policy enable/disable is PUT of the full write body. PATCH is logging-only. The client refuses PUT on policy ordering. `GET` ordering on this console requires `sourceFirewallZoneId`.

The oldest UniFi Network FamilyFi states it supports is that contract's, 10.4.57 (`MIN_UNIFI_NETWORK_VERSION` in `src/server/unifi/explain.ts`); Ubiquiti's versioned API reference first lists the firewall policy endpoints in 10.1.84. FamilyFi never refuses a console by its version: a connection test reads the firewall policies along with the sites, zones and networks, and only when a step fails does the reported version explain it as an update to make (`explainUnifiFailure`, which also turns a refused key, an unreachable address or an untrusted certificate into a parent's words).

Integration bases:

- Local: `https://<console-ip>/proxy/network/integration` then `/v1/...`. A bare hostname is not an integration base.
- Cloud: `https://api.ui.com/v1/connector/consoles/{consoleId}/proxy/network/integration` (not live-tested).

Official client overview/details do not include `networkId`. Mapping:

1. `GET /v1/sites/{siteId}/networks/{networkId}/references` `CLIENT` `referenceId`s
2. Else match `client.ipAddress` to gateway network `ipv4Configuration.hostIpAddress` + `prefixLength` (and `additionalHostIpSubnets`)
3. Zone via `network.zoneId` and/or `zone.networkIds`

Destination zone: first of External, WAN, Internet (case-insensitive). Source: one policy per source zone, and per window of a rule. A rule's policies are named `FamilyFi <rule name>`, with ` – <window name>` once it has more than one window and ` (<zone>)` outside the Internal zone, clipped to UniFi's 100 characters ([policy-names.ts](../src/lib/policy-names.ts)); a rename is a PUT of the same policy. Website rules use a `DOMAIN` destination filter (`domainFilter: { type: "DOMAINS", domains }`), which the gateway matches from DNS lookups, so a device using its own DNS can get around it unless Lock DNS covers its group. That payload shape comes from the issue that asked for it (#94) and is not yet proven against a gateway. IP scope: `IPV4_AND_IPV6` with no protocol filter, except Lock DNS's DNS ports policy (`TCP_UDP`) and its address policies (`IPV4` or `IPV6`). Lock DNS's `PORT` and `IP_ADDRESS` destination filters follow the Network API 11.0.94 schema and are not yet proven against a gateway. IPv6 blocking, overnight UniFi scheduler windows, and a second concurrent MAC are unproven; do not claim dual-stack blocking.

### Curated category slots

`src/server/unifi/curated-categories.ts` maps five parent-facing slots onto confirmed
integer DPI category ids: Video (4), Social (24), Gaming (8), VPN (11) and Messaging (0).
`src/lib/rules.ts` mirrors that table for the browser and a unit test asserts the two
cannot drift. Only ids go into a policy body; `catalogName` is the console's own name for
that id and exists for docs and UI. Adult is deliberately not a slot, though the full
catalog still lists it for an arbitrary id pick.

Each slot's built-in category on the Categories page also has a **Block** switch on its
domains (`UpstreamDomain.blocked`): a seeded domain the gateway's category already has reads
Gateway and has none, and every other is the household's to switch. Video's `peacocktv.com`
comes switched on (`UPSTREAM_GATEWAY_MISSES`), because Peacock kept streaming while category 4
blocked (issue 538); after that seed the household's switch decides. A category rule blocking
a slot with domains switched on has a
second policy beside each of its category policies, a `DOMAIN` block of those websites with
the same devices, schedule, pause and lifts, keyed by the window with `+websites` and named
like its category policy with ` (websites)`. It is still one rule everywhere a household
sees it. A save that changes which domains are on enqueues a change; switching the last one off removes those policies on the next
pass. Like any website block it matches DNS lookups through the gateway, so Lock DNS closes
the way around it.

Video, Social and Gaming were read off a household console. VPN and Messaging were added
against a catalog dump of Network 10.6.106 whose ids 4 / 8 / 22 / 24 / 28 reproduce the
already-confirmed map and the fixture's names exactly; that agreement on known ids is
what promotes the two new ones. Messaging is category 0 alone — the catalog also carries
15 "Web instant messengers", but it holds three obscure regional clients and a slot maps
to one id.

**Messaging's id is zero, so nothing on this path may test a target id for truthiness.**
The code that read ids as `> 0` silently turned a Messaging rule into an empty one.
An integration test walks the id from the API through to the policy body.

Every curated slot also has a domain list of the same slug behind it in
`src/lib/upstream-domains.ts`, which is what lets its mark report a DNS verdict when no
policy is blocking; a unit test holds that pairing.

Mocks and fixtures do not prove enforcement. `FAMILYFI_MODE` `dev`, `test` and `demo` route Settings and reconciliation through `MockUnifiClient` plus a dummy household seed so the UI can be exercised without a console; production starts only `prod` and `demo` ([modes](setup.md#modes)).

## Upstream DNS categories

A second, independent signal: domain lists resolved through the DNS servers UniFi DHCP gives
managed networks, or a DoH override. **Reporting only**: nothing here touches a UniFi policy or
enqueues reconciliation, except a curated category's Block switches (Curated category slots, above). How verdicts, the seed, the schedule, resolvers, category marks and the
DNS wire format work is [DNS categories](dns-categories.md).

## Secrets

Personal passwords are Argon2id hashes. The UniFi API key is AES-256-GCM encrypted with `FAMILYFI_ENCRYPTION_KEY`, and so is the refresh token of an agent linked to a Cloudflare identity at an assistant address (`CloudflareAccessIdentity`), which is never served or exported. The DoH endpoint is **not** encrypted and is returned in full. A resolver URL is configuration, not a credential: a profile id in its path lets someone spend that profile's quota and appear in its logs, but not read those logs or change a setting, and a single-household deployment has no lesser-privileged reader to hide it from. Encrypting it put DNS checking inside the blast radius of an encryption-key rotation and left a mistyped endpoint invisible behind an unknown verdict. Treat it like the rest of the household config — keep it out of pasted dumps. The built-in admin password is never stored in the database; it is compared to `FAMILYFI_DEFAULT_PASSWORD` and printed in the server log at startup so an operator can find it. It is never returned by the API. Until the household saves a gateway key, the first-time setup page hands it to whoever opens FamilyFi, so a new install signs in without reading the log; once a key is saved the page never carries it again.

## Gotchas

Things that look wrong, or look safe to change, and are not. Each names the file that holds the reason.

- **The proxy does no API authentication.** `src/proxy.ts` only redirects pages; each `/api/` route authenticates itself, most with `withSession`, `withMutation` or `withAdmin` (`src/server/guard.ts`); a few check their own way (reading the session, logout, MCP and the OAuth routes) or are open by design (plain health, login, refresh, the public identity, claiming an invite). Every route declares its callers in `tests/integration/authorization-matrix.test.ts`. A route with no guard is open.
- **The household import route skips the proxy on purpose.** Next buffers a request body the proxy sees and silently cuts it off past 10 MB; an import can be larger, so `api/v1/settings/import` is left out of the proxy's matcher.
- **A file the server reads at run time needs its own `COPY`.** The image is Next's standalone output, which holds only what the build traced. `docker/Dockerfile` copies `openapi`, `mcp`, `scripts/runtime` and `src/server/mac-registrants.sqlite` by hand, and `next.config.ts` keeps `tests/fixtures` out of the trace.
- **`native/` is never built or type-checked here.** `tsconfig.json` excludes it; only the apps compile it, so a change there is checked by re-pinning an app (a few unit tests here read its sources as text).
- **`src/lib` and `src/ui` ship in the apps.** Both apps import them through their `vendor/familyfi` submodule, so outside a `.web.*` file neither imports from `src/server`, `src/components` or `next`. A `.web.*` file wins on the web (`resolveExtensions` in `next.config.ts`) and is the only place web-only code goes.
- **`react-native` is `react-native-web` on the web** (the alias in `next.config.ts`), so a component in `src/ui` runs on two renderers.
- **An ETag is never built from `Household.revision`.** The reconcile pass, the clock and several writes change what a read answers without raising it (`jsonWithETag` in `src/server/http.ts`).
- **A DPI category id can be zero** (Messaging), so no code on that path tests an id for truthiness: see [Curated category slots](#curated-category-slots).
- **`unknown` never means open.** A check that could not look reports `unknown`: see [Saved, applied and observed](#saved-applied-and-observed).
- **A policy is FamilyFi's only by its recorded id,** never by its name: see [Reconciliation](#reconciliation).
- **Boot logs the missing settings and returns when required ones are absent** (`src/server/boot.ts`). The process stays up with no background work, health answers `503`, and nothing starts until a restart with the settings present: boot runs once per process.
- **`FAMILYFI_MODE` is the only switch for the kind of work a process does** (`src/server/env.ts`); `scripts/runtime/mode.mjs` is a second copy of its parsing for the startup scripts, which run before the app's code is available.
- **The API version is the release version** (`API_VERSION` in `src/lib/api-compat.ts`), and the `x-min-*` floors beside it never fall.

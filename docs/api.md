# API

The web UI and native clients use `/api/v1`. The source of truth is [`openapi/familyfi.v1.yaml`](../openapi/familyfi.v1.yaml). Mutations that enqueue reconciliation return a `change` object (`changeId` + `revision`); poll `GET /api/v1/changes/{id}` for that action. Consult the endpoint schema: authentication, pairing and other operations that do not enqueue reconciliation have their own response shapes. Global last-sync success is not proof that your change applied.

Browser mutations after login send `X-CSRF-Token` matching the `familyfi_csrf` cookie. Native clients send `Authorization: Bearer`. A browser's session counts only from its cookie: its token sent as a bearer is unauthenticated, so remote access, which strips cookies, never admits a browser session.

A response field is `required` in the document only when every object of its type has it. A field that applies to some of them only, by kind, scope, mode or built-in rule (a rule's `filterValues`, `windows` or `countries`), is optional and left out where it doesn't apply, never sent empty or as a placeholder, so a payload carries only what describes that object and doesn't grow with every feature. A list that applies but has nothing in it is `[]` (Block countries covering no group yet has `groupIds: []`), and any other field that applies but has no value is `null`; neither is left out. Every optional response field is listed, with when it is sent, in [`tests/contract/openapi.test.ts`](../tests/contract/openapi.test.ts), which fails when a response schema leaves any other field optional.

Normal payloads never return password hashes, `FAMILYFI_DEFAULT_PASSWORD`, raw UniFi keys, or firewall JSON.

## Shared behaviour and consumer adoption

This repository owns two distinct shared artifacts:

| Artifact | What it establishes | Validation |
| --- | --- | --- |
| [OpenAPI specification](../openapi/familyfi.v1.yaml) | HTTP paths, request/response shapes, statuses and authentication contract | API checks and schema-validated integration responses; [authorization matrix](../tests/integration/authorization-matrix.test.ts) for caller permissions |
| [Display vectors](../tests/fixtures/display-vectors.json) | Examples of shared labels, available actions and time-dependent display behaviour | [Vector tests](../tests/unit/display-vectors.test.ts); format and update rules in [testing](testing.md#display-vectors) |

Schema compatibility does not prove behavioural compatibility. Pause/Resume meaning, allowances,
household timezone, per-action outcomes and unknown DNS verdicts must remain consistent across
clients. The fixtures cover the functions named by their test harness; they are not evidence of
complete UI parity, all API semantics or live gateway enforcement.

A server in [demo mode](operations.md#demo-mode) refuses configuration writes with 403
`demo_locked`: `PUT /settings/household`, `PUT /settings/unifi`, `PUT /settings/plugins`, account and password writes,
`PUT`/`DELETE` on `/upstream/resolver` and `/groups/{id}/resolver`, route writes under
`/connection/endpoints`, `POST /connection/pins`, `PUT /connection/tunnel`, `PUT /settings/update/schedule`,
`POST /settings/update/install`, `GET /settings/export` and `POST /settings/import`, and a phone's alert
registration and choices (`PUT`/`DELETE /paired/devices/{id}/push`, `PUT /paired/devices/{id}/alerts`). The error carries a `link`
to installing FamilyFi at home ("Set up your own"). Clients show the message, and an error's `link` (https only) as a link
under it; the household itself (groups, rules, pauses, devices) and pairing are unchanged.

A JSON or form body over 1 MB is refused with 400 `invalid_request` before anything else about it is
checked; the MCP address and its OAuth sign-in answer it as a body they can't read. The settings import
has its own, larger limit.

For a change to either shared artifact:

1. Identify the affected consumers and intended behaviour before editing. Follow the [root compatibility rules](../AGENTS.md#openapi-consumer-coordination) and [version policy](#versioning-the-contract) for HTTP changes.
2. Change the owning implementation and applicable artifact in the same PR. Add meaningful cases for changed shared display behaviour; do not change expected results merely to accept a regression.
3. Run the applicable [validation](testing.md). Describe changed endpoints/schemas or vector cases, the server commit/version to adopt, and any rollout dependency in the PR.
4. For an OpenAPI change, name the apps' work in the PR; they adopt it with their next real change, or in pull requests beside this one when it is breaking, as `AGENTS.md` says. For display changes, make the behaviour and vector diff explicit in the PR so familyfi-mobile's Watch port can adopt them together.
5. Use the [native repository's current adoption instructions](https://github.com/nickberardi/familyfi-mobile/blob/main/docs/development.md#paired-familyfi-changes) for its refresh, generation and validation procedure. Keep those commands there. A passing server check does not establish that a consumer has adopted the change.

Platform-specific navigation, typography and layout are owned by each implementation; use the
[design ownership map](design.md#ownership) when comparing them.

### Conditional reads

The reads clients poll answer `If-None-Match` (#643):
- `/groups`, `/rules` and `/devices`, and each one by its id;
- `/sync`, `/checkup`, and `/accounts` and each account by its id;
- `/settings/household`, `/settings/unifi` and `/settings/plugins`;
- `/connection`;
- `/upstream/categories` and each category by its id, `/upstream/checks`, `/upstream/resolver` and `/groups/{id}/resolver`;
- `/groups/{id}/screen-time`;
- `/dpi/categories` and `/dpi/applications`.

Each 200 carries a weak `ETag` hashed from its body (`jsonWithETag` in `src/server/http.ts`), with
`Cache-Control: private, no-cache` and `Vary: Authorization, Cookie, Accept-Language`. A request that names the
current tag gets an empty 304 with the same headers. The DPI catalogs, the same for every caller,
say `private, max-age=3600`.

The tag is the body's, never `Household.revision`: the reconcile pass, the clock and writes that
queue no change all move a body without moving the revision. The body's text is already in the
request's language, so each language has its own tag. A request without `If-None-Match` is
answered as before. A client keeps the tag and body per house, account and path, and must handle 304
before it sends the header. The browser does both by itself.

### Language

FamilyFi writes its own sentences in the language each request asks for with the standard
`Accept-Language`. `src/i18n/languages.ts` lists the languages.
A request without the header, or for a language this server doesn't offer, gets English.

- **Which operations.** Every `/api/v1` operation, its errors included, except the ones AI assistants
  call: `/mcp` and `/oauth/*` always answer in English.
- **What follows it.** `error.message` and `error.link.label`; a group's `status.line`; a `Message`'s
  `text`; the sentences saying why a sync, change, connection, route, checkup, update or category check
  failed; a resolver's `reason`; a built-in category's `label`, and `costNote`; in `/rules/plan` and
  `/settings/plugins/preview`, FamilyFi's names and descriptions of filters, their problems and each change's `kind`. Codes, keys and field names never change, so a
  client decides by those and never by text: `lastRun.failure` on `/sync` is the code for why a sync failed.
- **The clock follows the region.** A time inside a sentence reads 8:00 PM for `en` and `en-US`, 20:00
  for `en-GB` and `de`.
- **Saved errors follow the reader.** FamilyFi saves an error as a key and its values, and writes it out
  for whoever asks, so two people reading the same failed change each get their own language. An error
  saved as a sentence, by a version before this, is shown as it was saved.
- **What passes through unchanged.** UniFi's own words and the system's, such as a network error; names
  a family typed; UniFi's catalog names. Four errors stay English because no client shows them: `error`
  on `Health`, on `UpdateCheck`, and on a category check and its row in `/upstream/checks`.
- **Headers.** Every error, every conditional read above, and the other answers the contract lists them
  on add `Content-Language`, the tag the answer is written in (`de-AT`, or `en`), and name
  `Accept-Language` in `Vary`: FamilyFi sets exactly `Authorization, Cookie, Accept-Language` on a
  conditional read and `Accept-Language` on the rest, and Next.js adds names of its own around them. An answer with no
  sentence to translate can leave both out. The integration tests fail where the contract and the
  server differ. Remote access answers two errors before a request reaches FamilyFi, `not_found` and
  `unavailable`, in English and without the headers.

## Implemented

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/v1/health` | No secrets; includes `version` from `package.json` and an additive cached GitHub update-check snapshot. `update.available` is `null`, never `false`, while checking or after a GitHub failure. With `?gateway=true` it needs a session (an administrator or an `app:full` device; a Watch, an agent or an `app:rulesOnly` device gets 403) and adds `gateway.requests`: the requests this server sent the console in the last five minutes, by endpoint. FamilyFi counts them itself, so asking costs the console nothing; Settings' Gateway tab reads it when it opens. |
| POST | `/api/v1/auth/login` | Browser cookie session only; paired devices join by invite. Administrators only (403 `administrator_account_required` otherwise). Refused through remote access |
| POST | `/api/v1/auth/refresh` | A paired device trades its refresh token for a new one-hour bearer and a new refresh token; reuse of a replaced one ends the sign-in |
| POST | `/api/v1/auth/logout` | CSRF for cookies; bearer for paired devices |
| GET | `/api/v1/auth/session` | Current principal, and the household's `timezone`, which a Watch cannot read from settings |
| GET/POST | `/api/v1/accounts` | Personal adult accounts; recovery `admin` is listed and cannot be created here |
| GET/PUT/DELETE | `/api/v1/accounts/{id}` | The built-in admin cannot be edited or deleted; an adult who stops being an administrator (`isAdmin: false`) is signed out everywhere: their sessions end, every phone, Watch and agent acting as them is removed, and their pending invites are cancelled |
| PUT | `/api/v1/accounts/{id}/password` | Revokes that account's sessions; recovery uses `.env` |
| GET/PUT | `/api/v1/settings/household` | IANA timezone, and `consoleTimezone`, the UniFi console's own (when FamilyFi could read it: the older API's `get/setting/locale`, or, connected with Cloud console ID, the Site Manager host record), which Settings fills the field in with while it differs; `quarantineEnforced` false (a new household's default) keeps quarantine policies on UniFi with `enabled: false`. It is the built-in quarantine rule's switch, and turning it off ends a pause on that rule. `alertsRelay` turns [phone alerts](#phone-alerts) on or off (off by default). `askTimeoutMinutes` (5 to 1440, default 60) and `askWaitMinutes` (0 to 1440, default 30) time a child's [asks](#asking-for-more-time). `area` is the [house's area](#more-than-one-house), `wifiNames` its Wi-Fi names, and `consoleArea` where the UniFi console's map puts it (when FamilyFi could read it); only a browser and the full app receive them. `familyfiComputer` is [the computer FamilyFi runs on](#the-computer-familyfi-runs-on); PUT `familyfiComputer: { mac }` chooses it (null: it isn't a device FamilyFi sees) and `{ noticeSeen: true }` records that Devices' note about it was read. `setup` (a browser and the full app only, never in the demo) lists [Setup's steps](#setup) and where each stands; PUT `skipSetupStep` skips an optional one |
| GET | `/api/v1/connection/identity` | Public household identity for pairing; never returns a credential or UniFi state |
| GET | `/api/v1/connection` | Authenticated endpoint manifest, FamilyFi-to-UniFi status (with `unifi.lastReachedAt`, the last pass that read the gateway, for the Connection page; read when it opens, never polled), the account's last attributed change, and `house`: which house this server is ([more than one house](#more-than-one-house)) |
| GET/POST | `/api/v1/connection/endpoints` | Every saved route with its `kind` (`quick`, `domain`, `own`), and whether Cloudflare Access guards it (`edgeAuth`, `edgeTokenVersion`). POST adds a route the household runs; publish it through `/connection/tunnel` |
| PUT/DELETE | `/api/v1/connection/endpoints/{id}` | Update or remove a route the household runs. A write-only `serviceToken` puts an `own` `cloudflare` route behind Cloudflare Access (a different token replaces it); `edgeAuth: none` turns Access off; any other route is 409 `access_unsupported`. An address on the hostname [Remote access for AI assistants](#mcp-address) uses is 400 `invalid_endpoint`. A duplicate address is 409 `endpoint_exists`; deleting a route while an unclaimed pairing uses it is 409 `endpoint_in_use`; a `quick` or `domain` route is 409 `managed_route`. Deleting the published route turns remote access off. Any update clears the route's reachability evidence |
| POST | `/api/v1/connection/endpoints/{id}/check` | Checks from home whether a route the household runs answers as this FamilyFi: it requests the route's `/api/v1/connection/identity` with the route's own trust and Access token and compares `instanceId`. Stores and returns `reachability`; a `quick` or `domain` route is 409 `managed_route` |
| GET/PUT | `/api/v1/connection/tunnel` | Remote access: publish one route — `off`, `quick`, or `named` with a `hostname` (FamilyFi's Cloudflare tunnel on your domain) or an `endpointId` (a route you run). Every other route is turned off. A published route you run always reports `status: running`; `reachability` says whether it works: `reachedAt`, the last request the remote-access port answered through it (written at most once a minute), and FamilyFi's own last check (`checkedAt`, `result`, `message`), run once on publish and on request. Publishing again clears it. Clients never show such a route as on without that evidence |
| POST | `/api/v1/paired/invites` | Invite a device to join. An administrator invites a phone, tablet or Mac (`clientType: app`; its route, the administrator it signs in as; five minutes) a child's phone (`clientType: me`; its route and `personId`; five minutes), a TV (`clientType: me-tv`; the Things group, the code the TV shows, its check number and its route, or In-home access when it names none), or an agent (`clientType: agent`, `scope`; fifteen minutes, home network only) and gets a single-use `code`. With `?claim=true`, a signed-in paired app invites and claims its Watch, or its own sign-in for Siri and shortcuts (`clientType: app-controls`), in one call, and FamilyFi Me on a child's phone its own Watch (`clientType: me-watch`) |
| GET/PUT | `/api/v1/connection/assistant` | Administrator reads or sets Remote access for AI assistants (Pair Agent): `mode` `off`, `devices` (the devices' published route, the default), `myDomain` (`url`) or `cloudflare` (`url`, `teamDomain`, `aud`), and `reachedAt`, the last MCP call an assistant made from outside. See [MCP address](#mcp-address). 403 `demo_locked` in the demo |
| GET/PUT | `/api/v1/connection/home` | Administrator reads or sets the home network address: where FamilyFi is inside the home (an http or https origin, 400 `invalid_home_url` otherwise; `null` clears it), apart from the route remote access publishes. Both answer `current`, the address this request reached and whether it is `private`, which stands in while none is saved. Agents pair there |
| POST | `/api/v1/connection/pins` | Administrator computes a route's SPKI pin from its live address (TLS handshake only) or a pasted PEM; stores nothing |
| GET/DELETE | `/api/v1/paired/codes/{code}` | Administrator reads the check number of the TV showing a code (`{ check }`, never cached) before inviting it, or cancels the code after a parent's No, and the TV shows a new one |
| GET/DELETE | `/api/v1/paired/invites/{id}` | Administrator reads an invite's status (`pending`, `claimed`, `expired`) or cancels it early |
| POST | `/api/v1/paired/invites/{id}/claim` | Join with the code: every client is signed in at once (bearer and refresh token, never a password or device credential); a phone also gets its route and signed manifest |
| GET | `/api/v1/paired/devices` | Paired devices with each one's `scope`, the account it acts as (`actsAs`) and its parent: all of them for an administrator, itself and what it set up for a paired device; `?clientType=` and `?status=` narrow it; the route each phone paired through (`pairedVia`), the Cloudflare Access token version it last received per route (`edgeTokens`), and active sessions |
| GET/PATCH/DELETE | `/api/v1/paired/devices/{id}` | Read one; an administrator renames it, changes an agent's scope (no other kind changes scope: 400 `invalid_scope`), or chooses [the device on the network it runs on](#a-paired-apps-device-on-the-network) (`networkMac`, or `notThisMac` for one it isn't), and FamilyFi Me on a child's phone tells its own Screen Time permission and what its routine applied (`protection` and `routine` only); an administrator, the device itself or its parent phone revokes it and its sessions. Only an administrator may use `?remove=true` to delete its record |
| PUT/DELETE | `/api/v1/paired/devices/{id}/push` | The app on that device (`app:full`, or FamilyFi Me with `me:askOnly` for `ask.answered` and `routine.changed` alone; its own id only: 403 `own_device_required` for anyone else, a browser included) stores or forgets its push token and alert key; see [Phone alerts](#phone-alerts) |
| GET/PUT | `/api/v1/paired/devices/{id}/alerts` | The same app, the FamilyFi app only (FamilyFi Me turns its kinds off with `DELETE /push`), reads or sets which alert kinds it gets (`{ "kinds": { "device.new": true } }`); 404 `push_not_registered` before it registered |
| DELETE | `/api/v1/paired/devices?status=revoked` | Administrator removes every revoked device's record; active ones are untouched |
| GET/PUT | `/api/v1/settings/unifi` | Masked key; PUT probes then encrypts. Network allowlist: `manageAllNetworks` or `managedNetworkIds`. A key for a different console or site first removes FamilyFi's policies from the old one; if that fails, 409 `previous_gateway_unreachable` saves nothing, and `forgetPrevious: true` switches anyway, leaving those policies there |
| GET | `/api/v1/settings/export` | Administrator, in a browser (a paired device gets 403 `browser_session_required`), downloads the household as `.tar.gz`: `manifest.json`, `config.json` (no secrets) and, where `pg_dump` reaches the database, `database.dump` ([backup and restore](operations.md#backup-and-restore)) |
| POST | `/api/v1/settings/import` | Administrator, in a browser, previews (`?mode=preview`) or applies (`?mode=apply`) an export, sent as the raw body. Apply replaces groups, rules, devices, accounts, DNS categories and settings and returns a `change`; keys saved here are kept. An export that names a content filtering plugin switches to it, as `PUT /settings/plugins` does. 400 `invalid_export`, 409 `export_too_new`, `sync_running` or `plugin_conflict`, 413 `export_too_large` |
| GET/PUT | `/api/v1/settings/plugins` | The content filtering plugin in use (`plugin`: `unifi` until the household chooses another, or `cybersecure`) and `detected.cybersecure`, whether the gateway shows CyberSecure (null when FamilyFi can't tell); `ETag`. PUT `{ "plugin" }` switches it, handing the gateway's records to the other plugin, which edits the same policies in place at the next sync, and returns `{ plugin, change }` (`change` null when it was already in use). Same callers as `PUT /settings/household`. 400 `invalid_request`, 409 `plugin_conflict` when FamilyFi already has records for that plugin, 409 `sync_running` while a sync pass holds the gateway, 403 `demo_locked` in the demo. API 3.0.0 |
| POST | `/api/v1/settings/plugins/preview` | `{ "plugin" }`: what switching would do to each filter rule, writing nothing: `rules`, each with `ruleId`, `notOffered` (selections that plugin doesn't offer, kept on the rule and not filtered), `problems` and the `entries` it would create, change or remove on the gateway. Same callers as `PUT /settings/plugins`. API 3.0.0 |
| GET | `/api/v1/settings/update` | Administrator, or Home Assistant, reads whether the Watchtower updater is set up, the automatic schedule, its next run and the last install (`requested`, `succeeded`, `failed`, `skipped`, `unchanged`). Unless an install is under way, a read with a release check over five minutes old checks GitHub again first, so `GET /api/v1/health` then offers a release published or promoted since |
| POST | `/api/v1/settings/update/check` | Administrator's **Check now**: asks GitHub and the image registry again whatever the last check's age, and answers `{ update }`, as `GET /api/v1/health` reports it from then on. A check under fifteen seconds old is answered without asking again |
| PUT | `/api/v1/settings/update/schedule` | Administrator sets automatic installs: `enabled`, `days` (at least one, even while off) and a household-local `time`; Sunday at midnight by default. Stored as cron, `minute hour * * days` |
| POST | `/api/v1/settings/update/install` | Administrator, or Home Assistant (its Install), installs the newer release now through Watchtower; 202 with the run. 409 `updater_not_configured` (Watchtower does not answer to FamilyFi's token), `no_update_available` or `update_in_progress`; 502 `updater_unreachable` when Watchtower answered but failed the request |
| POST | `/api/v1/settings/unifi/test` | Probe without saving; returns site networks (id, name, vlanId). A failure, here or on PUT, is 400 `unifi_invalid` in a parent's words with a `link` to the user guide; a console with several sites and no `siteId` (or one it doesn't have) adds `sites` (id, name) to choose from. The console's version only explains a failure: one older than UniFi Network 10.4.57 (`MIN_UNIFI_NETWORK_VERSION`) is told to update |
| GET/POST | `/api/v1/groups` | Family/Things. `GET` with `?include=status` (and `GET /groups/{id}?include=status`) adds each group's `status`, its card as FamilyFi draws it (`groupCardStatus`, `src/lib/group-card-status.ts`): `badge`, `line`, `change`, `blocked` (the Blocked switch: on exactly while `badge` is `blocked`, a Block button default blocking included; [group states](group-states.md#what-blocked-means)) and, while `blocked` is false, `block.run` (`block`, `resume`, or `resumeRule` with `ruleId`), what turning the switch on sends. Also `internet`, whether all internet is off (paused or an internet rule's window, never the Block button default), and `rules`: each category, app or website rule covering the group by its own name, with `blocking` now and, while it blocks, `until`. For a client that does not draw cards from FamilyFi's own code, such as [Home Assistant](home-assistant.md); a child's phone never gets it |
| GET/PUT/DELETE | `/api/v1/groups/{id}` | PUT sets `blockButtonRuleId`, the group's Block button default (one of its own category, app or website rules, or null for all internet; 400 `invalid_block_button_rule` otherwise). It must block categories alone, apps alone or websites alone. The card lifts and puts back that rule with the group's `unblock` and `resume` and its `ruleId`; what the card does is [Group states](group-states.md). Delete quarantines member devices |
| POST | `/api/v1/groups/{id}/asks` | FamilyFi Me on a child's phone asks, on its own group or a shared Thing, to be unblocked or for minutes in a rule's window; see [Asking for more time](#asking-for-more-time) |
| POST | `/api/v1/groups/{id}/asks/{askId}/answer` | A parent's answer to the group's waiting ask: `{ "answer": "yes" }`, with an optional `until` (a time or null), or `{ "answer": "no" }`, Not now; see [Asking for more time](#asking-for-more-time) |
| POST | `/api/v1/groups/{id}/block` | Blocks all the group's internet: `until`, a time, or none (or null) until resumed. Replaces a block it had. See [Blocking and pausing](#blocking-and-pausing) for what these four verbs share |
| POST | `/api/v1/groups/{id}/unblock` | Lifts whatever blocks the group now, for it alone and of any kind but an always-on category, app or website rule, which it leaves on unless it is the group's Block button default: its own block ends, and each rule blocking it is lifted for the group until its active windows end, or every rule it has until `until` (null: until resumed). Only rules that name the group are lifted; a rule for whole networks is paused for everyone from its rule. 409 `not_blocked` when nothing in the group is blocked and, given `until`, it has no rule to lift either; a block only one device has counts as one to unblock. With `ruleId`, lifts that rule alone, with no `until` until its active windows end (an always-on rule: until resumed): 409 `not_in_window` when it isn't blocking now, `rule_off` when it is off, 404 when the group does not have it |
| POST | `/api/v1/groups/{id}/resume` | Ends one thing: the group's block (`of: block`), its unblock (`of: unblock`, every rule it lifted and a break in its block), or one rule's lift, however it was lifted (`ruleId`). With nothing to end, nothing changes and it answers 200 |
| POST | `/api/v1/groups/{id}/extend` | Adds `minutes` to one of the same three. An unblock's timed lifts all get the same new end, the latest plus `minutes`. 409 `not_paused` (no block), `not_unblocked` (no unblock or lift; a break alone counts as none), `indefinite` (it has no end), `rule_off`, or `pause_changed` when it changed while it was being extended |
| GET | `/api/v1/groups/{id}/screen-time` | A child's Screen Time profiles (Apple devices) in name order, and their always-allowed apps: `{ profiles: [{ id, name, mode, counts, ruleIds, settings }], alwaysAllowed }`. A profile is a parent's pick of apps, on while a rule it follows is on for the child. `settings` (`RoutineSettings`, always sent, `{}` when nothing) is what else changes on the child's device while the profile is on: `denyAppInstallation`, `denyMultiplayerGaming`, `denyAddingFriends` and `denySiri`, each `true` or absent, and `webFilter`, `{ kind: "adult" }` or `{ kind: "only", domains }` (1 to 50 websites, sorted), absent for none. Apple's pick is one value only its devices read, stored as it came beside its `counts`; `?include=selection` adds it, for Apple's app picker in the FamilyFi app and for FamilyFi Me. Family groups only (404). FamilyFi Me on a phone or tablet reads its own group's; its Watch and a TV get 403 |
| POST | `/api/v1/groups/{id}/screen-time/profiles` | Add a profile: `{ name, mode, ruleIds?, settings? }`, with its first pick when there is one (`selection` with `counts`; 413 `pick_too_large`), answering 201 `{ id }`. Nothing reaches the gateway, so no `change`. A rule follows one profile for a child: naming it moves it. 400 `rule_not_on_group`, 409 `profile_limit` |
| PATCH/DELETE | `/api/v1/groups/{id}/screen-time/profiles/{profileId}` | PATCH any of `name`, `mode`, `ruleIds` (the whole list), the pick, `selection` with `counts` (413 `pick_too_large`), and `settings`, which replaces the saved ones whole: a setting left out is off. A web filter's websites are normalised as a website rule's are and de-duplicated before the cap of 50; 400 `invalid_domains` for one that is not a website, none with `only`, or more than 50. Both answer 204 with no body |
| PUT/DELETE | `/api/v1/groups/{id}/screen-time/always-allowed` | The one pick of apps that stay on whenever FamilyFi turns apps off on the child's device: `{ selection, counts }`. Both answer 204 with no body |
| GET/PUT/DELETE | `/api/v1/groups/{id}/resolver` | GET shows a group's effective source and discovered networks; PUT/DELETE set or remove its DoH override and invalidate affected verdicts |
| GET/POST | `/api/v1/rules` | Household rules: `kind` (`internet` or `filter`; `domain` for the built-in Lock DNS and Block countries rules, never sent to make one), `groupIds` or managed `networkIds`, `mode` and named `windows`. Every rule that isn't all internet or built in is a filter rule: it asks the filter plugin for what `filterValues` holds, by the plugin's item ids (`DPI_CATEGORY_<id>`, `DPI_APP_<id>`, `BLOCKED_WEBSITES`, and the plugin's switches). `policyNames` is what UniFi's policy table shows. `?groupId` narrows the list. The list leads with the built-in quarantine rule (id `quarantine`, `builtIn: "quarantine"`, no `groupIds`): its `enabled` is `quarantineEnforced`, its policies the quarantine policies; it is switched, paused, extended and resumed, never edited or deleted (409 `rule_built_in`). A Watch, an app's controls, an agent or Home Assistant may pause it but not switch it. The built-in Lock DNS rule (id `dns`, `builtIn: "dns"`) follows: it blocks other DNS servers and known encrypted DNS services for its `groupIds` or whole `networkIds`, always while on, leaving the DNS servers the household's networks hand out and the resolvers set in FamilyFi reachable. Only `enabled`, what it applies to and `blockPrivateRelay` change: `scope` with `groupIds` or managed `networkIds`, checked as for any rule, and a patch naming only one of the lists takes that scope; `blockPrivateRelay` (experimental) adds a fifth policy blocking Apple's relay names, so iPhones turn iCloud Private Relay off for the network; `openDns` lists the DNS it left open at its last sync, by where each comes from; switched on with no group, and none named in the same request, it covers every family group; it is paused like any rule and cannot be deleted. Next comes Block countries (id `countries`, `builtIn: "countries"`): one always-on policy with UniFi's region filter that stops its groups' devices, or everything on its networks, reaching servers in `countries` (ISO codes). PATCH takes only its `enabled`, what it applies to (as Lock DNS) and `countries`; switched on with no groups it covers every group, and a new group joins while it covers every group. It is never deleted. Every other rule keeps the `scope` it was made with |
| POST | `/api/v1/rules/plan` | What saving a filter rule will set up, without saving it: the filter plugin's `offer` with the draft's selections as each item's `value`, the `problems` with them, and the `entries` the plugin would create, change or remove for it. The offer holds the plugin's fixed items, every item the draft has on, and up to 30 of its apps and other categories whose name contains `search`. `scope` and `networkIds` say what a draft on networks covers. `notOffered`, present only when it has any, lists selections the rule keeps from another plugin that this one doesn't offer: kept, not filtered. Same callers as `POST /api/v1/rules` |
| GET/PATCH/DELETE | `/api/v1/rules/{id}` | PATCH changes anything but `kind`, and `scope` only on Lock DNS and Block countries; `windows` replaces the list, and a window sent with its `id` keeps its UniFi policy. DELETE removes the rule's recorded policies |
| POST | `/api/v1/rules/{id}/enable` | Switches the rule on or off: `{ "enabled": true }` or `false`. Off, its policies stay, disabled, and any pause on it ends |
| POST | `/api/v1/rules/{id}/pause` | Suspends the rule for every group it covers until `until` (none or null: until resumed) by disabling its policies. Records who paused it and replaces an earlier pause. 400 for an `until` in the past; 409 `rule_off` when the rule is off |
| POST | `/api/v1/rules/{id}/resume` | Ends the pause; with none, nothing changes and it answers 200 |
| POST | `/api/v1/rules/{id}/extend` | Adds `minutes` to a timed pause. 409 `not_paused`, `indefinite`, `rule_off`, or `pause_changed` when the pause changed while it was being extended |
| GET | `/api/v1/devices` | `?assignment=assigned` or `quarantined`. `runsFamilyFi: true` marks [the computer FamilyFi runs on](#the-computer-familyfi-runs-on), and `pairedApp` [the paired app a device runs](#a-paired-apps-device-on-the-network); each left out for every other device. `hostname` is the name UniFi reports; `name`, left out until one is given, is the name an administrator gave the device in FamilyFi, which clients show in its place; `firstSeenAt` is when FamilyFi first saw it, which Unassigned sorts by, newest first |
| GET/PATCH/DELETE | `/api/v1/devices/{mac}` | GET includes `unresolved` when zone is unknown; PATCH `{ "name": "…" }` names the device in FamilyFi (64 characters at most; empty or `null` goes back to UniFi's name), which never reaches UniFi, so it answers with no `change`; DELETE removes the record and assignment, then sync rediscovers a still-present in-scope device as quarantined |
| PUT | `/api/v1/devices/{mac}/assignment` | `{ "groupId": "…" }` or `null` for quarantine. The computer FamilyFi runs on stays out of groups: 409 `familyfi_computer`. A device running a person's paired app leaves their group only with `"override": true`, which only an administrator sends (403 `administrator_required`): 409 `paired_device_locked`. A device that leaves its group loses its `overrides`, and a child's ask about it [closes or follows the group](#asking-for-more-time). Clients put several devices in one group with one call each; the sync pass that follows applies them together |
| POST | `/api/v1/devices/{mac}/block` | Blocks all of one device's internet until `until`, which it requires: only a group can be blocked or unblocked with no end. Clears the device's other lifts first. For all four device verbs: 409 `no_group` for a device in no group, `familyfi_computer` for the computer FamilyFi runs on |
| POST | `/api/v1/devices/{mac}/unblock` | The group's unblock for one device, leaving its group as it is: ends the device's own block and lifts for it what the group's Unblock would, and the group's block too, each until it ends as it is now, or everything until `until`. Whatever the device is already unblocked from keeps its own end; when only its own block was blocking it and no time is given, it just ends that. With `ruleId`, lifts that rule alone. 409 `indefinite`, with nothing changed, when any of what it would lift has no end and no `until` is given; `not_blocked`, `not_in_window` and `rule_off` as the group's. 404 for a rule its group does not have, and for Lock DNS, Block countries, quarantine and rules for whole networks, which no single device is left out of |
| POST | `/api/v1/devices/{mac}/resume`, `/extend` | As the group's, on the device's own block, unblock or one rule's lift. What a device does apart from its group is its `overrides`, left out when there is nothing, and cleared by an action on its group: `ruleId` (or `internet` for its block of all internet), `kind` (`allow` from its unblock, `pause` for one rule, `block` for its own block), `until` and `by` |
| GET | `/api/v1/sync` | Revision, last run, app-owned policy counts, recent changes (each with `actor`, who asked: the adult and the paired device they used; never served to an agent), and `checkupProblems` for the Checkup badge (a newer FamilyFi release counts as one) |
| POST | `/api/v1/sync/retry` | Enqueue another run |
| GET | `/api/v1/changes/{id}` | Per-action status, with `actor` as on `/sync` |
| GET | `/api/v1/checkup` | The network checkup's last findings (problems, then notes that may be on purpose), each with a `message` (see [Values that grow](#values-that-grow)), and the checks that passed. Sync runs it at most hourly from what it already read plus the Wi-Fi networks and firewall policies; it only reads the gateway. The `home_port` problem comes from FamilyFi connecting to its own home port at the home route's host on each run, and only a refused connection counts (not inside the Home Assistant app, which publishes its ports itself). The `gateway_drift` note (a FamilyFi rule changed in UniFi, which sync changes back) is updated after every sync pass; while changing it back fails, `POST /api/v1/sync/retry` tries again. The `update_available` problem (a newer FamilyFi release) comes from the hourly release check instead: reading this or `GET /api/v1/sync` records it when the check's answer changed, so it can show before the first run, and dismissing it lasts until a newer release |
| POST | `/api/v1/checkup/run` | Check now; 409 `unifi_not_configured` before UniFi is set up |
| PATCH | `/api/v1/checkup/findings/{id}` | `{ "dismissed": true }` dismisses a problem or marks a note intended whenever it is about what was dismissed, even after it changed or went in between; a finding that lists devices, networks, policies or Wi-Fi networks holds while it lists nothing new (a device asleep or gone is no change; a new one, or a Sonos speaker moved between cable and Wi-Fi, is); `false` shows it again |
| POST | `/api/v1/checkup/leftover-policies/remove` | Administrators only. `{ "policyIds": [...] }` removes leftover policies (`leftover_policies`: firewall and content filtering policies named with FamilyFi's prefix, claimed by no FamilyFi record) the administrator ticked and confirmed. Each is checked against the gateway again first; one that is gone, renamed or now FamilyFi's is in `skipped`, never deleted. One the gateway refuses to delete is in `failed`. Returns `{ checkup, removed, skipped, failed }`. 403 `demo_locked` in the demo; 409 `sync_running` while a sync pass holds the gateway |
| GET/POST | `/api/v1/upstream/categories` | Domain-list categories with their domains and last verdict, including each check's per-domain results, and on a category a rule can block each domain's `block` (`gateway`, `on` or `off`). **No `change` object** — see below |
| GET/PATCH/DELETE | `/api/v1/upstream/categories/{id}` | `domains` is the whole *active* list and replaces what is stored. A built-in category cannot be renamed or deleted. `blockedWebsites` is every domain whose Block switch is on, replaced the same way, only on a category a rule can block (409 `category_not_blockable` otherwise); each must be one of the category's domains after the save and not one the gateway's category already has (400 `invalid_domain`). A save that changes which domains are on answers with a `change` |
| POST | `/api/v1/upstream/categories/{id}/check` | Check one category now; 200 even when the resolver was unreachable |
| GET | `/api/v1/upstream/checks` | Latest verdict per category, including source and per-network results; results older than seven days are omitted |
| POST | `/api/v1/upstream/checks/run` | Sweep every category with checking on |
| GET/PUT/DELETE | `/api/v1/upstream/resolver` | Effective household source (`dhcp`, `doh`, or `unknown`), discovered servers, optional DoH override, and check schedule. New households default to Sunday at midnight; existing schedules remain. Turning checking off clears previous verdicts. Removing DoH resumes DHCP discovery |

Both device GET responses include `presence`, `connectedAt`, `connectionType`, `accessPointName`, and `manufacturer`. `GET /devices/{mac}` also has `presenceCheckedAt` (the household's last pass, which checked every device) and `lastSeenAt` (set when the device goes offline, to the last pass that found it online; it can be null, and is stale while the device is online again); `GET /devices` leaves both out, so its body changes only when a device does (#643). Presence is `online`, `offline`, `stale_online`, `stale_offline`, or `unknown`; the last-known forms mean the successful client observation is over 90 seconds old. A failed UniFi read does not mark devices offline. Manufacturer is the public IEEE MAC registrant recorded at the last sync, not a verified hardware model; it is null for private or unlisted addresses and until a sync next sees the device connected. Connection fields can be null when unavailable or offline.

The `upstream` resource returns the `change` envelope only when a category save changes
which of its domains have their Block switch on, which every rule blocking that category blocks too. Everything else
there is reporting only and never produces a UniFi policy, so there is nothing to reconcile —
returning a `change` would create a `ChangeResult` that stays `pending` until an unrelated
sync runs, and never settles at all while UniFi is unconfigured.

Settings is in the web app: UniFi key replacement, managed VLANs, timezone (Gateway card), family roles, and adult logins.

### Blocking and pausing

A group and a device are blocked and unblocked; a rule is paused and resumed. The words mean the same wherever they are used:

| Verb | On a group or a device | On a rule |
| --- | --- | --- |
| `block` | Turns off all its internet | |
| `unblock` | Lifts whatever blocks it, or with `ruleId` that rule alone, for it alone | |
| `pause` | | Stops the rule blocking, for every group it covers |
| `resume` | Ends its block, its unblock or one rule's lift, named by `of` or `ruleId` | Ends its pause |
| `extend` | Adds `minutes` to one of the same three | Adds `minutes` to its pause |
| `enable` | | Switches it on or off |

- Bodies are strict: a field the verb doesn't know, or both or neither of `of` and `ruleId`, is 400 `invalid_request`, never ignored. A body may be left out where every field in it is optional.
- A group's verb answers `{ group, rules, change }`, `rules` being the ones it lifted or put back (`[]` when none); a device's `{ device, change }`; a rule's `{ rule, change }`.
- Every verb on a group also clears all the `overrides` its devices have, even when the group's own state did not change. A refused request clears nothing, and neither does a rule's own verb.
- An unblock leaves out Lock DNS and Block countries, which protect a group and never block it; `ruleId` can name them on a group.
- A client that can meet a server older than 3.0.0 checks `apiVersion` before it sends `unblock` with a `ruleId`: an older server ignores the field and unblocks the whole group.
- What the lifts do on the gateway is in [Group states, 3.7](group-states.md#37-what-each-request-does-on-the-gateway).

### The computer FamilyFi runs on

FamilyFi's own sync, remote access, phone alerts and updates go through the computer it runs on, so
it never blocks that computer: no quarantine or rule policy names its MAC address, and no group holds
it. Devices marks it `runsFamilyFi` and household settings' `familyfiComputer` say how FamilyFi knows
it, the first of these that applies:

- `chosen`: an administrator chose it on Devices (PUT `familyfiComputer: { mac }`), or said it isn't a
  device FamilyFi sees (`mac: null`). Nothing found later replaces a choice.
- `install`: `FAMILYFI_HOST_MAC`, which the install step records from the computer's network card
  ([setup](setup.md#the-app)).
- `address`: one device, and only one, holds the IP address FamilyFi is opened at: the home network
  address, or the host an administrator's browser used at home (never a paired device's request, or
  one through the tunnel). Kept once found.

Found rather than chosen, it leaves the group it was in, and `familyfiComputer.notice` names that
group until Devices' note is read. A rule on a whole network can't leave one device out, so it still
covers this computer; Checkup's `familyfi_computer` note names each such rule.

Behind a reverse proxy on another computer, the address FamilyFi is opened at is the proxy's, so
`address` finds the proxy; set `FAMILYFI_HOST_MAC`, or choose the computer on Devices. A household
export doesn't carry the computer or its choice, since a new install may run elsewhere; importing
one never puts the computer FamilyFi knows back in a group.

## Companion connection and HTTPS

The household administrator owns connection routes. Each route is a HTTPS origin with a
transport label (`lan` for any home-network address — direct, over a VPN, or behind a reverse
proxy — `tailscale`, or `cloudflare`) and a `kind` saying who runs it: FamilyFi's `quick` tunnel,
FamilyFi's `domain` tunnel on the household's Cloudflare domain, or the household's `own`. Phones
see both as labels only. FamilyFi stores two credentials for a tunnel provider, both encrypted: the
`domain` route's tunnel credential, which is never served, and an `own` Cloudflare route's Access
service token, which is served only to phones (below).


### A paired app's device on the network

FamilyFi ties the FamilyFi app, either Watch, FamilyFi Me on a phone or a TV, and Home Assistant to the
device on the network they run on (`src/server/paired-network.ts`), so a child's rules reach the phone
FamilyFi Me runs on, and a Things group's rules and asks the TV that asks for it. It sees the device when the app claims its code, renews its sign-in, or, every quarter of an hour it
is heard from, calls from the home network: straight to FamilyFi, or at the home port, whose gateway passes on
the address that connected (`x-familyfi-home`). Through a tunnel the address is the internet's, so
nothing is seen. Inside the Home Assistant app, Home Assistant calls from that app's internal network,
which no device holds: when no device has the address, it is the computer FamilyFi runs on. So is a
Home Assistant elsewhere that calls from that computer itself (loopback) or from a container network on
it, such as Docker's bridge (one of FamilyFi's own networks on which no device FamilyFi sees has an
address), when it connects to FamilyFi directly: a proxy forwarding for another computer is never
taken for it. Where the container network hides where a call came from (rootless Docker, Docker
Desktop) or a VPN on that computer, a Home Assistant elsewhere can be taken for it too; Home Assistant
is never put in a group, and an administrator can choose its device instead. The one device holding that address is recorded as `networkMac` (`seen`); an
administrator can choose it instead with `PATCH /api/v1/paired/devices/{id}` `networkMac`
(`chosen`, never replaced; `null` says it runs on no device FamilyFi sees, and FamilyFi stops looking
until an administrator chooses one), or say a device isn't it with `notThisMac`. Only an IPv4
address matches, since UniFi records devices by theirs. Agents and the app's controls
are never tied to a device.

A device seen or chosen for FamilyFi Me (its group, or a TV's Things group), or for an administrator's app whose account is a
family member, goes into that group when it is in none; a device already in another group stays, and
for FamilyFi Me on a phone Checkup's `me_phone_network` says so. While FamilyFi Me is matched to no device, that finding links Devices with `?me=<paired device>`, where an administrator chooses it (`networkMac`). Devices marks each such device `pairedApp`. While it is in its
person's group, `PUT /api/v1/devices/{mac}/assignment` moving it elsewhere answers 409
`paired_device_locked` unless the body says `"override": true`, and FamilyFi never puts it back on its own: it adopts a device only when it first matches it. A household import puts back in its person's group each device that was locked there before, whatever the export says, and leaves the rest as the export has them. A Watch near its phone calls through it, so a Watch never takes a device a phone's app runs on. Only an administrator sends `override`; an agent or Home Assistant gets 403 `administrator_required`. When several apps run on one device, one paired for a person names it and keeps its lock. Home Assistant is never anyone's. Revoking the app ends the lock.

### Cloudflare Access service tokens

An `own` route with transport `cloudflare` may sit behind Cloudflare Access. Phones then send
`CF-Access-Client-Id` and `CF-Access-Client-Secret` to that route's origin — and to no other
route. The token reaches a phone three ways, and no other:

- the pairing code's `access` (`clientId`, `clientSecret`), so a phone can reach the protected
  route to pair;
- the claim response's signed manifest; and
- the signed manifest in `GET /api/v1/connection` for a paired device's bearer session.

Every route says whether Access guards it (`edgeAuth`: `none` or `serviceToken`) and the current
token's `edgeTokenVersion`, but never the token. A paired device's signed payload adds
`edgeCredentials`: `[{ endpointId, version, clientId, clientSecret }]` for each enabled protected
route; a browser session's manifest never carries it. Each time a device is handed a token, its
version is recorded, and `GET /api/v1/paired/devices` reports it as `edgeTokens`, so Pair Device
can show who still holds an old one after a replacement. `version` rises each time the
operator replaces the token; a phone replaces what it holds whenever a verified manifest carries a
higher one. The phone gateway strips both headers before a request reaches the app.

Cloudflare refuses a request without a valid token before it reaches FamilyFi: a **401** (with the
Access application's "401 Response for Service Auth policies" on, as the operator guide
asks), a **403**, or — if the application also has identity policies — a **302** to
`<team>.cloudflareaccess.com`. None carries FamilyFi's JSON error body. A phone treats any of them
as that route being unavailable and fails over; it never signs out over one. A phone that missed a
replacement entirely is turned away until it is paired again.

Remote access publishes one route at a time: `PUT /api/v1/connection/tunnel` turns the chosen route
on and every other route off, so the signed manifest carries that route (or none while off). Once
In-home access has an address, the manifest also carries the **home route**: an `own` `lan` `pinned`
route at `https://<In-home access host>:7003` (`FAMILYFI_HOME_PORT`), FamilyFi's phone-only gateway
with a self-signed certificate that never expires. `GET /connection/tunnel` names it as
`homeEndpointId`. Remote access leaves it on, the endpoint writes refuse it (409 `managed_route`),
and phones pair over it while nothing else is published. Like any route, it is marked as
coming through a tunnel.

### Finding a household that moved

From API 2.2.2, every signed payload carries `sequence` (when it was signed, in milliseconds;
larger for every newer manifest) and `issuedAt`. While the household publishes to the lookup service
(`routeLookup` in `/settings/household`, on by default), it also carries `lookup`, an HTTPS address
such as `https://tunnel.getfamilyfi.com/v1/h/<lookupId>`. The lookup id is 128 random bits, unrelated
to the instance id or key fingerprint, which `/connection/identity` serves to anyone.

FamilyFi publishes there (`src/server/lookup.ts`) when the published route changes and once a day:

```
PUT /v1/h/<lookupId>
X-FamilyFi-Timestamp: 2026-12-01T18:04:11.000Z
X-FamilyFi-Signature: <Ed25519, household key, over "PUT\n/v1/h/<lookupId>\n<timestamp>\n<base64url SHA-256 of body>">
{ "instanceId": "ff_…", "publicKey": { "kty": "OKP", "crv": "Ed25519", "x": "…" }, "sequence": 1764612251000,
  "manifest": { "signedPayload": "<base64url>", "signature": "<base64url>" } }
```

The published manifest is the anonymous one, without home-network routes or `edgeCredentials`. It carries the route Remote access publishes, a My domain route (`transport: lan`) too, unless its address is private (a home-network IP or a `.local` or `.home.arpa` name); the home route and other `lan` routes stay home. A phone verifies it with `edgeCredentials` absent and keeps the Access tokens it holds.
Turning `routeLookup` off sends a `DELETE` signed the same way over an empty body, and forgets the
lookup id. Turning it on again makes a new one. The service binds each id to the first key that
publishes under it, and refuses a sequence no larger than the one it holds. Its side is in the
getfamilyfi.com repository, `lookup/`.

A phone that reaches none of its routes for a request that may move between routes (a read, or
a sign-in or sign-out; never a refresh, which must be retried within seconds) asks `GET <lookup>`, with no bearer and no Access token, at most
once a minute (`lookupRoutes` in `src/lib/companion-pairing.ts`). The answer is
`{ manifest: { signedPayload, signature } }`. The phone keeps it only if the key saved at pairing
signed it, it names the same `instanceId`, and its `sequence` is larger than the one the phone holds.
It keeps its own home-network routes and Access tokens beside the new routes, then tries the request
once more. A phone always keeps the largest `sequence` it has verified, from a refresh or a lookup,
so the lookup service can't hand it back a list the household has since replaced.

`system` routes use ordinary iOS hostname and certificate-chain validation. Use them for a
valid LAN certificate, VPN, public reverse proxy, Tailscale Serve, or Cloudflare. A `pinned`
route is limited to `lan` and carries an SHA-256 SPKI pin in the pairing code; a phone
rejects every other public key. FamilyFi does not distribute a household CA.

A phone tries the enabled routes in manifest order (`src/lib/companion-request.ts`
`orderRoutes`), except that on cellular a `lan` route goes last, since it answers there only over
a VPN. It starts at the route that last answered on the network it is on (Wi-Fi networks told apart
by subnet where the platform reports one), kept between launches. On Wi-Fi, while a route that is
not `lan` answers there, a read tries the `lan` routes first once every 15 minutes (`LAN_RETRY_MS`),
so a phone that first reached home over Cloudflare moves to the home route once it can, and FamilyFi
sees which device it is. A read gives a `lan` route
`LAN_CONNECT_TIMEOUT_MS` to connect when another route could answer instead; a household write
keeps the whole timeout, since it never moves to another route. The one write that does move on is
a device revoking itself when it unpairs (`DELETE /paired/devices/{its id}`), which starts at the
route that last answered: a second arrival is refused (401, or 404) and changes nothing, and a
phone unpaired away from home would otherwise stop at its home route and stay paired.

Administrators do all of this from **Pairing → Pair Device** in the web app. Administrator reads need only the session; writes also need the CSRF header.

### More than one house

A family with two homes runs a FamilyFi in each, and its phones, Watches and FamilyFi Me pair with
both. To tell which house a device is at, each server describes itself: `GET /api/v1/connection`
answers `house` with the household `timezone`, its `area` (a circle, `latitude`, `longitude` and
`radiusMeters` from 100 to 5000, or null until an administrator sets one with
`PUT /api/v1/settings/household`), its `wifiNames` (the enabled Wi-Fi networks the last network
checkup read from UniFi, empty until it has), `subnets` (its networks' IPv4 ranges, which Checkup also reads), and `homeUrl`, its [In-home access](#agents) address
or null. A device's own location never leaves it. `GET /api/v1/connection` serves an
administrator's devices and FamilyFi Me, never an agent, and `GET /settings/household` returns `area`,
`wifiNames` and `consoleArea` only to a browser and the full app. A household export carries the area.

`consoleArea` is where the UniFi console's map ("Edit Location on Map") puts the site, which House area
offers as a starting point until an area is saved. The official Network API has no location, so each
Checkup reads it best effort, read only: first from the console's older API (`GET
/proxy/network/api/stat/sites`, `location_lat` and `location_lng`, with the same key), then, when
FamilyFi is connected with Cloud console ID (a Site Manager API key and console ID), from Ubiquiti's Site Manager API (`GET
https://api.ui.com/v1/hosts/{consoleId}`, `data.reportedState.location` `{lat, long, radius}`). Current
consoles (UniFi OS 6, Network 11.1) keep the map in UniFi OS's own settings and leave the older API's
site list without a place, so with a local key it is usually left out and the area is typed in; House
area says Cloud console ID fills it in. Its size is the console's accuracy or radius when that lies within
100 to 5000 m, else 200.

A device keeps one pairing per house (`src/lib/companion-houses.ts`): the first house keeps the
single-house keys, so an existing pairing carries over, and the first house paired is the main one
until it is removed. `detectHouse` (`src/lib/house-detect.ts`) picks the house the device is at with one waterfall, where
each step names one house or passes to the next: inside one house's `area`; on a Wi-Fi name only one
house lists; on a Wi-Fi or wired network wholly inside only one house's `subnets` (the device's own network's subnet,
which needs no permission, so a phone on a home VLAN matches though FamilyFi sits on a server VLAN,
and houses joined by a VPN, which must use different ranges, stay apart; a network broader than a range never matches it); else the house shown now
(the app) or the main house (FamilyFi Me). The one override is a house chosen by hand, which the app
keeps until the device changes networks. `createHouseDetector` (`src/lib/house-detector.ts`) gathers
those signals by asking each house for `GET /connection` and keeps nothing between checks (FamilyFi Me keeps
what each house said, through `onDescribed`, for location wakes in the background). A house that
can't be reached, runs a server before API 2.2.0, or has no names or ranges read yet can't be
compared, so the Wi-Fi name and network steps pass while any house is like that. The device's location, Wi-Fi name and subnet
never leave it: they go only into `detectHouse`.

### Phone alerts

FamilyFi can tell administrators' phones when devices join a managed network and wait in
Unassigned (`device.new`), when no sync pass has reached the gateway for 10 minutes (`sync.down`),
when one does again (`sync.up`, only to phones told `sync.down`), and when a child asks for more
time in FamilyFi Me (`ask.new`, made by the child's request rather than a sync pass), when a
child's phone says its Screen Time permission is no longer on (`me.protection`, made by that phone's
request), when a child's phone has not reached FamilyFi for a day (`me.quiet`, once, by the sync
pass's sweep, until the phone is heard from again) and when a child's phone reports a rule Screen
Time refused to start (`me.routine`, made by that phone's routine report: one alert for each
report that refuses a rule its last report did not list, however many it refused; a rule deleted since, which the
child's Screen Time card doesn't list, tells no one). A change not yet on the phone is only a line on the child's
Screen Time card, never an alert. Since API 2.2.1 it also tells them when someone
changes one of FamilyFi's rules in the UniFi console (`gateway.changed`, as a sync pass finds it), when
Checkup finds new problems (`checkup.problem`, never on a household's first checkup), when a newer
FamilyFi is ready to install (`update.ready`, once a release, even on a new install: it is news a household can act on) and when FamilyFi installed the update it was asked to
(`update.installed`, never inside the Home Assistant app's own updates, which FamilyFi does not ask
for). `gateway.changed` and `update.ready` are told when their finding appears or changes what it is
about (another change in UniFi, a newer release still), unless it is dismissed and about what was dismissed; `checkup.problem` only for problems the last checkup did not find, so a problem that
grows or shrinks, or a leftover policy removed, is not told again. `gateway.changed` and
`checkup.problem` reach a phone at most four times an hour each. FamilyFi Me on a child's phone hears
two kinds, through its own app's push topic: since API 2.2.1, a parent's answer to its ask (`ask.answered`, yes or Not now, told once,
naming the parent unless the recovery account answered, and for a yes what it gave (since 3.0.0: the rule, a shared
Thing's name and when it ends), never for a yes whose write failed), sent to
the phone that asked; and a change to its Screen Time routine (`routine.changed`), sent by the sync
pass's sweep to each FamilyFi Me phone that registered for it, which it does only with its main house,
when its child's routine pattern (`src/lib/routine-pattern.ts`), with what the phone's own device does apart from its group
laid over it, differs from the one last sent it, less
overrides that have since ended. Its data is `overrides`, the pauses and lifts now; `profiles`, a
short opaque version of the profiles and the always-allowed pick, always present; and `routines`,
left out when the sealed push would be too large; picks never ride it, and the phone reads them. The
phone stores the `profiles` version of the profiles it last read; when a push's differs, it treats the
routine as pending, as when `routines` is left out (its `appliedAt` keeps its previous value), re-reads
`GET /groups/{id}/screen-time?include=selection` when it next opens or wakes, and then stores the
version that was pending when the read began, so a newer push that arrives during the read still differs and reads again. A change to a profile alone, or to the always-allowed pick, reaches the phone this way. It
goes to the relay with `passive: true` and `collapse: "routine"`, so it makes no sound and a newer one
replaces an older one still waiting; its envelope keeps its own `i`. Kinds are listed once in
`src/lib/alert-kinds.ts`. Reminders that a block or unblock is ending are scheduled on the phone
and never sent by the server.

- An administrator turns alerts on with `alertsRelay` on `PUT /settings/household`; it is off by
  default and in every new household. While it is off, and always in demo mode, nothing is sent. Turning it off
  also forgets what each child's phone was last sent of its routine, so turning it on again sends each
  signed-up phone its routine once, changed or not.
- The app registers itself with `PUT /paired/devices/{id}/push`: platform, channel, its push token,
  a 32-byte key it generated, the envelope version it reads (`format`) and the kinds it understands.
  Only the app on that device may (403 `own_device_required`); Watches, Siri's `rulesOnly`
  sign-in and agents are refused by their scope. Revoking or removing the device deletes the
  registration.
- Each alert is a short JSON envelope, `{"v":1,"i":"<event id>","t":<unix seconds>,"k":"<kind>","d":{...}}`,
  with no sentence in it: the phone writes the words from `k` and `d` (`src/lib/alert-copy.ts`).
  `device.new` carries `n`, the number of new devices, and `h`, the hostname when `n` is 1.
  `ask.new` carries `g` and `n`, the group's id and name, `t`, the name of the shared Thing or the one device it is about, `a` (`pause` or `rule`), for a rule
  `r`, its name, and `m`, the minutes asked for (for `pause` only when the child chose a length), `w`, for a rule whose window is still to start, when it starts (a yes counts from the answer once it is on), and `e` when it ends (seconds since the epoch), and `i`, the ask's id; a tap opens the group, and on an iPhone Allow and Not now answer that ask from the alert (docs/design.md). `me.protection`,
  `me.quiet` and `me.routine` carry `p`, the phone's name, and `g` and `n`, its family member's group id and name; a
  tap opens that family member. `me.routine` also carries `r`, the refused rule's name, which FamilyFi
  looks up from the rule's id, never taking a name from the phone: when the report refused several,
  the first the child's Screen Time card lists (`refusedRoutines` in `src/lib/routine-status.ts`); the
  card lists them all. `gateway.changed` carries `r`, the rule's name, and `checkup.problem`
  `n`, how many problems appeared; a tap opens Checkup. `update.ready` and `update.installed` carry `v`,
  the version ready or now running; a tap opens Update. Readers
  ignore keys they do not know; `v` rises only for an incompatible envelope.
- FamilyFi encrypts the envelope for each phone with its key: base64url of
  `0x01 || 12-byte nonce || AES-256-GCM ciphertext || 16-byte tag`, additional data
  `familyfi-alert-v1` (`src/server/alerts/payload.ts`, vectors in `tests/fixtures/alert-vectors.json`).
- It posts the ciphertext to the project relay, `https://push.getfamilyfi.com` (or
  `FAMILYFI_ALERTS_RELAY_URL`), at `POST /v1/send` with `Authorization: Bearer <install secret>` and
  `{ installId, platform, channel, token, ciphertext, collapse, ttl }`. The install id and secret come
  from `POST /v1/installs` on the first send and are kept encrypted. The relay answers 2xx (sent),
  410 (the token is dead: FamilyFi drops the registration), 401 (unknown install: FamilyFi asks for a
  new one), 429 or 5xx (FamilyFi retries with backoff, and gives up after a day). The relay sees the
  push token, the platform and channel, the ciphertext, the install id and the time, and keeps
  nothing. `ttl` is the same for every kind (12 hours), and `collapse` is a random id (for a release's
  `update.ready`, one keyed with `FAMILYFI_ENCRYPTION_KEY`, so it is the same for both readers that
  might tell it yet means nothing to the relay), so neither says which kind an alert is.
- Only a device still signed in gets alerts: one revoked, or whose sessions a password change,
  sign-out or 90 idle days ended, gets nothing, though its registration stays until it is removed.
- "Gateway reached" goes only to a device that got "Can't reach your gateway"; an unsent trouble
  alert is dropped when the gateway is reached again.
- New-device alerts are one per sync pass, never on the household's first pass, and at most four an
  hour for each phone.

### Pairing

Every paired device joins through `/paired/invites` and is managed through `/paired/devices`.
Pairing is the authentication: an invite names the account the device acts as (for a child's
phone, the family group it signs in for: see [FamilyFi Me](#familyfi-me-on-a-childs-phone)), and claiming it
signs the device in, with no password and no device credential. An administrator invites a phone
with a five-minute, single-use QR for an enabled route and chooses which administrator it signs in
as (only administrators have paired phones: an invite for any other account is refused, 400
`administrator_account_required`, and the recovery account is refused too, 400
`personal_account_required`);
the phone claims it, verifies the instance identity, and is signed in, with its route and signed
manifest in the claim. The phone is called the name the administrator gave its invite; the claim's
`deviceName` names only an agent. Bearer sessions are tied to that paired phone. Revoking the phone
invalidates every one of its sessions, and its Watches', and requires a new invite. Sign-in with a password is for
browsers only.

No device acts as the recovery account. An agent acts as whoever connects it, so connecting one
while signed in as `admin` is refused (403 `personal_account_required`), and an invite, Watch, bearer or refresh
left over for the recovery account is refused too. An invite a paired phone makes records that
phone as the new device's `parentDeviceId`; revoking or removing a device revokes everything paired
from it, recursively, and cancels the invites they left waiting. A re-paired phone takes the old
record's place and keeps its parent.

A paired device's bearer lasts one hour. Its claim also returns a `refreshToken`, which the device trades at `POST /api/v1/auth/refresh` for a new bearer and a new
refresh token, before or after the bearer expires. The refresh token lasts 90 days from its last
use and is spent by each refresh. The one just replaced keeps working until the device uses the
new bearer or refresh token, so a device that lost the response (a timeout over a slow tunnel, or the
app suspended mid-request) refreshes with it again, however much later, and gets another pair. Once
the new bearer has been used, the replaced token is honoured once more within ten seconds, for a
retry already on its way, and presenting it after that ends the whole sign-in (403 `refresh_reused`),
because a copy exists. Once the new refresh token has been used, the replaced one is simply invalid
(403 `invalid_refresh`). Both tokens live on one session, so revoking the
device, signing out, a password change or removing the account ends them together. Removing an
account also removes the paired devices that act as it.

Every client FamilyFi ships names its installed version, `appVersion`, when it claims its code and each time it
refreshes: the apps and FamilyFi Me from 2.0, and the Watches, the app's controls, Home Assistant and
the MCP server from 2.3.0. The tokens it gets then carry that version (base64url JSON
`{ "v": 1, "appVersion": "2.1.0", "token": "<random>" }`, `src/server/device-token.ts`), so every
request it makes names the app that sent it, and the device's `appVersion` in `/paired/devices` records
the last one it named. An app before 2.0 never names one and keeps getting a bare random token, so a
bearer with no payload is an app before 2.0. Tokens are still opaque to the device and only their
hashes are stored: the payload is not a secret, and changing it changes the token, which then matches
no session. An app that refreshes without naming a version gets bare tokens again, and its device
keeps the last version it named. A Watch and the app's Siri sign-in start with the version of the app that
set them up; from 2.3.0 their own refreshes name theirs, and one built before keeps that first version. A version is the apps' marketing version,
the tag's X.Y for every tag of a line (X.Y.Z in FamilyFi 2.4.0 and 2.4.1 and FamilyFi Me 1.3.5 to 1.4.1); one that can't be read is ignored, never refused, since a refused
refresh signs the app out. `appVersion` stays optional, so a client not yet updated still
pairs and renews. An assistant FamilyFi claims and renews for itself (at the MCP address over OAuth,
or behind Cloudflare Access) names none.
The iPhone invites and claims its reachable Watch in one call (`POST /paired/invites?claim=true`),
without an administrator: the Watch makes no network call to join, the phone hands it its bearer,
refresh token and manifest, and the phone is recorded as its parent. The Watch acts as the phone's
account, appears as a separate device in Pairing → Pair Device, and can be revoked there, by itself
or by its phone. Its scope is `app:rulesOnly`: its sessions may only read session,
connection, group, rule and change state, block, unblock, resume and extend any group, pause,
resume, extend, turn on and turn off any rule, and answer a child's ask; role never limits a control. They cannot
create, edit or delete rules. A phone may set up several Watches. Revoking or removing the phone
revokes its Watches too; signing the phone out does not. It renews its own bearer with its own
refresh token.

The app pairs as `app`, whether it runs on a phone, a tablet or a Mac.

### FamilyFi Me on a child's phone

FamilyFi Me pairs as `me` with `me:askOnly`. An administrator, in a browser or the app, invites it
like a phone, over a route for five minutes, but names the person it is for
(`{ clientType: "me", displayName, endpointId, personId }`, `personId` being the person's family
group id; 400 `family_group_required` for a group of things) instead of an account. Its code carries what a phone's does: the route, its pin, and a
Cloudflare Access token where the route has one, so it reaches the household away from home. It
signs in for that person and never as an account: its session's `kind` is `person` (not to be
confused with `personal`, an administrator's own account), its `personId` the person's family group
id, its `displayName` the person's name and its `username` names the device, and a paired-device
listing shows its `person` with `actsAs` null. It has no parent device, since it belongs to its group: re-pairing or
revoking the phone that invited it leaves it alone.

It reads its own group with `GET /groups/{id}` (any other group is 404 for it, except a [shared Thing](#shared-things)), the rules that cover it with `GET /rules`, and the time zone with `GET /auth/session`. `groupDayOf` (`src/lib/child-day.ts`) builds its day from them, which tells the group's own pause and allowance, the windows of its
internet rules (each with the days it starts on, its household-time start and end, and `allowed`
while its rule is lifted for the group until a time), and the rules that block something all the
time (with `allowed` too); nothing else in the household. A rule lifted with no end is left out. A `by` is `null` where FamilyFi recorded no person, or the recovery account acted.
`meDaySubject` tells an always-on internet rule as blocking all day, and an allowance through the
windows it marks `allowed`; it does not read `allowance` itself, or always-on category, app and
website rules, which an app lists on its own. Once the phone is matched to a
[device on the network](#a-paired-apps-device-on-the-network) in its own group, it reads that device's
state in the same fields: the group's `suspension`, `allowance` and `access`, and each rule's `groupPauses`, with what
the device does apart from its group (`Device.overrides`) laid over them (`asPhoneGroup`): while it is unblocked alone from a pause that outlasts
the unblock, that reads as the pause's break, with `resumesAt`. A Watch reads its
phone's. A phone matched to no device, or to one in another group, reads the group's own state, as every
phone does on a shared Thing, and none is told of another device. An invite for a child's phone is cancelled while it
waits when the phone that made it is revoked, or its administrator is demoted or deleted. `src/lib/child-day.ts`
(`meDaySubject`, `tellDay`) turns that answer into the day FamilyFi Me shows. It renews like any
paired device, and may revoke itself. On an iPhone or iPad it tells its Screen Time permission,
which it needs to block apps, with `PATCH /paired/devices/{its id}` `{ "protection": "on" |
"notAllowed" | "removed" }`, and what its routine applied (`routine`, below), and nothing else (403 `own_device_required` for an administrator, and
any other device is refused by its scope or as no administrator); its record then shows `protection` and `protectionAt`, and Android's never
does. It tells what its Screen Time routine applied the same way, with `{ "routine": { "appliedAt", "refused", "unmatched", "authorization", "notices" } }`,
alone or with `protection`: `appliedAt` is the server time of the pattern it applied (the push envelope's `t`, or the `Date` header of the read it was built from),
`refused` the rule ids Screen Time would not schedule, `unmatched` the profile ids whose pick matched none of its apps (at most 64 ids of at most 64 characters
each, else 400), `authorization` `child` or `individual`, and `notices` `allowed`, `denied` or `notDetermined`. Only administrators read it back, as
`routineReport` and `routineSentAt` (when FamilyFi last sent the phone a change) on the device; the phone's own answer leaves both out. A phone whose main house changes sends `{ "routine": null }` to the house it leaves, after signing up there again without `routine.changed`: that clears its report and what was last sent it, so its card says nothing. Deleting its push sign-up clears neither. Deleting its group revokes it and cancels invites still
waiting for the group, keeping the record; an import keeps it where its group comes back with the
same id and revokes it otherwise.

#### FamilyFi Me on a TV

A TV can't scan a pairing code, and typing a long one with a remote is unworkable, so FamilyFi Me on a
TV (`me-tv`, `me:askOnly`) pairs through a short code and FamilyFi's lookup service
([`src/lib/tv-pairing.ts`](../src/lib/tv-pairing.ts), getfamilyfi.com's `lookup/README.md`):

1. The TV makes an X25519 key pair, leaves its public key with the lookup service (`POST /v1/tv`),
   and shows the 6-letter code it gets back, with a QR code of `https://getfamilyfi.com/tv#<code>` (the code after `#` never reaches the site).
2. An administrator enters that code, and FamilyFi first shows the TV's check number:
   `GET /paired/codes/{code}` reads the TV's key by its code and answers `{ check }`, 4 digits worked
   out from the key (`tvCheckNumber`), which the TV shows beside its code. Nothing is made or sealed
   yet. If the TV shows a different number, the parent's No (or closing the step) is
   `DELETE /paired/codes/{code}`: the lookup service forgets the code, and the TV, finding it gone
   before its end, shows a new one. The number catches a code that isn't the TV in front of the
   parent, mistyped or planted; it is no defence against whoever runs the lookup service, who sees the
   key and could make another with the same 4 digits.
3. Yes is `POST /paired/invites` with
   `{ clientType: "me-tv", displayName, groupId, tvCode, check, endpointId }`, for a Things group. FamilyFi reads the
   TV's key again, refuses a key whose number isn't `check` (409 `tv_check_changed`, nothing sealed), makes the invite over the route `endpointId` names, as a phone's (the web app
   and the FamilyFi app send the route a phone would pair over), or over In-home access when it names
   none (409 `home_route_required` while there is none), seals the pairing code to the key (X25519, HKDF-SHA256, XChaCha20-Poly1305) and leaves it
   there. The pairing code carries the TV's `name` as the parent gave it. The answer's `code` is the TV's own short code; the pairing code never leaves FamilyFi
   except sealed to the TV. A code no TV shows is 404 `code_not_found`, one already used 409
   `code_used`, and a lookup service FamilyFi can't reach 502 `tv_unreachable`.
4. The TV takes the sealed code once with its poll token, opens it and verifies the household, then
   asks "Join this home?" with the household's name. It claims the code, as FamilyFi Me claims a
   phone's, only on Join; Not this home drops it and shows a new code.

The TV signs in for its Things group, never as an account. It reads that group alone and the rules
that cover it, and asks to unblock it (`POST /groups/{id}/asks`) under its own name: the group's
`ask.from` is the TV, by its name, with the group's id, and parents' phones hear "Living room TV
asked to unblock Den TV". It connects as a child's phone does: its manifest names every route, with
the Cloudflare Access token of a route behind Access, and it claims, renews and calls through remote
access too. It is tied to its device on the network only from calls on the home network. It
registers for no alerts, and deleting its group revokes it. The demo pairs a TV through its own
address.

#### FamilyFi Me's Watch

FamilyFi Me sets up its own Watch the way the FamilyFi app does its own: in one call,
`POST /paired/invites?claim=true` with `{ clientType: "me-watch", clientId, displayName? }`, from the
signed-in phone, and the response is the Watch's claim, which the phone hands it. The Watch pairs as
`me-watch` with `me:askOnly` and signs in for the phone's person, never as an account; the phone is
its parent, so revoking the phone, or deleting the person's group, revokes the Watch. It reads and
asks exactly as the phone does, but sets up no Watch of its own and never reports a Screen Time
permission. Only a signed-in `me` device whose group is still there may set one up: a browser is refused (403
`paired_phone_required`), as is the Watch itself (403 `me_scope`), and a parent's app or any other
client type gets 400. Setting it up again with the same `clientId` replaces the earlier record, for
the same person only (409 `client_id_in_use` for another person's Watch). Administrators see it beside its phone under
Pair FamilyFi Me.

#### Shared Things

A Things group's `kidsCanAsk`, which an administrator sets with `PUT /groups/{id}` (400
`invalid_request` on a family group), shares it with every child: one switch, the same for each.
A child's phone then reads it as it reads its own group: `GET /groups` lists its own group first,
then the shared Things; `GET /groups/{id}` answers for each; `GET /rules` holds the rules that
cover any of them, each showing only those groups. Each Thing's day comes from `groupDayOf` like
the child's own. On a Thing a child reads `ask` only when the ask is their own, and asks on it as
on their own group (below). A Thing not shared, like any other group, is 404 for the phone, and
turning the switch off hides it again at once.

#### Asking for more time

FamilyFi Me asks on its own group with `POST /groups/{id}/asks`: `{ "about": "pause" }` to be
unblocked, with an optional `minutes` (5 to 240) for how long (while the group is paused, a Thing's Block button default blocks it, or, when neither does, the device the child asks from is blocked on its own), or `{ "about": "rule", "ruleId", "minutes" }` (5 to 240) for time in the window of one of
the group's rules that is blocking it now, or that starts within the household's `askAheadMinutes` (5 unless
changed, 0 for never; asked from the heads-up's countdown; a yes counts from the window's start). A child's phone
reads `askAheadMinutes` from `GET /auth/session`, beside `timezone`; an administrator sets it with
`PUT /settings/household`, as it sets `askTimeoutMinutes` and `askWaitMinutes`. Only a child's phone asks (403 `child_only`), and only on
its own group or a shared Thing (404). On a Thing the ask's `from` names the child who asked, the
`ask.new` alert carries the Thing's name as `t` and opens the Thing, and refusals name the Thing. The ask shows as the group's `ask` (`GroupAsk`) on `GET /groups/{id}` and
`GET /groups` for a day, and phones with alerts on hear `ask.new`. A group has one waiting ask at a
time, whichever child filed it (409 `ask_waiting`); asking about something that is not blocking it now is 409 `not_blocked`,
and about an always-on rule 409 `always_on`; after a no that child waits the household's
`askWaitMinutes` before asking about that group again (409 `ask_too_soon`); more than six asks an
hour from one child about one group is 429 `too_many_asks`.

While the device the child asked from is blocked on its own and its group is not paused (a Thing: not
blocked by its Block button default), the ask is about that device. A scheduled rule may still be blocking
the group. A parent then reads its `deviceMac` while the ask waits, which FamilyFi Me never does, and the
alert names the device as `t`, with no `m`. A yes ends
only that device's own block: a rule that is on still blocks it, and the group never changes. The child's other devices do
not see the ask while it waits, but can read its answer.
While the group is paused too, or the default blocks the Thing, the ask is about the group.
A block or unblock action that ends the device's block answers it yes. So does any change to the group,
More time and a change to one of its rules included, unless the group is still paused or the default still
blocks the Thing: the ask then keeps waiting, about the group. Moving the
device to another group, or to none, ends its block without a yes: the ask closes as `ended`, or keeps
waiting while the group it asked about is still blocked.

A parent answers with `POST /groups/{id}/asks/{askId}/answer`. `{ "answer": "no" }` is Not now, and answers
`{ group }`. A yes lifts what the ask is about, and `until` says for how long:

| The ask | No `until` | `until: null` | `until`, a time |
| --- | --- | --- | --- |
| Time off a rule | the minutes asked, from now, or from the window's start when the ask came before it | the rest of the window | until then; never past the window's end |
| To unblock, only the group's block in the way | the minutes asked, then it blocks again | ends the block | until then, then it blocks again; at or past the block's own end, ends it |
| To unblock, only the Block button default in the way | lifts that rule for the minutes asked | until resumed | until then |
| To unblock, anything more in the way | the group's `unblock` for the minutes asked | until resumed | until then |
| About one device | ends the device's own block | the same | 400 |

Leaving `until` out of a yes to an ask to unblock that named no length is 400, except about one device, and so is
`until` with a no. A yes to a rule is 409 `not_in_window` once its window is neither on nor starting within
`askAheadMinutes`, 409 `rule_off` once the rule is off, and 404 once the group no longer has it. A yes answers as the write it makes: `{ group, rules, change }`, or `{ group, device, change }`
about one device; once nothing blocks the group, 409 `not_blocked`. While the block is on that break the group reads `suspension.active` false with `resumesAt`, and `allowance` active until
then; the group's `resume` with `of: unblock` ends the break at once.

Only an administrator answers: in a browser, in their app, on its Watch, or through Home Assistant acting for them (403 `app_scope` for the app's controls, `agent_scope` for an agent). The ask is taken
before the write, so a second parent answering it gets 409 `ask_closed`. Taking it, the write and
its change are one transaction: if any of it fails, the ask waits again with nothing lifted. Any other write that lifts what a
waiting ask is about (the group's unblock or the end of its block, the rule lifted for the group or paused
for everyone) answers it yes as well, by that parent. An ask nobody answers closes at the earlier of
the household's `askTimeoutMinutes` and the end of the block it asks about (moved when the pause is set again or extended): `timedOut` or `ended`. It
reads closed as soon as that time passes, and the next sync pass writes it so. A yes to unblock ends (`ended`) at a parent's newer block or
unblock of the group (paused, resumed or unblocked again, or its Block button rule lifted or put
back), so a child's day tells only the newest.

An app's Siri, Shortcuts and system controls (Control Center, Quick Settings) run outside the app.
They never use the app's own tokens: two holders of one rotating refresh token end the sign-in
(403 `refresh_reused`). The app instead sets up a second sign-in for them with the same call
(`clientType: app-controls` and a `clientId` the app makes once and keeps), and stores the
answer where its native code reads it. That is its own paired device, `app:rulesOnly`, with the
Watch's list, except answering an ask, and the app as its parent, listed in Pairing → Pair Device in its platform's words ("Siri and Shortcuts on" an
iPhone, "Quick Settings and shortcuts on" an Android phone). Setting it up again with the same `clientId` replaces the earlier record, so an app has
one. It works over remote access as a Watch does, and revoking or removing the app revokes it. Only
an `app:full` device administers, sets up a Watch or this sign-in, or is re-paired: the server asks
for the pair, never the client alone (`isFullApp` in `src/server/device-scope.ts`).

### Agents

An administrator connects an AI agent with **Connect an agent** on **Pairing → Pair Agent** (`/pair-agent`): choose where it runs
(**AI assistant**, from the internet through the MCP address, or **Home computer**), name it, choose a
scope (**Full access**, at home only, **Rules only** or **Read only**), and follow the steps shown. An
AI assistant gets the MCP address and the bare code (behind Cloudflare Access, as a message to send in
a chat), since `/agents.md` is on the home network. A home computer gets the prompt. The prompt points the agent at `/agents.md`, a guide served
without a session from [`openapi/agent-guide.md`](../openapi/agent-guide.md) with this server's
address filled in, and carries an agent pairing code. That code is single-use, expires in fifteen
minutes, and carries the household's home network address (`/connection/home`), or the address it
was made at when none is set; the invite response repeats it as `url` for the prompt. It names no
route, certificate pin or Cloudflare Access token. The home network address is what lets a household
that reaches the web app through a proxy with its own sign-in, such as Cloudflare Access email login,
still connect an agent: the agent cannot get past that sign-in page, so it pairs at the inside address.

The agent never sends a password. It claims the code at
`POST /api/v1/paired/invites/{id}/claim`, like a phone: the claim returns a one-hour bearer and a
refresh token, with no route, manifest or device credential. It renews at
`POST /api/v1/auth/refresh` like any paired device, so the refresh token is its only long-lived
secret: it rotates on every use and lapses after 90 days unused. It acts as the adult who made
the pairing. Only administrators use FamilyFi, so its scope, not that account, bounds it: `agent:full`, `agent:rulesOnly` or `agent:readOnly`, never accounts, UniFi settings, resolvers,
household-settings changes or connection management (403 `agent_scope`). With `agent:full` it
is refused through FamilyFi's remote access tunnel (403 `agent_remote`), at its claim, its refresh
and every call; like browser sign-in, an
address the household publishes itself is the household's choice. With `agent:rulesOnly` or
`agent:readOnly` it works through remote access too, which is what lets an assistant in its own
cloud use the [MCP address](#mcp-address). Every agent is invited from the web app at home. Agents are paired devices: they appear in `GET /paired/devices` with
`clientType: agent`, an administrator may change their scope, and they are revoked like a phone, by an
administrator or by themselves. The
[authorization matrix](../tests/integration/authorization-matrix.test.ts) names, for each route,
which device scopes may call it.

#### MCP server

An AI app that runs MCP servers on a computer (Claude Desktop, Claude Code, Codex, Grok Build)
connects through FamilyFi's MCP server, [`mcp/familyfi-mcp.mjs`](../mcp/familyfi-mcp.mjs): one
file on Node's own modules, served without a session at `/mcp/familyfi-mcp.mjs` and, as a Claude
Desktop extension (an [MCP Bundle](https://github.com/modelcontextprotocol/mcpb)), at
`/mcp/familyfi.mcpb`. It is an agent like any other and adds no route or pairing: its `connect`
tool, or `node familyfi-mcp.mjs pair <code>`, claims the code Connect an agent makes, and it renews
with the same rotating refresh token, so its scope bounds it, it reaches FamilyFi at the address in
the code (the home network address), and it is listed and revoked on Pair Agent. The bearer and refresh token stay in a file only the user
can read (`~/.familyfi/mcp.json`, or `FAMILYFI_MCP_STATE`), never in the conversation; copies of the
server sharing that file renew under a lock, since a spent refresh token sent again ends the
pairing: a copy waits up to 30 seconds for another's refresh, and takes the lock from it only once
that process has exited or has held it for ten minutes. It speaks MCP over stdio, and its tools wrap the routes the agent guide documents; tools
that change the household are listed by scope: `group_action` and `rule_action` to `agent:rulesOnly`
and `agent:full`, and `assign_device` and `api_request` (any other write) to `agent:full` alone;
`api_get` reads any route the scope allows. `draft_rule`, listed to every scope, saves nothing: it
turns the names an agent was given into a whole rule, or asks which was meant, and answers a link that
opens the rule editor filled in, for an administrator to check and save
([`src/lib/shared-rule.ts`](../src/lib/shared-rule.ts) reads it, as untrusted). The draft travels in
the link alone. From a computer at home the link is the web app's `/rules/new?draft=…`, kept through
sign-in, and an `agent:full` agent also gets the `POST /rules` body to send once the person says yes.
At the MCP address the link is `https://getfamilyfi.com/rule/#draft=…`, a page that hands the draft to
the FamilyFi app (`familyfi://rules/new?draft=…`) and, since it follows the `#`, never receives it.
Like the guide, neither download is served over remote
access.

#### MCP address

An **AI assistant**, one that runs in its maker's cloud and adds remote MCP servers as custom
connectors (the wiki keeps the [list of supported ones](https://github.com/nickberardi/familyfi/wiki/AI-assistants)), cannot run a server on the household's
computer, so FamilyFi serves the same tools at `POST /api/v1/mcp`, MCP's
[streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
transport answered as JSON, through remote access. Its sign-in is
[MCP authorization](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization)
(OAuth 2.1 with PKCE) laid over pairing, with nothing stored of its own ([`src/server/mcp-remote.ts`](../src/server/mcp-remote.ts)):

1. A call without a bearer is 401 with `WWW-Authenticate: Bearer resource_metadata=...`, pointing at
   `/.well-known/oauth-protected-resource/api/v1/mcp` (RFC 9728), which names the issuer
   `/api/v1/oauth`, described at `/.well-known/oauth-authorization-server/api/v1/oauth` (RFC 8414).
   These are the only paths outside `/api/v1/` the phone gateway passes, with the root forms of
   both.
2. `POST /api/v1/oauth/register` (RFC 7591) gives any client with https redirect URIs (or http on
   loopback) a client id and keeps nothing; a client that brings its own id and secret, such as Grok
   Bot's, works the same, since the pairing code, not the client, grants access.
3. `GET /api/v1/oauth/authorize` is a page where the person pastes a pairing code, or the whole
   prompt, from Connect an agent; the page names where it sends them. A pending agent code with
   `agent:rulesOnly` or `agent:readOnly` redirects back with an authorization code: the invite and
   its token, sealed with the household's encryption key for five minutes. A full-access code, a
   used one or a wrong one shows the page again, with why.
4. `POST /api/v1/oauth/token` with that code and its PKCE verifier claims the invite, as
   `POST /paired/invites/{id}/claim` does, so the claim's single use makes the code single-use too.
   `access_token` is the agent's one-hour bearer and `refresh_token` its rotating refresh token; a
   `refresh_token` grant is `POST /auth/refresh`, with its rotation and grace.

The assistant is then a paired agent like any other, named as Connect an agent named it, listed on
Pair Agent, bounded by its scope, and revoked there. Each tool calls the API over loopback with the
assistant's bearer and the tunnel's mark, so it meets the guards a call from outside meets.

Where an assistant reaches it is **Remote access for AI assistants** on Pair Agent
(`/connection/assistant`, [`src/server/assistant-access.ts`](../src/server/assistant-access.ts)),
apart from the route Remote access publishes to devices:

- `devices` (the default): the devices' published route. A quick tunnel or a domain the household
  publishes works, and a quick tunnel's address changes when it restarts; an address behind
  Tailscale cannot be reached from an assistant's cloud, and neither can one behind Cloudflare
  Access, which lets in only the phones' service token.
- `myDomain`: an https address the household publishes itself (a reverse proxy, a port forward or
  Tailscale Funnel), pointed at the remote access port. The port answers there whatever devices
  publish, matched by `Host` or a reverse proxy's `X-Forwarded-Host`, and lets through only
  `/api/v1/mcp`, `/api/v1/oauth/*` and the discovery documents above, marked as a tunnel.
- `cloudflare`: a hostname on the household's own Cloudflare Tunnel, behind its own Access
  application with Managed OAuth (below).
- `off`: no assistant reaches FamilyFi from outside through an address of its own, and Connect an
  agent offers none.

From outside, the MCP address and its OAuth sign-in (`/api/v1/oauth/*`) answer only where the
choice says assistants come in: on the devices' route for `devices`, at the assistant address for
`myDomain` (the gateway marks the call `x-familyfi-assistant: own`) and `cloudflare`, and nowhere for
`off`. Anywhere else they are 403 `assistant_access_refused`, connected assistants included; calls on
the home network are never refused this way. With `myDomain`, a call that names the assistant
hostname in `X-Forwarded-Host` counts as at that address, so this steers assistants rather than
walls them off: it reaches nothing the assistant address itself does not serve.

An assistant address must be a hostname no route the household runs uses (400 `invalid_request`),
and a route may not take the assistant's hostname (400 `invalid_endpoint`): both reach the same
port, which tells them apart by hostname. Connect an agent shows the MCP address only where it can
work: with Rules only or Read only, and an address an assistant can reach. Otherwise it says why,
and for Cloudflare Access or Tailscale on the devices' route points to Remote access for AI
assistants and to Claude Desktop with the FamilyFi extension.

##### Behind Cloudflare Access

With `cloudflare`, Remote access for AI assistants names an **assistant address** (`url`,
`teamDomain`, `aud`; administrators only, never in a manifest): a hostname on the household's own
tunnel, pointed at the remote access port, behind its own Cloudflare Access application with Managed
OAuth. The remote access port answers there whatever devices publish. Cloudflare signs the
assistant in there and forwards each call with `Cf-Access-Jwt-Assertion`
([`src/server/mcp-cloudflare-access.ts`](../src/server/mcp-cloudflare-access.ts)):

- The phone gateway lets only `/api/v1/mcp` through at that hostname (`POST`, and `GET` for its
  405, since FamilyFi offers no stream), and marks it; FamilyFi's
  own OAuth discovery, authorize and token paths are 404 there, so they never compete with
  Cloudflare's.
- The JWT is the whole sign-in, checked against the team's keys
  (`https://<teamDomain>/cdn-cgi/access/certs`, RS256), its issuer `https://<teamDomain>`, the AUD
  tag and its expiry ([`src/server/cloudflare-access-jwt.ts`](../src/server/cloudflare-access-jwt.ts)). `Authorization` is
  ignored. A missing or bad JWT is 403 `cloudflare_access_invalid`; this address never answers 401, which would
  send the assistant into a sign-in Cloudflare already did.
- A Cloudflare identity (team and `sub`) not yet linked is shown the tools with a `connect` tool,
  which takes a Connect an agent code once: only an agent code with `agent:rulesOnly` or
  `agent:readOnly`, never a phone's or a full-access one. It claims the invite through the tunnel,
  as `POST /paired/invites/{id}/claim` does, and links the identity to the new agent, keeping its
  refresh token encrypted. Every tool then renews that agent's bearer as `POST /auth/refresh` does,
  one renewal at a time per identity, keeping the bearer in memory only, and calls the API as it.
- `disconnect`, or revoking the agent (or what paired it) on Pair Agent, deletes the link; the
  identity can then connect again with a new code.
- The link is per Cloudflare identity, not per assistant: the same adult signed in to more than one
  AI assistant through the same team shares one agent, and `disconnect` from any
  of them ends it for all.

### Client types and device scopes

Every invite and paired device holds two separate values ([`src/lib/client-type.ts`](../src/lib/client-type.ts)):
its **client type**, which says who is talking, and its **scope**, which says what it may call. The
invite sets both, the claim copies them onto the device, and every signed-in call reads them from the
session's device; no header carries them. The pairing code carries the client type too, so a client
can tell a code meant for another before spending it: the app spends only an app's code and FamilyFi
Me only its own, and a code with none (from before 2.0.0) is the app's (`verifyHousehold` in
`src/lib/companion-pairing.ts`).

| Client type | What it is | Scope |
| --- | --- | --- |
| `app` | The FamilyFi app on a phone, tablet or Mac | `app:full` |
| `app-watch` | That app's Watch | `app:rulesOnly` |
| `app-controls` | That app's Siri, Shortcuts and system controls, which run outside the app | `app:rulesOnly` |
| `me` | FamilyFi Me on a child's phone | `me:askOnly` |
| `me-watch` | FamilyFi Me's Watch, set up by that phone | `me:askOnly` |
| `me-tv` | FamilyFi Me on a TV, signed in for a Things group | `me:askOnly` |
| `agent` | An AI agent | `agent:full`, `agent:rulesOnly` or `agent:readOnly` |

The scope is stored as one value, `group:scope`, and each is one explicit
allowlist in [`src/server/device-scope.ts`](../src/server/device-scope.ts), not a ladder:

| Scope | May call |
| --- | --- |
| `app:full` | Whatever its account may |
| `app:rulesOnly` | Its session, connection manifest, groups, rules and changes; a group's and a rule's verbs; on a Watch alone, a parent's answer to an ask (`POST /groups/{id}/asks/{askId}/answer`); revoking itself (403 `watch_scope` for a Watch, `app_scope` for the app's controls, beyond that) |
| `agent:full` | Household reads and controls; never accounts, UniFi settings, resolvers, household-settings changes or connection management |
| `agent:rulesOnly` | Household reads; a group's, a rule's and one device's verbs; works through remote access |
| `agent:readOnly` | Household reads; works through remote access |
| `home-assistant:full` | What `agent:full` may do, and answering asks and installing an update; home network only |
| `me:askOnly` | Its session, connection manifest, its own group and the shared Things and the rules that cover them (`GET /groups`, `GET /groups/{id}`, `GET /rules`); asking for more time on those (`POST /groups/{id}/asks`); revoking itself. FamilyFi Me on the phone (`me`) also reads its own group's Screen Time profiles (`GET /groups/{id}/screen-time`), tells its own Screen Time permission and routine report (`PATCH /paired/devices/{its id}`, `protection` and `routine`) and sets up its own Watch (`POST /paired/invites?claim=true` with `me-watch`); its Watch (`me-watch`) and a TV (`me-tv`) do neither (403 `me_scope` beyond that); a TV reads and asks for its own Things group alone |

A client type holds only the scopes in its row, and a device holding any other allows nothing. A
phone, tablet or Mac always pairs as `app`, and a Watch and an app's Siri and shortcuts enroll with
`app:rulesOnly`; an administrator chooses an agent's scope when connecting it.

The API names them the same way everywhere: `clientType`, and `scope` as its whole value
(`agent:full`). API 2.0.0 removed the older words (`client` with `phone`, `app` or `watch`, and
scopes without their group) from requests and responses, and named a child's phone's sign-in for the
person it is for (session `kind: person` with `personId`, the invite's `personId`, a listed child's
phone's `person`), so `x-min-app`, `x-min-server` and `x-min-me` rose to 2.0.0 with it: an app
built before it is told to update.

The server signs endpoint manifests using its persisted Ed25519 instance key. A phone may
accept a pin change only in a manifest signed by the already trusted key; any other identity
or pin change requires a new administrator-generated pairing.

The signed-in **System → API** page (`/reference`) renders this OpenAPI file with Swagger UI. Try it out sends the session cookie and CSRF header. `GET /openapi` returns the YAML and requires a session: a browser cookie, or a phone's or agent's bearer.

CI holds the implementation to this document: `pnpm test-api` fails when a route or method is missing from it, and every response the integration tests receive must use a status documented for that route and, when JSON, match its schema.

## Versioning the contract

The companion app ([`familyfi-mobile`](https://github.com/nickberardi/familyfi-mobile)) vendors this repository as its `vendor/familyfi` submodule and generates its API types from `openapi/familyfi.v1.yaml` (`pnpm run schema`), so `info.version` names which contract revision a pin carries. Every pull request that changes the document raises `info.version` (unless the version on the base branch is still unreleased, below), and `package.json`'s version, `API_VERSION` in `src/lib/api-compat.ts` and `MCP_VERSION` in `mcp/familyfi-mcp.mjs` with it (`tests/unit/version.test.ts` and `tests/unit/api-compat.test.ts` keep the four equal). `scripts/ci/check-openapi-version.mjs` enforces the rule against the base branch:

| The pull request changes | `info.version` must |
| --- | --- |
| Nothing in the parsed document | Nothing to check |
| Only `description` or `summary` text | Increase; a patch is enough |
| Anything else: a path, parameter, schema, enum value or status | Increase by at least a minor version |
| Anything, with the `breaking_api` label | From 1.0.0 on, move to a new odd minor (2.4.0 to 2.5.0), or a major version. The API version is the release version, so an approved break ships in the pre-release line, never in an even minor or a patch ([agent rules](agent-rules.md)). Before 1.0.0 any minor increase carries the break, as semver allows for `0.y.z` |

A major increase needs the `breaking_api` label, which only the operator adds. The operator's `api_override` label lets an approved break ship in any increase its change needs, an even minor included, and lets `x-min-app` and `x-min-server` sit below the new version where the operator knows which older clients still work; re-run CI's `contract` job after adding it, which reads the label when it runs. While the base branch's version is above the latest release's (the highest version tag whose GitHub release is not a pre-release), it has not shipped: a pull request may then keep it, and is held to the same table against the latest release instead, so the contract changes between two releases share one increase. A pull request may still raise it. An unreleased major version already on the base branch needs no `breaking_api` label again to keep; a new breaking change still does. The `OpenAPI` workflow's job summary names the old and new version as a reminder to re-pin `familyfi-mobile`'s `vendor/familyfi` submodule and regenerate its types; it posts nothing outside this repository.

Run the check locally with `make test-api-version`, or against any ref with `node scripts/ci/check-openapi-version.mjs <ref>`. It asks GitHub which releases are pre-releases; where GitHub can't be reached it counts every tag as released, so it can ask for an increase CI won't.

### Which apps and servers can read each other

An app and a server on different contract versions can each send something the other can't read: a response field an old app relies on goes away, or a new app reads a required field an old server never sends. Three lines under `info:` say how far each side reaches:

- **`x-min-app`**: the oldest client API version this server still serves. It rises to the new `info.version` whenever oasdiff's `breaking` check finds a change that breaks old clients, such as a response field removed or made optional. The `breaking_api` label approves such a change; the floor records which apps it leaves behind.
- **`x-min-server`**: the oldest server an app built from this document can read. It rises to the new `info.version` whenever `oasdiff changelog` reports `response-required-property-added` or `response-property-became-required`. A new endpoint does not raise it: an old server answers it with 404, which a client already reports as an error.
- **`x-min-app-watch`**: the oldest watch app API version this server still serves. The watches read only a few routes, so most breaking changes never reach them; until CI can tell which do, it is set by hand. It is 3.0.0, which renamed the block, unblock and pause routes they send.
- **`x-min-me`**: the oldest FamilyFi Me API version this server still serves, set by hand like `x-min-app-watch`. It is 2.0.0: 3.0.0 changed the rules `GET /rules` sends, but released FamilyFi Me only tells an `internet` rule from any other, and depends on none of the fields that went.

Because CI raises neither of the hand-set floors, a breaking change to a route FamilyFi Me or a Watch reads raises `x-min-me` or `x-min-app-watch` to the new `info.version` in the same pull request, or its description says why that client is unaffected; the reviewer checks it. A break is deprecated first (`x-removed-in`) and removed in a later odd minor ([agent rules](agent-rules.md#the-api)).

Any of them may rise on purpose and none ever falls or passes `info.version`. `scripts/ci/check-openapi-floors.mjs` (`make test-api-floors`) enforces the rule against the base branch, in CI's `contract` job, which runs beside the longer ones. Their first values came from replaying the rule over the document's history: 0.34 and 0.36 broke old apps, and 0.36 added required response fields, so both started at 0.36.0; 2.0.0 removed the older client words and named FamilyFi Me's sign-in for a person, and raised both, and `x-min-me` by hand, to 2.0.0. `x-min-app-watch` started at 0.30.0, set by hand, and rose to 0.34.0 once a replay of oasdiff over the watches' routes showed 0.33 and older break on them (their `/rules` fields became optional in 0.34.0). `x-min-app` then went back to 1.4.0, once, on the operator's decision (familyfi#454): app 1.4 paired before a server's upgrade keeps reading the household, its Watch and its Siri sign-in, and the paired-devices list read 1.4's `?client=` filter again (until 2.3.0). Setting up a new Watch, Siri or phone from 1.4 still needs the 2.0 app.

**3.0.0 is a clean break,** on the operator's decision: the block, unblock and pause routes became [thirteen](#blocking-and-pausing), and everything kept only for older clients went with them, with no deprecation. It raised `x-min-app`, `x-min-server` and `x-min-app-watch` to 3.0.0.

`appVersion` at pairing and refresh stays optional in the contract, so a client not yet updated still pairs and renews, but every client sends its own: the FamilyFi app, FamilyFi Me, the Watches and the app's controls (their own app's version), Home Assistant (its integration's) and the MCP server on a computer at home (its release's). Every `deprecated: true` in the contract names its `x-removed-in`, every field that will become required its `x-required-in`, and `tests/unit/api-deprecations.test.ts` fails once `info.version` reaches either while the promise is unkept.

`GET /api/v1/health` reports `apiVersion` (this document's `info.version`) to anyone, in every answer. A client names its client type, `GET /api/v1/health?clientType=app`, and gets `minApiVersion`, its own floor from the server's table (`MIN_API_VERSION_BY_CLIENT` in `src/lib/api-compat.ts`): `x-min-app` for `app`, `agent` and `home-assistant`, `x-min-app-watch` for `app-watch` and `app-controls`, `x-min-me` for `me`, `me-watch` and `me-tv`. A client type the server does not know gets none. A client that can meet a server of another version, the companion app, compares them before it reads the household (`src/lib/api-compat.ts`, and the household store's `checkCompatibility`):

| Condition | The client shows |
| --- | --- |
| Its own API version < the server's `minApiVersion` | Update the app |
| The server's `apiVersion` < its own `x-min-server` | Update the server |
| Otherwise | The household |

The app asks beside its first read at launch, when it comes back to the foreground, on its Connection page, and on every read while it can't read the server; its 15-second refreshes don't ask (`checkServer` in `src/lib/household-store.ts`).

Pairing makes the same check after the household's identity verifies and before the code is spent (`verifyHousehold` in `src/lib/companion-pairing.ts`), and the native watch apps port it, replaying its cases in `tests/fixtures/display-vectors.json`. A watch reads only a few routes, so it asks `/health?clientType=app-watch` only once one of them fails, compares its own version with `minApiVersion`, and asks for an update only for that true breakage. A health read that fails decides nothing. A server from before 0.41.0 sends no `apiVersion`; its `version` is the same number. The web skips the check, since its own server serves it. `tests/integration/min-app.test.ts` proves `x-min-app`: it runs `src/lib` from the commit that first carried that version against today's route handlers, and fails on any throw.

### Values that grow

A list the server is expected to extend, such as `CheckupCheck` or a paired device's `clientType` (`ClientType`), is declared with `x-extensible-enum` instead of `enum`, so adding a value is a minor version and not a breaking change. A client must accept a value it does not know. Where such a value is shown to the user, the object also carries a `Message`: a `key` (for example `checkup.leftover_policies`) that the client looks up in its own localized copy, and `text`, a short line in the [request's language](#language). A client with no copy for the key shows `text` and adds its own note that a newer app shows more. Clients keep their copy and localization; the server's `text` is only the fallback.

## Setup

After first-time setup, the Setup page lists the steps that finish setting the household up:
`timezone` (FamilyFi's time zone is the UniFi console's), `devices` (a device is in a group and none
is Unassigned), `privateAddresses` (no device in a family member's group uses a private Wi-Fi
address), `protection` (quarantine, Lock DNS and Block countries are on), `logins` (a personal
administrator login exists) and `phone` (a FamilyFi app is paired). `GET /settings/household` returns
them in `setup.steps`, each `todo`, `done` or `skipped`, to a browser and the full app.

FamilyFi records a step the first time it reads it done, so it stays done whatever changes later;
Devices and Checkup flag what comes up after. A household that was running before Setup existed, with
a device already in a group, has `devices` recorded done as it updates, so the guests' devices it left
Unassigned don't hold Setup open. A step FamilyFi can't tell about yet (the console's time
zone unread) is left off until it can. `PUT /settings/household` with `skipSetupStep` skips one of
the optional steps (`privateAddresses`, `protection`, `logins`, `phone`); any other id answers 400
`invalid_setup_step`. While any step is `todo`, Setup leads the navigation and `/` opens on it; a step
a newer server adds is missing from the record, so Setup comes back with only that step. Clients
leave out an id they don't know. A skip writes nothing to the gateway, though like every household
write it answers with a `change`; it combines with the other household fields in one PUT. The demo has
no Setup, and a household export doesn't carry the record, so after an import each step is read
again and the skipped ones come back; an import that brings a device in a group records `devices`
done, as an updated household's does.

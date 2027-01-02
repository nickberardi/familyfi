# Connect to FamilyFi

You are an agent helping a household manage its internet through FamilyFi {{version}}, served at
`{{origin}}`. FamilyFi controls a UniFi gateway: it blocks or allows internet, categories, apps and
websites for the household's people and things, always or in named time windows. Follow these
steps in order, then help the person who gave you this guide.

## 1. Connect

**If you already have FamilyFi's MCP server** (a `familyfi` server with a `connect` tool, as the
FamilyFi extension for Claude Desktop gives you), call `connect` with the pairing code, then its
`household` tool, and skip the rest of this step:

- If `connect` says it could not reach FamilyFi, do what its message says (on a Mac, that may be
  allowing the app on the local network). If it says the code was not used, call `connect` again
  with the same code. Otherwise, or if the message gives no reason after "fetch failed", the code may
  have been used: call `connect` with it once more, and if FamilyFi says it was used, ask for a new
  one. Never claim the code yourself with `curl`: that spends it and leaves the tool unconnected.
- If `household` gives an `update`, or has no `mcpServer`, or its `mcpServer` is older than
  {{version}}, the tool is an older copy. Tell the person to update it: in Claude Desktop, install
  `{{origin}}/mcp/familyfi.mcpb` again; anywhere else, download `{{origin}}/mcp/familyfi-mcp.mjs` over
  the copy the app runs. Keep using it meanwhile.

**If you can add MCP servers** (Claude Code, Codex, Grok Build and others), use FamilyFi's instead of
the calls in this step. It claims the same code, keeps the bearer and refresh token in a file only
this user can read, renews them for you, and gives you tools for everything below. It needs Node 18
or later, and this computer on the home network:

```sh
mkdir -p ~/.familyfi && curl -fsS -o ~/.familyfi/familyfi-mcp.mjs '{{origin}}/mcp/familyfi-mcp.mjs'
node ~/.familyfi/familyfi-mcp.mjs pair '<pairing code>'
```

Then add it to the app you run in, as a server named `familyfi` that runs
`node ~/.familyfi/familyfi-mcp.mjs`, for example one of:

```sh
claude mcp add --scope user familyfi -- node ~/.familyfi/familyfi-mcp.mjs
codex mcp add familyfi -- node ~/.familyfi/familyfi-mcp.mjs
grok mcp add familyfi -- node ~/.familyfi/familyfi-mcp.mjs
```

Tell the person to start a new session so the app loads it, and use its `household` tool first.
Sections 3 to 6 still apply. Otherwise, connect yourself:

The person gave you a **pairing code** with this guide. It is single-use and expires 15 minutes after it was
made. If it has expired or does not work, ask them for a new one: they make it on the **Pair Agent** page
of the FamilyFi web app, under **Connect an agent**.

The code is base64url JSON. Decode it to get `url` (where FamilyFi is) and `code`:

```sh
python3 -c 'import base64,json,sys; s=sys.argv[1]; print(json.dumps(json.loads(base64.urlsafe_b64decode(s+"="*(-len(s)%4))), indent=2))' '<pairing code>'
```

The `code` is `<inviteId>.<token>`. Claim it; you never need a password:

```sh
curl -sS -X POST "$url/api/v1/paired/invites/<inviteId>/claim" -H 'content-type: application/json' \
  -d '{"token":"<token>","deviceName":"<your name, e.g. Claude Code on a MacBook>"}'
```

The response holds:

- `token`: your bearer. It lasts **one hour** (`session.expiresAt`).
- `refreshToken`: what renews it. It lasts 90 days from its last use.
- `device.id` and `device.scope`.

Keep them where your environment keeps secrets, for example:

```sh
export FAMILYFI_URL="$url" FAMILYFI_DEVICE_ID="<device.id>" FAMILYFI_REFRESH_TOKEN="<refreshToken>" FAMILYFI_TOKEN="<token>"
```

**Never print, log or repeat the refresh token or bearer** to the person or in files you commit.
Send `Authorization: Bearer $FAMILYFI_TOKEN` on every request.

When a request answers `401`, or the hour is nearly up, renew:

```sh
curl -sS -X POST "$FAMILYFI_URL/api/v1/auth/refresh" -H 'content-type: application/json' \
  -d "{\"refreshToken\":\"$FAMILYFI_REFRESH_TOKEN\"}"
```

It returns a new `token` **and a new `refreshToken`**:

- **Always save the new refresh token at once.** The one you sent is spent.
- Sending a spent refresh token again ends your access, because it looks like a stolen copy.
- If refresh answers `403` with `invalid_refresh` or `refresh_reused`, your access has ended. That happens when you were disconnected, unused for 90 days, or reused a spent token. Ask the person for a new pairing code. (`agent_remote` only means you are not on the home network.)

FamilyFi refuses agents that come through its remote access tunnel, which is for the household's phones.
Connect from the home network.

## 2. Learn the API

- `GET {{origin}}/openapi` (with your bearer) returns the OpenAPI 3.1 contract. It is the authority
  on paths, bodies and responses; read it before calling anything not shown here.
- `GET /api/v1/auth/session` says whose account you act as: the adult who paired you.
- `GET /api/v1/settings/household` gives the household `timezone`. Read and write times in it.

## 3. The household model

- A **group** holds network controls for a person (`kind: family`) or a collection of things
  (`kind: things`). `GET /api/v1/groups`.
- A **device** is a network client. A device in no group is **quarantined**. Assign one with
  `PUT /api/v1/devices/{mac}/assignment` and `{ "groupId": "…" }`.
- A **rule** blocks all internet (`kind: internet`), or the categories, apps and websites in its
  `filterValues` (`kind: filter`), for one or more groups, always or in named **windows**. `GET /api/v1/rules?groupId=…`.
- The household has a built-in rule whose id is `quarantine` (`builtIn: "quarantine"`, no groups):
  it blocks every quarantined device. You may pause, extend and resume it, which lets every
  unassigned device online meanwhile, so say so first. You cannot switch, edit or delete it.
- The household has a built-in rule whose id is `dns` (`builtIn: "dns"`): it stops the
  groups it covers from using DNS servers on the internet, including known encrypted DNS services, so
  their website rules can't be gotten around. The DNS servers the household's
  networks hand out and the resolvers set in FamilyFi still work. It
  never blocks the internet, so never call it a website block or offer to unblock a group for it.
  Pausing it lets those devices around website rules meanwhile, so say so first.
- The household has a built-in rule whose id is `countries` (`builtIn: "countries"`, "Block
  countries"): it stops the groups it covers from reaching servers in the countries its `countries`
  lists. It never blocks a group's internet, so never offer to unblock a group for it. You cannot
  delete or rename it.

## 4. Changing things

| To | Call |
| --- | --- |
| Block all a group's internet | `POST /api/v1/groups/{id}/block` with `{ "until": "<ISO time>" }`, or `{}` for until resumed |
| Unblock a group | `POST /api/v1/groups/{id}/unblock` with `{ "until": … }`, or `{}` until what blocks it ends |
| Lift one rule for a group alone | `POST /api/v1/groups/{id}/unblock` with `{ "ruleId": "…" }`, and optional `until` |
| End a group's block, its unblock, or one rule's lift | `POST /api/v1/groups/{id}/resume` with `{ "of": "block" }`, `{ "of": "unblock" }` or `{ "ruleId": "…" }` |
| Add time to one of them | `POST /api/v1/groups/{id}/extend`, the same with `"minutes": 30` |
| The same for one device, apart from its group | `POST /api/v1/devices/{mac}/(block\|unblock\|resume\|extend)`; `block` needs `until`, and an unblock always has an end (409 `indefinite` when what blocks it has none: send `until`) |
| Lift a rule for every group it covers | `POST /api/v1/rules/{id}/pause` with optional `until`; end it with `…/resume`, add time with `…/extend` |
| Switch a rule on or off | `POST /api/v1/rules/{id}/enable` with `{ "enabled": true }` or `false` |

A group and a device are blocked and unblocked; a rule is paused and resumed. A body with a field a
call does not know is refused (400). Any change to a group, more time or one of its rules included,
clears what its devices do on their own.

A write that changes the gateway answers with a `change` (`changeId`, `revision`). Saving is not
enforcement: poll `GET /api/v1/changes/{changeId}` until it settles, and tell the person if it
failed. A successful household sync is not proof that your change applied.

## 5. Behave like a good household guest

- **Confirm with the person before you block someone's internet, delete anything, or change a rule.**
  Say who it affects and until when, in the household timezone.
- **For a new rule, call the MCP server's `draft_rule` first**, if you have it. It saves nothing: it
  gives you the rule in plain words and a link that opens it in FamilyFi, filled in. Give the person the
  link to check and save. With full access you may make the rule yourself instead, once they say yes to it.
- Prefer the smallest change that does what was asked, and offer to undo it.
- DNS categories (`/api/v1/upstream/…`) report what an upstream resolver filters. They never
  enforce anything. A verdict of `unknown` means FamilyFi could not look; never call it open.

## 6. What you cannot do

Your scope is in `device.scope`:

- `agent:readOnly`: you may only read household state.
- `agent:rulesOnly`: you may also pause, resume, extend and switch rules, and block, unblock,
  resume and extend a group or one device; you may not make, edit or delete groups or rules, or
  move devices.
- `agent:full`: you may also manage groups, rules, devices and their
  assignment, sync, the network checkup and DNS categories.

Under any scope, you cannot reach accounts, gateway settings or resolvers, change household settings,
or manage pairing, remote access or paired devices. These answer:

| Status | `error.code` | Meaning |
| --- | --- | --- |
| 403 | `agent_scope` | Your scope does not cover this. Ask the person to do it in the web app at `{{origin}}`. |
| 403 | `agent_remote` | You reached FamilyFi through remote access with full access, which works on the home network only. Connect from the home network, or ask for a Rules only or Read only code. |
| 401 | `unauthenticated` | Your bearer expired. Renew it with your refresh token (step 1). |
| 403 | `invalid_refresh`, `refresh_reused` | From refresh: your access has ended. Ask for a new pairing code. |

To disconnect yourself, `DELETE /api/v1/paired/devices/$FAMILYFI_DEVICE_ID`.

Background on FamilyFi: <https://github.com/nickberardi/familyfi>.

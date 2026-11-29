# Home Assistant

FamilyFi works with [Home Assistant](https://www.home-assistant.io) in two ways, both from this
repository:

- **The FamilyFi integration** puts each person and group of things in Home Assistant, with a
  Blocked switch, their status, people's asks for more time, the rules, Checkup's problems in
  Repairs and FamilyFi's updates. It works with any FamilyFi on the home network.
- **The FamilyFi app** runs FamilyFi itself inside Home Assistant, with its own database, for a
  household whose Home Assistant runs Home Assistant OS. Home Assistant backs it up and updates it,
  and it connects the integration with one click.

## Run FamilyFi in Home Assistant

[![Add the FamilyFi repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fnickberardi%2Ffamilyfi)

1. Add this repository under **Settings → Apps → Install app → ⋮ → Repositories**, or with the
   button above.
2. Install **FamilyFi** and start it. Open its web UI, create your administrator and connect your
   UniFi gateway, as in [setup](setup.md).
3. Within a few minutes Home Assistant shows **FamilyFi discovered** under **Settings → Devices &
   services**. Choose **Add**: the integration connects as your administrator, with no code to copy.
   It needs the integration installed first (below).

The app publishes FamilyFi's web app on port 7001 and remote access on 7002, as the Docker install
does. Phones on the home network pair with it as they would with any FamilyFi.

**Updates.** Home Assistant offers each FamilyFi release once it is promoted to `latest`, and
installs it from **Settings → Updates**. FamilyFi's own installer (Watchtower) is not part of the
app, and Checkup leaves newer releases to Home Assistant.

If Home Assistant's sign-in ends (a restored Home Assistant backup brings back a used sign-in), the
app announces a new code within five minutes. Home Assistant asks to connect FamilyFi again under
**Settings → Devices & services**, and one click takes that code.

**Backups.** Home Assistant's backups include the app. Home Assistant stops FamilyFi for the few
seconds a backup takes, so its database is copied whole; the gateway keeps every rule in force
meanwhile. Restoring a backup brings the household back as it was then.

## Install the integration

[![Open FamilyFi in the Home Assistant Marketplace](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=nickberardi&repository=familyfi&category=integration)

Install **FamilyFi** from the Marketplace (built into Home Assistant from 2026.11; HACS on 2026.10),
with the button above, and restart Home Assistant.

With the FamilyFi app, Home Assistant then finds FamilyFi on its own. For FamilyFi on its own
computer, add the integration under **Settings → Devices & services → Add integration → FamilyFi**:

1. In FamilyFi, sign in as yourself (not the recovery admin) on the home network, open **Pair
   Device**, choose **Connect an agent**, then **Home Assistant**, and **Show code**.
2. **Open Home Assistant** adds FamilyFi there; paste the pairing code into it.

Home Assistant connects as an agent acting for you. It works on the home network only: FamilyFi
refuses agents over remote access. Removing the integration disconnects it from FamilyFi, and
removing Home Assistant on Pair Device ends its sign-in, after which Home Assistant asks for a new
code.

## What it adds

Each person and group of things is a device, under the FamilyFi server's device:

| Entity | What it does |
| --- | --- |
| **Blocked** switch | On pauses all internet for the group, as the card's Block button does. Off unblocks it, as Unblock does. |
| **Status** | Blocked, Unblocked or Online, as the group's card says. |
| **Ask waiting** | On while the person's ask for more time waits for an answer, with who asked, for what and for how long. |
| **Ask** event | Fires once for each new ask, for automations. |

The server's device has a switch for each rule (on and off for every group it covers), **Run
Checkup**, Checkup's notes, and FamilyFi's update when FamilyFi runs on its own computer.

**Actions**, each on a group's Blocked switch: `familyfi.pause` and `familyfi.unblock` (for a time
or until someone changes it), `familyfi.extend` and `familyfi.resume` a pause,
`familyfi.allow_rule` lifts one rule for the group, and `familyfi.answer_ask` and
`familyfi.decline_ask` answer a person's ask as you would in the FamilyFi app: a yes sends what the
group card's **Unblock** sends now. Give them `ask_id` to answer only that ask, as the phone
blueprint does, so an old notification never answers a newer one.

The **Status** sensor and the **Blocked** switch show the card as FamilyFi draws it, which needs
FamilyFi 2.2.0 or later; with an older FamilyFi, Repairs asks you to update it.

**Repairs.** Each problem Checkup finds is a repair in **Settings → Repairs**, with a link to Checkup.
It goes away when Checkup no longer finds it; dismiss or fix it in FamilyFi.

## On your phone

These blueprints send FamilyFi to your phone through the Home Assistant app:

| Blueprint | |
| --- | --- |
| [Asks on your phone](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fnickberardi%2Ffamilyfi%2Fblob%2Fmain%2Fhome-assistant%2Fblueprints%2Fautomation%2Ffamilyfi%2Fask.yaml) | A person's ask, with **30 minutes**, **1 hour** and **Not now**. It leaves your phone once the ask is answered anywhere. |
| [Checkup problems on your phone](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fnickberardi%2Ffamilyfi%2Fblob%2Fmain%2Fhome-assistant%2Fblueprints%2Fautomation%2Ffamilyfi%2Fcheckup.yaml) | A new Checkup problem, opening Repairs. |
| [Update on your phone](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fnickberardi%2Ffamilyfi%2Fblob%2Fmain%2Fhome-assistant%2Fblueprints%2Fautomation%2Ffamilyfi%2Fupdate.yaml) | A newer FamilyFi, opening Updates. |

## For contributors

| Path | |
| --- | --- |
| `custom_components/familyfi` | The integration. The Marketplace installs this folder; `hacs.json` names it. |
| `home-assistant/familyfi` | The app: `config.yaml`, and a `Dockerfile` that adds PostgreSQL 18 to a FamilyFi release image. |
| `repository.yaml` | Makes this repository an app repository. |
| `home-assistant/blueprints` | The phone blueprints. |
| `src/server/home-assistant-app.ts` | Inside the app, announces FamilyFi to Home Assistant with a pairing code for the first personal administrator, renewed until claimed. |
| `tests/home_assistant` | The integration's tests, with Home Assistant's own test harness. |

The integration uses only FamilyFi's public API, as an `agent:full` paired device
([API](api.md)). Its display of a group follows FamilyFi's [group states](group-states.md).

Run its checks with Python 3.14:

```sh
python3.14 -m venv /tmp/familyfi-ha && /tmp/familyfi-ha/bin/pip install -r tests/home_assistant/requirements.txt
/tmp/familyfi-ha/bin/ruff check && /tmp/familyfi-ha/bin/ruff format --check
/tmp/familyfi-ha/bin/python -m pytest -c tests/home_assistant/pytest.ini tests/home_assistant
```

CI runs them in the `home-assistant` job. When Promote moves `latest`, the Home Assistant app
workflow builds `ghcr.io/nickberardi/familyfi-home-assistant:<version>` from that release's image by
digest, and opens a PR raising the app's and the integration's version to it
(`scripts/ci/home-assistant-version.mjs`). Home Assistant offers the update once that PR merges.

# Home Assistant

FamilyFi works with [Home Assistant](https://www.home-assistant.io) through the FamilyFi
integration and the FamilyFi app, which live in
[familyfi-home-assistant](https://github.com/nickberardi/familyfi-home-assistant). Its README says
how a household installs them and what they add. This page is FamilyFi's side.

## What FamilyFi provides

- **Its own kind of paired device.** The integration pairs as `home-assistant`, holding one scope,
  `home-assistant:full`, from **Pair Device → Connect Home Assistant** (the dropdown beside Pair a
  device), which shows the code with links to install the integration and open Home Assistant. A
  link straight to it is `/pair?connect=home-assistant`. It may do what an agent with full access
  does, and also answers a person's ask by its `askId` and says Not now, reads whether FamilyFi's
  installer is set up, and installs an update ([API](api.md)). It is not an agent: it never speaks
  MCP, and it works on the home network only.
- **The group card's status.** `GET /api/v1/groups?include=status` gives each group its card as
  FamilyFi draws it ([group states](group-states.md)): badge, status line, the Blocked switch,
  what Unblock does, whether all internet is off, and each category, app or website rule covering
  the group by its own name with whether it blocks now, so Home Assistant shows "Internet blocked"
  apart from "Streaming TV blocked". The integration shows these as they are, so it carries no copy of FamilyFi's
  display rules. It needs API 2.2.0; it shows the internet and rule sensors only when the card
  status carries `internet` and `rules`, since 2.2.1 pre-releases built before them leave them out.
- **Inside the app** (`FAMILYFI_HOME_ASSISTANT_APP=1`, set by the app's image, with Home
  Assistant's `SUPERVISOR_TOKEN`), `src/server/home-assistant-app.ts` announces FamilyFi to Home
  Assistant through Supervisor discovery, with a Home Assistant pairing code for the first personal
  administrator (never the recovery account). It keeps at most one such code, makes none while Home
  Assistant is signed in, and announces a fresh one within five minutes once Home Assistant's
  sign-in ends. Home Assistant updates FamilyFi there, so FamilyFi's updater and its newer-release
  Checkup problem are off ([setup](setup.md)).

## Releases

When Promote moves `latest`, its `home-assistant` job sends familyfi-home-assistant the release's tag
and image digest (`RELEASE_PR_TOKEN`, with contents: write on that repository). That repository
builds the app's image from this exact image and opens a pull request raising the app's version. Home
Assistant offers the update once the operator merges it. The integration has its own version and releases.

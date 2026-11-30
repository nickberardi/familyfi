# Security

## Reporting a vulnerability

Report it privately through a [GitHub security advisory](https://github.com/nickberardi/familyfi/security/advisories/new) on this repository. You can also email support@getfamilyfi.com with "Security" in the subject. Please do not open a public issue, pull request or discussion. Replies come on the advisory or by email, and a fix is published with a new release before the advisory is made public.

Do not include UniFi API keys, household exports or dumps, or `.env` contents in a report or an issue. Remove credentials and IP addresses from logs first.

## In scope

- The FamilyFi server and web app in this repository, and the image published at `ghcr.io/nickberardi/familyfi`.
- The FamilyFi app on iPhone, iPad, Mac, Apple Watch, Android and Wear OS ([familyfi-mobile](https://github.com/nickberardi/familyfi-mobile)), FamilyFi Me ([familyfi-mobile-me](https://github.com/nickberardi/familyfi-mobile-me)), and how each pairs with and connects to a server.
- Remote access through FamilyFi's remote access port, and the Cloudflare tunnel FamilyFi can run for a household.

These are out of scope: the public demo's published sign-in (demo.getfamilyfi.com resets every night, and its changes are locked), weaknesses in UniFi, Docker or Cloudflare themselves, and anything that needs an administrator's own password or UniFi API key.

## Supported versions

Security fixes go into the newest release on the `latest` tag. Keep automatic updates on, or install the newest release from the Updates card in **Settings → Maintenance**. A household pinned to an older line with `FAMILYFI_UPDATE_TAG` gets a fix only if that line is patched.

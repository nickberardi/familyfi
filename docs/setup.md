# Setup

FamilyFi is one Next.js application (web/PWA plus `/api/v1`) and PostgreSQL. UniFi credentials are stored encrypted in the database, not in environment variables, after you paste a key in first-time setup or Settings.

## Environment

Copy `.env.example` to `.env` and set what you need. This is every setting FamilyFi reads; nothing else in the environment changes how it runs.

### The app

| Variable | Default | Purpose |
| --- | --- | --- |
| `FAMILYFI_MODE` | `prod` | `prod`, `dev`, `test` or `demo`; see [Modes](#modes). |
| `FAMILYFI_DEFAULT_PASSWORD` | generated | Password for username `admin`. Generated on first setup if missing. Printed in the server log at every startup. Change it in `.env` to pick your own; the new value takes effect when FamilyFi restarts, and signs out every browser signed in with the old one. |
| `FAMILYFI_ENCRYPTION_KEY` | generated | Encrypts the UniFi API key at rest. Generated on first setup if missing or invalid. Back this up with the database; rotating it makes a stored UniFi key unreadable. |
| `FAMILYFI_DEMO_URL` | none | `demo` only. The demo's public HTTPS origin, published as the phones' route ([demo mode](operations.md#demo-mode)). |
| `FAMILYFI_DEMO_ANALYTICS_TOKEN` | none | `demo` only. A Cloudflare Web Analytics site token; every page then loads Cloudflare's beacon ([demo mode](operations.md#demo-mode)). Ignored in every other mode. |
| `FAMILYFI_FLAGS` | none | Features that are still off by default, separated by commas. `filter-rules` turns on filter rules. |
| `FAMILYFI_REMOTE_ACCESS_PORT` | `7002` | The remote access port: the phone-only gateway, published by the Compose file, for a route the household runs (a port forward, reverse proxy, Tailscale or its own tunnel) to point at. It closes every connection unanswered until Remote access publishes such a route (see [Remote access with a sidecar container](#remote-access-with-a-sidecar-container)). |
| `FAMILYFI_HOME_PORT` | `7003` | The home port: the phone-only gateway over HTTPS, published by the Compose file, with a self-signed certificate FamilyFi makes once and keeps (encrypted with `FAMILYFI_ENCRYPTION_KEY`). Phones trust it by its pin, which the pairing code carries, so it needs no domain. Once **In-home access** has an address, FamilyFi keeps a home route at that address's host on this port, on whatever Remote access publishes: phones pair over it with Remote access Off, and pick up a new Remote access address whenever they are on home Wi-Fi. It closes every connection unanswered while there is no home route. Installing an update from FamilyFi keeps the Compose file an install started with, so one from before 2.2 doesn't publish this port until it is added by hand; Checkup's `home_port` problem says so when the port refuses FamilyFi itself at the home route's host. |
| `FAMILYFI_TRUSTED_PROXIES` | none | Reverse proxies in front of the web port, as addresses or CIDRs separated by commas (for example `10.0.0.0/8, 192.168.1.2`). Sign-in throttling counts failures per client address; FamilyFi takes that address from the connection itself, and believes an `X-Forwarded-For` address only when the proxy that added it is loopback or listed here. Unlisted, every sign-in through a proxy counts as the proxy's address. A proxy on the same Docker host usually connects from the bridge gateway (such as `172.17.0.1`), not loopback, so list that. |
| `FAMILYFI_ALERTS_RELAY_URL` | `https://push.getfamilyfi.com` | Where [phone alerts](operations.md#phone-alerts) are sent, once an administrator turns them on. Set it only for a relay of your own or a local test relay. |
| `FAMILYFI_LOOKUP_URL` | `https://tunnel.getfamilyfi.com` | Where FamilyFi publishes its signed routes for [finding home](operations.md#finding-home-through-familyfi), unless an administrator turns that off. Set it only for a lookup service of your own or a local test Worker. In `dev` and `test`, FamilyFi publishes only when it names another service. |
| `FAMILYFI_HOME_ASSISTANT_APP` | none | Set to `1` only by the [Home Assistant app](home-assistant.md)'s image: Home Assistant updates FamilyFi there, so the updater and the newer-release Checkup problem are off, and FamilyFi announces itself to Home Assistant with a pairing code (it needs Home Assistant's `SUPERVISOR_TOKEN` too). |
| `FAMILYFI_HOST_MAC` | none | The MAC address of the computer FamilyFi runs on, which the install step records (README's Install). FamilyFi never blocks that computer, so its remote access, alerts and updates keep working whatever the rules say ([API](api.md#the-computer-familyfi-runs-on)). Unset, FamilyFi finds it from the address it is opened at, and Devices lets an administrator change it. A value that isn't a MAC address is ignored. |
| `FAMILYFI_UPDATER_URL` | `http://watchtower:8080` | Where Watchtower's HTTP API answers, when it is not the Compose service (see [Automatic updates](#automatic-updates)). |
| `PORT` | `3000` (`7001` in the image) | The port the server listens on. |
| `NODE_ENV` | set by Next.js | `production` under `next start` and in the image. Only `prod` and `demo` start in production, and `test` when `CI` is set. |

The app reads no UniFi settings from the environment; the UniFi key lives in Settings. `UNIFI_MOCK` is no longer read; startup warns when it is set.

### Database

`DB_*` settings are FamilyFi's own choice of database; `POSTGRES_*` settings configure the PostgreSQL it uses.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DB_MODE` | `bundled` | `bundled` (app + PostgreSQL via `docker/docker-compose.yml`), `external` (use `DB_HOST`), or `memory` (an in-memory database, `dev` and `test` only; `demo` always uses it). |
| `DB_HOST` | `127.0.0.1` | PostgreSQL's host for `external`. |
| `POSTGRES_PORT` | `5432` (`5433` in memory) | PostgreSQL's port. In Compose it is only the host's published port, bound to `127.0.0.1`; the app container always uses 5432. |
| `POSTGRES_DB`, `POSTGRES_USER` | `familyfi` | Database and user. |
| `POSTGRES_PASSWORD` | none | Required, except in memory. |
| `DB_SSL_MODE`, `DB_SSL_ROOT_CERT` | off | Optional TLS for external PostgreSQL (`require`, `verify-full`, …). |

Prisma's `DATABASE_URL` is derived from these, with credentials URL-encoded. Do not set it by hand or treat a hand-written one as the source of truth.

### Docker Compose

Read by `docker/docker-compose.yml` (and `docker-compose.dev-db.yml`), not by the app.

| Variable | Default | Purpose |
| --- | --- | --- |
| `FAMILYFI_PORT` | `7001` | The host port `make docker-up` publishes. |
| `FAMILYFI_UPDATE_TAG` | `latest` | The tag of `ghcr.io/nickberardi/familyfi` the app runs and Watchtower follows: `latest` gets releases once they are promoted, `next` every release as soon as it is built, a line such as `0.38` that line's promoted releases ([tracks](operations.md#tracks)). Compose passes it into the app too, so the update check offers that tag's releases. The update check reads blank, missing or any other value as `latest`, and Checkup flags a value it doesn't know. |
| `APP_CONTAINER_NAME`, `POSTGRES_CONTAINER_NAME`, `WATCHTOWER_CONTAINER_NAME` | `familyfi-app`, `familyfi-postgres`, `familyfi-watchtower` | Container names. |
| `APP_DATA_VOLUME_NAME`, `POSTGRES_VOLUME_NAME`, `UPDATER_VOLUME_NAME` | `familyfi-app_data`, `familyfi-postgres_data` (`familyfi-dev-postgres_data` for the dev database), `familyfi-updater_data` | Volume names. The updater volume holds only the token FamilyFi and Watchtower share. |
| `POSTGRES_DATA_PATH` | `/var/lib/postgresql` | Where the PostgreSQL volume mounts. |

### Development and tests only

Never part of a deployment.

| Variable | Purpose |
| --- | --- |
| `KILL_PORT` | `1` stops whatever holds the dev port without asking; `0` never does. Unset, `make dev` asks. |
| `SKIP_DB_PREPARE` | Skips what `with-env.mjs` does before a command: wait for PostgreSQL, `prisma generate` outside production, and `prisma migrate deploy`. |
| `CLOUDFLARED_BIN` | Points integration tests at a stand-in `cloudflared`. |
| `CLOUDFLARE_API_URL` | Points integration tests at a stand-in Cloudflare API, which FamilyFi calls only to remove the DNS records of its own old tunnels. Honoured only on this machine (`localhost`, `127.0.0.1`). |
| `CI` | Lets the production build start in `test` mode, as CI's browser tests run it. |
| `BASE_REF`, `BREAKING_API_APPROVED`, `API_OVERRIDE` | The OpenAPI checks' base branch and the `breaking_api` and `api_override` labels. |

`FAMILYFI_DATABASE_SERVED` is set by the in-memory launcher for the command it runs, so a second database is not started; never set it yourself.

## Local development

1. Install Node.js 26+ and pnpm 10. `.node-version` names the version CI and the Docker image use; `nvm`, `fnm` and similar tools read it.
2. Install Docker if you want `make setup` to start PostgreSQL for you.
3. `cp .env.example .env` and set `POSTGRES_PASSWORD`. Recovery password and crypto secrets are written into `.env` on first setup if they are missing. The server log prints them as `username: admin` and `password:`.
4. `make setup` then `make dev`. `make dev` waits for PostgreSQL, applies pending Prisma migrations, regenerates the database client, then starts Next. The first start can take a few extra seconds. If port 3000 is already taken, `make dev` asks whether to kill that process.
5. Open http://localhost:3000. With `FAMILYFI_MODE=dev` the mock gateway is already saved, so sign in as `admin`; a household with no gateway key opens first-time setup instead, which hands over the admin password and signs you in.

`make setup` will not overwrite an existing `.env`.

### Modes

`FAMILYFI_MODE` names the kind of work a process does, and each mode fixes four things:

| Mode | Gateway | Database | Data | Configuration |
| --- | --- | --- | --- | --- |
| `prod` (default) | the household's UniFi gateway | PostgreSQL | the household's | open |
| `dev` | the UniFi mock | PostgreSQL, or in memory with `DB_MODE=memory` | the seed household | open |
| `test` | the UniFi mock | as `dev`; `scripts/test.py` gives each run its own | the seed household, or each test's | open |
| `demo` | the UniFi mock | in memory, always | the seed household, reset nightly | locked ([demo mode](operations.md#demo-mode)) |

Under `NODE_ENV=production` only `prod` and `demo` start, and `test` under CI (the browser tests run the production build); anything else stops startup with a message. Mocks do not prove firewall enforcement.

### Dummy household (no UniFi console)

Set `FAMILYFI_MODE=dev` in `.env` and restart `make dev`. The app fakes the Network Integration API with synthetic fixtures and encrypts the dummy key `mock-unifi-key` so Settings looks connected. It seeds a household with something in every state (`src/server/dev-household.ts`): Nick and Melinda (adults), Betsy and Abby (teens) and Cassie (a child, paused); TV, Computers, Games (with an allowance) and Servers; devices for each, some offline and three unassigned; rules of every kind, one of them paused; and category reports through Cloudflare for Families (`https://family.cloudflare-dns.com/dns-query`), with a seeded result for every category but Video. The probe stays off so those results are not replaced. Sign in as `admin` or `nick` (same `FAMILYFI_DEFAULT_PASSWORD`). The household, rules and devices are seeded only into a database with no people in it, and the mock connection and resolver only while no UniFi key is saved, so an existing development database keeps what it has; missing category results are added back on every start. Use this for UI work (adding a user, jittery buttons, layout). Set `FAMILYFI_MODE=prod` (or remove it) before pointing at a real gateway.

Add `DB_MODE=memory` to run without PostgreSQL or Docker: `make dev` starts an in-memory database with the server, applies the migrations and seeds it, and nothing is kept when the server stops.

If Docker is unavailable, run PostgreSQL yourself, point `DB_*` at it, then `make db-migrate`.

Phones on the LAN should use the host's LAN address, not `localhost`. HTTPS is required for a deployed PWA and for secure cookies in production.

## Authentication

- Username `admin` is reserved and cannot be removed through household administration.
- Adults granted admin access get personal usernames and passwords. Those names cannot be `admin`.
- Only administrators use FamilyFi: an adult without admin access is like a child or teen, with no sign-in, session or paired device. Every administrator is trusted with the whole household: accounts, household settings, the UniFi connection, paired devices and remote access. Turning an adult's admin off signs them out and removes their paired devices and pending invites. `tests/integration/authorization-matrix.test.ts` holds each route to this.
- Children, teens, and Things groups do not receive logins.
- Browser sessions use an httpOnly cookie plus a CSRF cookie. A phone joins by claiming an administrator-generated, five-minute invite code (scanned as a QR or pasted) at `POST /api/v1/paired/invites/{id}/claim`, which signs it in as the adult the administrator chose; later requests send `Authorization: Bearer`. Phones never sign in with a password, and a bare server address cannot enroll one.
- Five failed attempts in 15 minutes, per username or IP, are rejected with HTTP 429. The IP is the address that connected, or the client a proxy in `FAMILYFI_TRUSTED_PROXIES` reports; an `X-Forwarded-For` from anyone else is ignored.
- Browser sessions last 30 days unless revoked (password change, access removal, or logout). A paired phone or Watch holds a one-hour bearer that it renews with a refresh token, which lasts 90 days from its last use and ends the same ways, or when the device is revoked.

Email magic links and self-serve email reset from the sign-in prototype are not implemented. Create personal adult accounts with `POST /api/v1/accounts` (adult Family group only). Recovery `admin` cannot be removed; change its password via `FAMILYFI_DEFAULT_PASSWORD` in `.env`.

## UniFi connection (application)

Paste the Network Integration API key in first-time setup, which opens after sign-in while no key is saved, or in Settings (`PUT /api/v1/settings/unifi`). The app encrypts it with `FAMILYFI_ENCRYPTION_KEY`. For a local console with a private CA, send `tlsInsecure: true`. Choose `manageAllNetworks: true` or `managedNetworkIds: ["…"]` so discovery/quarantine only watch those VLANs; the default is none until you pick.

With `FAMILYFI_MODE=dev` (never in production), Settings Test/Save talk to the in-process mock. A dummy key of at least 8 characters is enough; the seeded household already uses `mock-unifi-key` and `https://127.0.0.1/proxy/network/integration`.

## Remote access with a sidecar container

The easiest remote access is built in: **Pairing → Pair Device → Remote access** (a quick tunnel, or
FamilyFi's Cloudflare tunnel on your own domain). Use a sidecar instead when you already run
Tailscale, or want a VPN or reverse proxy in front of FamilyFi. Set it up with the wiki guide, then
choose **Tailscale** or **My domain** and enter its HTTPS address:

- [My domain: VPN or reverse proxy](https://github.com/nickberardi/familyfi/wiki/Remote-access-home-network)
  — including a Caddy sidecar next to FamilyFi.
- [Tailscale](https://github.com/nickberardi/familyfi/wiki/Remote-access-Tailscale) — a Tailscale
  Serve sidecar; phones in your tailnet reach `https://familyfi.<your-tailnet>.ts.net`.

- [Your own Cloudflare Tunnel](https://github.com/nickberardi/familyfi/wiki/Remote-access-Cloudflare-Tunnel)
  — a `cloudflared` sidecar on your domain, optionally behind Cloudflare Access (below).

Anything reachable from the internet must point at FamilyFi's **remote access port**, the
phone-only gateway (`FAMILYFI_REMOTE_ACCESS_PORT`, 7002 by default: `http://app:7002` from a sidecar,
or the host's port 7002 for a router port forward or a reverse proxy elsewhere), never the app itself
on 7001, which would put the web admin and its sign-in page on the internet. The Compose file
publishes it on the host, but it closes every connection without answering until **Pair Device →
Remote access** publishes a route you run. It opens in every mode but the demo, which is reached
through its own public route; outside the container (`make dev`) it listens on the machine's port
7002 the same way.

### Cloudflare Tunnel you run

A tunnel you manage in the Cloudflare dashboard (**Networking → Tunnels → Create a tunnel**, then
choose **Docker**). Copy only the token from the command the dashboard shows. In `.env`, set
`CLOUDFLARE_TUNNEL_TOKEN` to that token, and add the service:

```yaml
  cloudflared:
    image: cloudflare/cloudflared:2026.11.2
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN:?Set CLOUDFLARE_TUNNEL_TOKEN in .env}
    depends_on:
      - app
```

Select the tunnel, then **Routes → Add route → Published application**: set your hostname (for
example `familyfi.example.com`) and **Service URL** `http://app:7002`. Then on **Pair Device** choose **Cloudflare → Advanced** and enter
`https://familyfi.example.com`. FamilyFi never sees the tunnel token: it lives only in your `.env`
and the sidecar. To put Cloudflare Access in front of it, see
[operations](operations.md#your-own-cloudflare-tunnel-and-cloudflare-access-advanced).

Pin image tags (a `cloudflared` release) rather than `latest`, so an upgrade happens when you
choose it.

## Automatic updates

Settings' Maintenance tab installs a newer release, now or on a schedule (Sunday at midnight by default, in
the household's time zone), through [Watchtower](https://github.com/nicholas-fedor/watchtower), a
sidecar that holds the Docker socket so FamilyFi never does. `docker compose up -d` starts it with
FamilyFi; there is nothing to set up. To run without it, start only `db` and `app`
(`docker compose -f docker/docker-compose.yml up -d db app`); the Maintenance tab then says to update by
hand, and neither Install nor the schedule does anything until Watchtower answers.

The `watchtower` service in [docker-compose.yml](../docker/docker-compose.yml) is the maintained fork
(the original `containrrr/watchtower` was archived in December 2025), at its `latest` tag. It updates
only containers labelled `com.centurylinklabs.watchtower.enable=true`, which is the app alone, polls
nothing on its own and publishes no port: FamilyFi calls its `POST /v1/update` and reads its
`/v1/history` over the Compose network.

They share a token that FamilyFi generates. The app's entrypoint writes 32 random bytes to `token` in
the updater volume (`familyfi-updater_data`) before anything starts, and never rewrites it
([`ensure-updater-token.mjs`](../scripts/runtime/ensure-updater-token.mjs)). The app mounts the
volume read-write; Watchtower mounts it read-only and reads the token from the file
(`WATCHTOWER_HTTP_API_TOKEN=/run/familyfi-updater/token`). Watchtower starts only once the app's
healthcheck sees the file, because it would take a path it cannot open as the token itself. The
Maintenance tab counts the updater as set up only once Watchtower answers with that token.

Before it replaces the app, Watchtower runs the app's pre-update hook,
[`pre-update-backup.sh`](../scripts/runtime/pre-update-backup.sh). The hook dumps the database to
`/var/lib/familyfi/data/backups` and keeps the newest three. When the dump fails it exits 75 and
Watchtower skips the update, so FamilyFi keeps running the release it has; Watchtower's history counts
that as a failure, which the Maintenance tab reports.

Watchtower pulls the tag the app runs, `FAMILYFI_UPDATE_TAG` (`latest`, the default, `next` or a line
such as `0.38`, which installs only promoted releases of that line). A tag only this machine has, such
as the `rollback` one from [when an update fails](operations.md#when-an-update-fails), reports **not
installed** on the Maintenance tab. A container created outside this Compose file can use the same sidecar: give it the labels and
the updater volume of the `app` service, give Watchtower the volume read-only, and set
`FAMILYFI_UPDATER_URL` to where Watchtower answers.


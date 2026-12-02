<p align="center">
  <img src="public/brand/shield-family.png" alt="" width="88">
</p>

<h1 align="center">FamilyFi</h1>

<p align="center">
  <strong>Set your family's internet rules on the UniFi network you already have, and your gateway keeps them.</strong>
</p>

<p align="center">
  <a href="https://demo.getfamilyfi.com"><strong>Try the live demo</strong></a> ·
  <a href="#install">Install</a> ·
  <a href="https://github.com/nickberardi/familyfi/wiki">User guide</a> ·
  <a href="https://getfamilyfi.com">getfamilyfi.com</a>
</p>

FamilyFi lets you set rules the way your family talks about them, like bedtime or homework hours, and has your UniFi gateway keep them. Block the internet for anyone from a browser at home or the FamilyFi app on iPhone, iPad, Mac, Apple Watch and Android. Your kids can see their own rules, and ask you for more time, with FamilyFi Me on their iPhone or iPad.

![FamilyFi on the web, iPhone and Apple Watch](docs/images/familyfi-apps.png)

## What you can do

- **People and Things.** Put everyone's phones, tablets and consoles into a group for that person. Things like the living room TV or the smart home kit get groups of their own.
- **Set rules with schedules.** Turn off all internet, or only video, social media, gaming, certain apps or certain websites. Do it always, or only at times like *Bedtime* or *Homework* on school days until six.
- **Block and unblock.** Block the internet for dinner, for an hour or until you unblock it. Or let a family member back online for a while during a rule. You can always see who blocked it and until when.
- **Catch new devices.** New phones and tablets show up as unassigned. Turn on quarantine and they stay offline until you say whose they are.
- **Let your kids ask.** With [FamilyFi Me](https://github.com/nickberardi/familyfi/wiki/FamilyFi-Me) on your child's iPhone or iPad, they see what's blocked and until when, and ask you for more time. You answer from the FamilyFi app or the web. Turn on Screen Time there and their internet rules block the phone's apps away from home too. A pause or a yes you give while they're out reaches the phone the next time they open FamilyFi Me.
- **Hear about it.** The FamilyFi app can alert you to things such as a new device, a gateway FamilyFi can't reach, or your child asking for more time. Each alert is locked so only your device can read it.
- **Check on things.** Checkup points out anything that needs a look, such as a phone using a private Wi-Fi address that could slip out of its rules.

![The Family page: each family member's status, rules and devices at a glance](docs/images/web-family.png)

![The Rules page: what is blocked, when, and for whom](docs/images/web-rules.png)

## How it works

FamilyFi runs on a small computer in your home and connects to your UniFi console. It turns your rules into firewall policies on the gateway, so the gateway does the blocking.

- Schedules live on the gateway itself, so bedtime still starts on time while FamilyFi restarts or updates.
- FamilyFi only changes the policies it creates. Anything you set up yourself in UniFi is never changed, turned off, deleted or reordered.
- There is no FamilyFi cloud account. Your information is stored on your own computer, and your UniFi key is stored encrypted. Alerts, if you turn them on, pass through FamilyFi's push relay, locked so only your device can read them.
- Only the adults you make admins can sign in. Nobody else gets a FamilyFi login. FamilyFi Me on your child's phone shows their own rules and changes nothing.

## What you need

- A **UniFi console** running UniFi Network 10.4.57 or later, such as a Cloud Gateway, Dream Machine or Dream Router.
- A **computer at home that stays on and runs Docker**: a mini PC, a NAS with Docker, a Raspberry Pi 4 or 5, or a home server. Don't install FamilyFi on the UniFi gateway itself.
- About **ten minutes**.

## Install

On that computer, run:

```bash
# Get FamilyFi
mkdir familyfi && cd familyfi
curl -fsSLO https://raw.githubusercontent.com/nickberardi/familyfi/main/docker/docker-compose.yml
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env
echo "FAMILYFI_HOST_MAC=$(cat /sys/class/net/$(ip route show default 2>/dev/null | awk '{print $5; exit}')/address 2>/dev/null)" >> .env
docker compose up -d
# Open http://<your-host>:7001
```

This makes a `familyfi` folder, downloads FamilyFi into it, makes a random password for its database, notes which computer it's on so your rules never block FamilyFi itself, and starts it. You never need to type that password, but keep the `.env` file.

Then open **http://&lt;your-host&gt;:7001** in a browser, where *your-host* is that computer's address, for example `http://192.168.1.20:7001`. Keep this address on your home network; don't forward it from your router.

The [install guide](https://github.com/nickberardi/familyfi/wiki/Install) covers changing the port, stopping and starting, and finding your admin password again.

## First-time setup

FamilyFi walks you through six short steps the first time you open it:

1. **Save your admin sign-in.** Copy the built-in admin password into your password manager. It's how you get back in if you ever lose every other account.
2. **Connect your gateway.** In UniFi Network, create an API key under **Settings → Control Plane → Integrations**, then paste it into FamilyFi with your console's address.
3. **Pick networks to watch.** Rules and schedules apply to devices on the networks you choose, such as your main and family Wi-Fi.
4. **Add your household.** Add the people in your home. Everyone set as **Teen** or **Child** gets rules, not logins.
5. **Create your login.** Pick which adult you are and choose a password. You sign in with it from then on, and your phone pairs as you. Setting FamilyFi up for another family? Choose **I'm setting this up for them** and skip it.
6. **Turn on suggested schedules.** Common starting points, like bedtime for kids (set as **Teen** or **Child**). Turn on the ones that fit and adjust the times later.

<p align="center">
  <img src="docs/images/web-setup.png" alt="First-time setup, connecting the UniFi gateway" width="520">
</p>

Next, open **Devices** and put each device in the right group. The [first-time setup guide](https://github.com/nickberardi/familyfi/wiki/First-time-setup) has more detail on every step, including restoring a household you exported from another install.

## Get the app

Get the FamilyFi app for iPhone, iPad, Mac and Apple Watch from the [App Store](https://apps.apple.com/app/id6819889209), and for Android and Wear OS through the [Google Play beta](https://getfamilyfi.com/android/). For your child's iPhone or iPad, get [FamilyFi Me on the App Store](https://apps.apple.com/app/id6836159703).

To connect it, open **Pair Device** in FamilyFi and scan the code with the app. Your Apple Watch pairs through your iPhone, with nothing to scan. Before you pair, choose how your phone reaches home under **Pair Device → Remote access**. FamilyFi pairs a phone only once remote access is on. The [phone and Watch guide](https://github.com/nickberardi/familyfi/wiki/Phone-and-Watch-app) explains each choice. Nobody can sign in with a password from outside your home. Only devices you paired can get in. To set up FamilyFi Me on your child's phone, open **Pair FamilyFi Me**. The [FamilyFi Me guide](https://github.com/nickberardi/familyfi/wiki/FamilyFi-Me) walks through it.

## Updates and backups

FamilyFi tells you when a new version is ready. You install it from **Settings → Maintenance**, or let it install on a schedule you choose. It backs itself up before every update, and your gateway keeps your rules running while it restarts. You can also download your whole household as one file from **Settings → Maintenance → Backup**. See [updates and backups](https://github.com/nickberardi/familyfi/wiki/Updates-and-backups).

## User guide

The [user guide](https://github.com/nickberardi/familyfi/wiki) covers everything after setup:

- [Install](https://github.com/nickberardi/familyfi/wiki/Install) and [first-time setup](https://github.com/nickberardi/familyfi/wiki/First-time-setup)
- [Family, Things and devices](https://github.com/nickberardi/familyfi/wiki/Family-Things-and-devices), including quarantine for new devices
- [Rules, schedules, block and unblock](https://github.com/nickberardi/familyfi/wiki/Rules-schedules-pause-and-allow)
- [Checkup](https://github.com/nickberardi/familyfi/wiki/Checkup) and [category reports](https://github.com/nickberardi/familyfi/wiki/Category-reports)
- [Phone and Watch app](https://github.com/nickberardi/familyfi/wiki/Phone-and-Watch-app), alerts, Siri, and reaching home when you're out
- [FamilyFi Me](https://github.com/nickberardi/familyfi/wiki/FamilyFi-Me), for a family member's iPhone or iPad
- [Updates and backups](https://github.com/nickberardi/familyfi/wiki/Updates-and-backups)
- [Troubleshooting and FAQ](https://github.com/nickberardi/familyfi/wiki/Troubleshooting-and-FAQ)

## Getting help

Stuck, or found a bug? Open a [GitHub issue](https://github.com/nickberardi/familyfi/issues). Please remove passwords, API keys and IP addresses from anything you paste. Report security problems privately as described in the [security policy](SECURITY.md).

## License

FamilyFi is **free for your own household**. It is **source-available** under the [Business Source License 1.1](LICENSE): you can read the code and run it for one household network that you or that household control. Hosting, selling or offering it to other households, including as a managed service, needs a commercial license from Nick Berardi. Each version becomes GPL v3 or later four years after its release. Details are in [licensing](docs/licensing.md).

## For developers

Building from source, the API, and how to contribute are in [CONTRIBUTING.md](CONTRIBUTING.md).

---

FamilyFi is an independent project and is not affiliated with, endorsed by, or sponsored by Ubiquiti, Inc. Ubiquiti, UniFi, UDM, and Cloud Key are trademarks or registered trademarks of Ubiquiti, Inc.

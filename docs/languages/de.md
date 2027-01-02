# German word list

The words FamilyFi uses in German, on every screen, in alerts and in what the server says. Read it
before you add or change an entry in `src/i18n/de/`. The voice is the one in [voice.md](../voice.md).
There is one German for every German-speaking region, and a note in a row where a region says it
differently.

Each word has its meaning in English (the gloss), one example with its meaning, and what not to use.
Where two good words compete, the last column says why this one was chosen.

## How to write

- **Say du, in lower case,** to parents and children alike: du, dein, dir, dich. Never Sie or Ihr as an
  address. Never start a sentence with "Sie" or "Ihre" for "they", "she" or "their" either, which reads as the
  address: name the thing again, or write "Diese" or "Deren".
- **Buttons are infinitives:** "Blockieren" (block), "Gerät koppeln" (pair device). An instruction in a
  sentence speaks to the reader: "Wähle eine Gruppe" (choose a group).
- **Quote with „ and “.** Quote the name of a page, button or switch in a sentence: Unter „Regeln“ (under
  Rules).
- **Write ß as in Germany:** schließen, außer, heißen. Readers in Switzerland know it.
- **No star, colon or doubled forms** (Nutzer*in, Nutzer:in, Nutzerinnen und Nutzer). Use a neutral
  word: Person, Familienmitglied, Kind, Eltern, Konto, alle. "Admin" serves everyone.
- **A space before …** when it follows a whole word: "Für …" (for…), "Wird gespeichert …" (saving…).
- **No dash inside a sentence.** Write two sentences. A dash without spaces joins two ends: Mo–Fr.
- **Short sentences, the verb early.** If a sentence has three commas, make it two.
- **No officialese:** not "bezüglich", "erfolgt", "durchführen", "Bitte beachte". Leave out "bitte".

### Names

A name can be a person, a group of devices, a device, a rule or a time window, so nothing around it may
depend on its gender, its number or its last letter.

- No article before a name, and no genitive after one. Write "für {{name}}" (for), "von {{name}}" (of, by),
  "Handy von {{name}}" (someone's phone), "in der Gruppe {{group}}" (in the group).
- No er, sie, ihm or ihr for a named person. Repeat the name, or say it another way: "Die Regeln gelten
  wieder" (the rules apply again).
- Start a sentence with a noun of our own when the verb or an ending needs one: "Die Regel „{{rule}}“ ist
  pausiert" (the rule is paused).
- Quote the name of a rule, a window or a profile in a sentence or a question: „{{rule}}“ pausieren? In a
  status line, a menu, a button or a list it stands without quotes. People, groups and devices are never quoted.
- `{{device}}` in "dieses {{device}}" (this device) is iPhone, iPad, Handy or Gerät. All are neuter, so
  write dieses, diesem, dein, deinem. Never add a masculine or feminine noun to them, such as
  "der Computer" or "die Uhr". Text for a watch has entries of its own.

### Numbers, times and plurals

- Give both forms, `_one` and `_other`, even when they are the same: 1 Fenster, 2 Fenster. The verb, the
  article and the ending change with them: "1 Gerät ist" (1 device is), "2 Geräte sind" (2 devices are).
- After "vor", "seit", "von" and "mit" the plural takes -n: "vor 2 Tagen" (2 days ago), "von 3 Geräten" (of 3 devices).
- Write a time as "um 20:00" (at), "bis 20:00" (until), "ab 20:00" (from), without "Uhr". Something that starts then
  and lasts is "ab": "Ab 20:00 wieder pausiert" (paused again at 8 PM). The same entry
  has to work with "8 PM", when the reader's clock has 12 hours.
- Who did it goes before the participle, never after the time: "Von {{name}} pausiert bis {{time}}"
  (paused until … by …).
- Short units take no full stop: 5 min, 2 h.

### Compounds

- Write a German compound as one word: Internetregel (internet rule), Heimnetz (home network), Zeitfenster (time window).
- Use a hyphen next to a brand, an abbreviation or a word that stays English: FamilyFi-App,
  UniFi-Richtlinie (UniFi policy), DNS-Server, App-Regel. Never leave the space from English ("FamilyFi App").
- A label under an icon has room for about 9 letters. Choose a short word before a long compound.

## Blocking and allowing

| English | German | Example | Not, and why |
| --- | --- | --- | --- |
| Block | Blockieren, blockiert, die Blockierung | "Gesamtes Internet für Sam blockieren?" (Block all internet for Sam?) | Not sperren. A phone is "gesperrt" when its screen is locked, and both meanings meet on Siri and Quick Settings screens. Google's Family Link says sperren, but iPhones say blockieren for a contact. |
| Unblock | Freigeben, freigegeben, die Freigabe | "Internet für Sam freigeben?" (Unblock Sam?) | The object is always the internet or what is blocked, never a person: "ein Kind freigeben" is giving a child up for adoption. Never a rule either, see Lift. In a sentence with no other object, write "es": "Bis ich es freigebe" (until I unblock). To a child, say what works: "Dein Internet geht wieder." (Your internet is unblocked.) Not entsperren, which is unlocking a phone. Not entblocken. "Blockierung aufheben" is right, but too long for a button. |
| Pause | Pausieren, pausiert, die Pause | "Für alle pausieren" (pause for everyone) | Not anhalten or aussetzen. |
| Resume | Fortsetzen, fortgesetzt | "Pausiert, bis du fortsetzt" (paused until you resume) | Not wiederaufnehmen. |
| Allowance | die Ausnahme | "Pausen, Ausnahmen und die Zuweisung von Geräten" (pauses, allowances and device assignment) | Not die Freigabe, which is unblock. |
| Allow | Erlauben, erlaubt | "30 Minuten erlauben" (allow 30 minutes) | Not zulassen, which sounds like a permit. |
| Lift (a rule, for a time), unblock a rule | aufheben, aufgehoben | "„Schlafenszeit“ ist für Sam bis 20:00 aufgehoben." (Bedtime is unblocked for Sam until 8 PM.) | Always with "für …", "bis …" or "vorübergehend": alone it means abolishing the rule. Not freigeben, which sounds like approving the rule. |
| Put a rule back | gilt wieder, wieder in Kraft setzen, fortsetzen | "„Schlafenszeit“ gilt wieder für Sam." (Bedtime blocked again for Sam.) | Not "wieder blockieren", which blocks the rule. |
| Limited (the badge) | Eingeschränkt | "Eingeschränkt" | Not begrenzt or limitiert. |
| All internet | Gesamtes Internet | "Gesamtes Internet · alle Geräte" (all internet, all devices) | Not alles Internet. As a choice of what a rule blocks, only "Internet": the full words are cut off on a phone. |
| No internet | Kein Internet | "Kein Internet · nach Zeitplan" (no internet, on schedule) | Not offline for a person. A device can be offline. |
| On, off | Ein, aus. In a sentence also "ist an", einschalten, ausschalten | "Schalte den Fernzugriff ein." (Turn on remote access.) | Not aktivieren or deaktivieren. |
| Ask, an ask | bitten, die Anfrage | "Sam bittet um mehr Zeit" (Sam asks for more time) | Not der Antrag, which is a form at an office. A child's own button is "Fragen, ob es geht" (ask to unblock), not "um Freigabe bitten". |
| More time | Mehr Zeit | "Mehr Zeit" | Not Bonuszeit, Google's word for a different thing. |
| Not now | Nicht jetzt | "Nicht jetzt" | Not ablehnen, which sounds hard on a child. |
| Not this time | Diesmal nicht | "Mama sagt: diesmal nicht" (Mum says not this time) | |
| Heads-up | die Erinnerung | "Erinnerung vor einer Blockierung" (heads-up before a block) | Not die Vorwarnung, which sounds like a threat. Not der Hinweis, which is a note in Checkup. |

To Siri people say "mit FamilyFi" (with FamilyFi), and "in FamilyFi" only in a question. A group's phrases
name the internet or its rules, and a rule's name the rule alone, so a group and a rule of the same name
never share one.

## Rules

| English | German | Example | Not, and why |
| --- | --- | --- | --- |
| Rule | die Regel | "Neue Regel" (new rule) | Not der Zeitplan (only the times) and not die Richtlinie (UniFi's word). |
| Draft rule | der Regelentwurf | "Ein Regelentwurf wurde mit dir geteilt" (A draft rule was shared with you) | One word, as Apple and Google say Entwurf for an unsent mail. |
| Window | das Zeitfenster | "2 Zeitfenster ohne Internet" (2 windows without internet) | Not das Fenster, which is a window on a screen. |
| Schedule (the times) | der Zeitplan, nach Zeitplan | "Zeitplan für heute" (today's schedule) | Not der Stundenplan, which is a school timetable. |
| Applies to | gilt für | "Gilt für: Sam" (applies to Sam) | Not wird angewendet auf. |
| Category | die Kategorie | "Kategorien" | |
| Filter (a kind of rule), filter rule | der Filter, die Filterregel | "Du hast noch keine Filterregeln." (You have no filter rules yet.) | |
| Basic filtering, Block ads, Safe Search (filter switches) | der Basisfilter, der Werbeblocker, SafeSearch | "Für SafeSearch muss der Basisfilter an sein." (Safe Search needs basic filtering on.) | SafeSearch in one word, as Google writes it. |
| Parental controls (in a filter rule) | die Kindersicherung | "Kindersicherung" | |
| Limit adult sites (in a Screen Time profile) | Nur jugendfreie | "Nur jugendfreie" (limit adult sites) | Not Apple's own longer words, which don't fit beside "Aus" and "Nur diese". |
| Social media, gaming, messaging | Soziale Medien, Spiele, Chats | "Nur Spiele" (gaming only) | Not Social Media or Gaming. Messenger breaks under an icon. |
| Chat, instant messengers, social networks (a filtering service's categories) | Chaträume, Messenger, Soziale Netzwerke | "Soziale Netzwerke" | Messaging stays Chats. Each filter's name is a noun and is used once. |
| Adult (the category) | Erotik | "Erotik · Blockiert" (adult, blocked) | Not "Erwachsene", which is the people. "Nur für Erwachsene" is cut off under an icon. |
| Gambling | Glücksspiel | "Glücksspiel" | Not Wetten, which is only betting. |
| Quarantine (the built-in rule) | die Quarantäne | "Quarantäne einschalten?" (Turn on Quarantine?) | |
| Lock DNS (the built-in rule) | der DNS-Schutz | "DNS-Schutz" (DNS protection) | Not "DNS sperren", which reads as blocking DNS itself. The rule keeps devices on the home's own DNS. |
| Block countries (the built-in rule) | Länder blockieren | "Länder blockieren" | |
| Bedtime | Schlafenszeit | "Schlafenszeit" | Not Ruhezeit or Auszeit, the names of features by Google and Apple. |
| Children's bedtime, teens' bedtime | Schlafenszeit der Kinder, Schlafenszeit der Teenager | | |
| Homework, dinner | Hausaufgaben, Abendessen | | |
| School mornings, school nights | Morgens vor der Schule, Abends vor Schultagen | | Not "Schulabend", which sounds like a parents' evening. |

The names from Bedtime down are saved as a rule's name. A rule keeps the name it was saved with. After changing one here,
run `pnpm run i18n`, which adds it to `src/i18n/known-names.json`.

## People, groups and devices

| English | German | Example | Not, and why |
| --- | --- | --- | --- |
| Family | die Familie | "Familie" (the page) | |
| Things | Gerätegruppen, one is eine Gerätegruppe | In a narrow choice: "Personen und Gruppen" (people and Things) | Not Dinge or Sachen, which say nothing in German. After a name in a narrow menu: "Fernseher (Gruppe)" (TVs (group)). On a child's watch: Gemeinsame Geräte (shared devices). |
| Group (either kind) | die Gruppe | "Alle Gruppen" (all groups) | |
| Household | der Haushalt | "Dein Haushalt ist bereit." (Your household is ready.) | |
| Your child, your kids | dein Kind, deine Kinder | "Dein Kind bittet um mehr Zeit" (Your child asks for more time) | Not der Nutzer. |
| Family member, your family | das Familienmitglied, deine Familie | "Neues Familienmitglied" (add a family member) | Not "Neue Person" or "Mitglied" alone. A button under that title is only "Hinzufügen": the full words are too long. |
| Child, teen, adult (roles) | Kind, Teenager, Erwachsen | "Teenager · 2 Geräte" (teen, 2 devices) | Not Erwachsener or Erwachsene, which have a gender. Not Jugendliche. |
| A parent (said to a child) | deine Eltern | "Frag hier, und deine Eltern entscheiden." (Ask here and your parents decide.) | Not ein Elternteil, which is officialese. |
| Device | das Gerät | "3 Geräte" (3 devices) | |
| Phone | das Handy | "Auf dem Handy einrichten" (set up on the phone) | Not Smartphone or Mobiltelefon. Handy is neuter, like iPhone and iPad. |
| Watch | Apple: die Watch. Others: die Uhr | "Uhr einrichten" (set up watch) | |
| TV | der Fernseher | "Fernseher koppeln" (pair a TV) | |
| Unassigned | Nicht zugewiesen | "3 neue Geräte sind noch nicht zugewiesen." (3 new devices are still unassigned.) | Not in Quarantäne, which is the rule. |
| Assign | zuweisen | "Geräte zuweisen" (assign devices) | Not zuordnen. |
| Private Wi-Fi address | die private WLAN-Adresse | "Private WLAN-Adresse → Aus" (off) | Apple's own words. |

## Network and gateway

| English | German | Example | Not, and why |
| --- | --- | --- | --- |
| Gateway | das Gateway | "Dein Gateway ist nicht erreichbar" (can't reach your gateway) | Not der Router. |
| Wi-Fi | das WLAN | "WLAN zu Hause" (home Wi-Fi) | Not Wi-Fi or Wifi. |
| Home network | das Heimnetz | "Adresse im Heimnetz" (home network address) | |
| At home, away | zu Hause, unterwegs | "zu Hause und unterwegs" (at home and away) | |
| In-home access | Zugriff zu Hause | "Zugriff zu Hause" | |
| Remote access | der Fernzugriff | "Schalte den Fernzugriff ein." (Turn on remote access.) | Not Remotezugriff. |
| Finding home, lookup service | Neue Adresse finden, der Adressdienst | "den Adressdienst von FamilyFi" (FamilyFi's lookup service) | Not Verbindung nach Hause, which could be read as who can reach the home. Not Zuhause finden, which sounds like looking for a house. Not Lookup-Dienst. |
| Route (to home) | der Weg. As a label or a count: der Verbindungsweg | "Diesen Weg nutzen" (use this route), "3 Verbindungswege" (3 routes) | Not die Route, except Cloudflare's own setting. |
| Quick tunnel | Quick Tunnel | "über Quick Tunnel" (through Quick tunnel) | A Cloudflare product name. |
| Watch (a network), manage (a network) | achten auf, verwalten | "FamilyFi verwaltet das Netzwerk Gäste nicht" (Guests isn't managed by FamilyFi) | Not "achtet nicht auf" for unmanaged, which sounds careless. |
| UniFi policy | die UniFi-Richtlinie. For a rule's own: der Eintrag auf dem Gateway | "Jedes Zeitfenster ist ein eigener Eintrag" (each window is its own entry) | Not Policy. |
| Content filtering | der Inhaltsfilter | "Inhaltsfilter" (the page) | Not Inhaltsfilterung, which is longer and says no more. |
| Filtering service (the plugin) | der Filterdienst | "Filterdienst wählen" (choose filtering service) | Not Plugin, which says nothing to a parent. |
| Firewall policy | die Firewall-Richtlinie | "Firewall-Richtlinie für Sam" (firewall policy for Sam) | |
| Checkup | der Check-up | "Der Check-up hat ein Problem gefunden" (Checkup found a problem) | Not Checkup in one word, and not Überprüfung. |
| Check (verb) | prüfen | "Jetzt prüfen" (check now) | |
| Sync | die Synchronisierung | "Jetzt synchronisieren" (sync now) | Not Sync or Abgleich as the page's name. |
| Maintenance | Wartung | | |

UniFi's menu paths stay in English ("UniFi Network → Settings → WiFi"), since their German names have not
been checked on a console set to German. Apple's and Google's menus use the names on a German phone.

## Pairing, accounts and assistants

| English | German | Example | Not, and why |
| --- | --- | --- | --- |
| Pair | koppeln, gekoppelt, die Kopplung | "Gerät koppeln" (pair device) | Not verknüpfen or pairen. |
| Pairing code | der Kopplungscode | "Kopplungscode anzeigen" (show pairing code) | |
| Check number (on a TV) | die Prüfnummer | "Prüfnummer" | Not Prüfcode, which is mixed up with the code beside it. |
| Join (a home, on a TV) | beitreten | "Diesem Zuhause beitreten?" (Join this home?) | "Not this home" is "Nicht beitreten": the literal words are too long for the button. |
| Connect (an agent, Home Assistant) | verbinden | "Agenten verbinden" (connect an agent) | |
| Revoke, unpair (a paired device) | entkoppeln, entkoppelt | "Fernseher entkoppeln?" (Revoke TV?) | Not abmelden, which is signing out. Not widerrufen, which is for contracts. An API key in UniFi is "widerrufen". |
| Remove, delete | entfernen, löschen | "Regel löschen" (delete rule) | Entfernen takes something off a list. Löschen destroys it. |
| Login (an account) | das Konto | "Konto anlegen" (create login) | Not der Login or das Benutzerkonto. |
| Sign in, sign out | anmelden, abmelden | "Anmelden" (sign in) | Not einloggen. Abmelden is only signing out. |
| Username, password | der Benutzername, das Passwort | | Not Kennwort. |
| Admin | Admin | "Admin ausschalten?" (Turn off admin?) | Not Administrator, which is long and has a gender. |
| Built-in admin | das eingebaute Admin-Konto | "Das eingebaute Admin-Konto lässt sich nicht entfernen." (The built-in admin cannot be removed.) | One name everywhere. Not Notfall-Admin, the old name, which sounds like something is wrong. "Konto", because it is a login and not one of the family. |
| Server (the FamilyFi a phone is paired with) | der Server | "Server" | Not die Installation or Instanz, which say nothing to a parent. |
| AI assistant (Claude, ChatGPT) | der KI-Assistent | "KI-Assistenten" (AI assistants) | Not AI or Bot. |
| AI agent (Claude Code, Codex) | der KI-Agent | "KI-Agent koppeln" (Pair Agent) | |
| Claude | Claude | | Not claude.ai. |
| Source-available | Der Quellcode ist einsehbar | | Not Open Source, which it is not. |
| Rules only, read only, full access | Nur Regeln, Nur lesen, Voller Zugriff | | |

## Everywhere

| English | German | Example | Not, and why |
| --- | --- | --- | --- |
| Settings, setup | die Einstellungen, die Einrichtung | "Unter „Einstellungen“ › „Haushalt“" (in Settings › Household) | |
| Select, choose | wählen, auswählen | "Gruppe wählen" (choose a group) | Not klicken. |
| Tap (only on a phone) | tippen | "Tippe auf eine, um ihre Gruppen zu wählen." (Tap one to choose its groups.) | |
| Save | speichern | "Speichern" (save) | Not sichern, which is backing up here. |
| Cancel, done, edit, back, continue | Abbrechen, Fertig, Bearbeiten, Zurück, Weiter | | |
| Dismiss (a message, a finding) | Schließen, Ausblenden | | |
| Try again | Erneut versuchen | "Versuche es erneut." (Try again.) | Not "Bitte nochmals probieren". |
| Alert | die Mitteilung | "Mitteilungen" (alerts) | Not der Alarm, which frightens. Apple's word is Mitteilungen. |
| Screen Time | die Bildschirmzeit | "Bildschirmzeit" | Apple's own word. |
| Routine (a child's rules in Screen Time) | die Regeln | "Deine Regeln haben sich geändert" (Your routine changed) | Not die Routine, which is a child's habits. |
| Start (a rule, on a phone) | beginnen | "Eine Regel hat auf Sams iPhone nicht begonnen" (A rule didn't start on Sam's iPhone) | |
| Family Sharing | die Familienfreigabe | "Füge Sam in der Familienfreigabe als Kind hinzu." (Add Sam to Family Sharing as a child.) | Apple's own word. |
| Shortcuts, Control Center | Kurzbefehle, Kontrollzentrum | | Apple's own words. |
| Passcode, Precise Location | der Code, Genauer Standort | "Lege einen Code für dieses iPhone fest." (Set a passcode for this iPhone.) | Apple's own words. |
| Nearby devices (Android) | Geräte in der Nähe | "FamilyFi Me braucht „Geräte in der Nähe“" (needs Nearby devices) | Google's own words. |
| Quick Settings, Home screen (Android) | Schnelleinstellungen, Startbildschirm | | |
| Backup, export | die Sicherung, der Export | "Haushalt exportieren" (export household) | |
| Lock, unlock (a phone) | sperren, entsperren | "Zum Freigeben Handy entsperren" (unlock the phone to unblock) | Only for a phone's screen. |

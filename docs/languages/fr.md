# French word list

The words FamilyFi uses in French, on every screen, in alerts and in what the server says. Read it
before you add or change an entry in `src/i18n/fr/`. The voice is the one in [voice.md](../voice.md).
There is one French for France, Belgium, Switzerland and Canada, and a note in a row where a region says
it differently.

Each word has its meaning in English (the gloss), one example with its meaning, and what not to use.
Where two good words compete, the last column says why this one was chosen. **(to check)** marks a word
that has not been confirmed on a French screen of the product it comes from, or in the space it has.

## How to write

- **Say tu** to parents and children alike: tu, ton, ta, tes, toi. Never vous, and never votre.
- **Buttons, menu choices and page titles that are actions are infinitives:** "Bloquer" (block), "Associer un
  appareil" (pair device). So is a question that asks for a yes: "Supprimer la règle ?" (Delete rule?). Apple and
  Google write their buttons this way, and an infinitive speaks to no one, so it suits a parent and a child.
- **A sentence that tells the reader what to do uses tu:** "Choisis un groupe." (Choose a group.), "Ouvre
  FamilyFi pour répondre." (Open FamilyFi to answer.) No "s’il te plaît" and no "veuillez".
- **Work in progress is a noun:** "Enregistrement…" (saving…), "Chargement…" (loading…). Not "En cours de…". "Applying…" is "Mise en place…",
  never "Application…", which reads as an app.
- **What can't be done starts with "Impossible de"** when the English names what failed: "Impossible de joindre
  FamilyFi." (Can't reach FamilyFi.)
- **Internet has a capital and no article,** and is masculine: "Internet est bloqué" (the internet is blocked).
  Never "l’internet".
- **Capitals only at the start** of a sentence or label, and on names. Days and months are lower case: lundi, mai.
  Keep accents on capitals: État, À attribuer.
- **No dash inside a sentence** and no semicolon. Write two sentences. A dash without spaces joins two ends:
  20:00–07:00, lun.–ven.
- **Short sentences, the verb early, the active voice:** "FamilyFi bloque ces apps" (FamilyFi blocks these apps).
- **No officialese:** not "effectuer", "procéder à", "afin de", "ledit", "merci de", "suite à".

### Spaces and signs

Type the characters themselves, not a code. In this file they are already in the examples, so copy them.

| Where | Character | Example |
| --- | --- | --- |
| Before ; ! and ? | Narrow no-break space, U+202F | "Bloquer Internet ?" (Block the internet?) |
| Before : | No-break space, U+00A0 | "Concerne : Emma" (Applies to: Emma) |
| Inside « and » | No-break space, U+00A0 | "« Règles »" (Rules) |
| Between a number and its unit or % | No-break space, U+00A0 | "30 min", "45 %", "2,4 GHz" |
| Between groups of three digits, from 10,000 up | Narrow no-break space, U+202F | "10 000" |
| Before … , a full stop or a comma | None | "Autre…" (Other…) |

- No space before the colon of a time, an address or a port: 20:00, http://app:7002.
- Quote with « and ». A quote inside a quote takes “ and ”. The apostrophe is ’ (U+2019), never '.
- The ellipsis is the one character … and touches the word before it.
- Voice.md has no exclamation marks, so ! appears only where the English has one. Today no entry does: "Amuse-toi bien." (Have fun.)
- A decimal takes a comma: 2,4. A version keeps its points: 2.4.0.

### Names

A name can be a person, a group of devices, a device, a rule or a time window. Its gender, its number and its
first letter are unknown, and it can start with "Le" or "Les". The sentence must be right for Emma, Hugo,
Les filles, Le salon and Télé.

- **Before a name write only pour, par, avec, sans, chez, sur, dans, via or depuis.** These never change. Never de, à, que,
  jusqu’à or lorsque straight before one: they would give "de Emma", "à Le salon" and "que Emma".

  | English | French |
  | --- | --- |
  | Emma's rules | "les règles pour {{name}}" (never "ses règles", see [Rules](#rules)) |
  | Emma's phone, as a label | "Téléphone ({{person}})" |
  | Emma's phone, in a sentence | "son téléphone" once the name is in the sentence, otherwise "le téléphone associé pour {{person}}" |
  | Assign to Emma, move to Emma, in Emma's group | "attribuer au groupe {{name}}", "dans le groupe {{name}}" |
  | Applies to Emma | "Concerne : {{name}}", "concerne {{name}}" |
  | the devices of Emma; belongs to Emma | "les appareils du groupe {{name}}", "fait partie du groupe {{name}}" |
  | You said not now to Emma | "Réponse pour {{name}} : pas maintenant." |
  | only Emma | "{{name}} seulement", "seulement pour {{name}}" (never "ne … que {{name}}") |

  A place has its noun first: "le réseau {{network}}", "la maison {{house}}", "le Wi-Fi {{wifi}}". FamilyFi, UniFi and
  Cloudflare are known, so "de FamilyFi" and "que FamilyFi" are fine.

- **Never make the name the subject of être, or of an adjective or participle.** Not "{{name}} est bloqué". Pick the
  first of these that fits:
  1. Make our own word the subject: "Internet est bloqué pour {{name}}" (all internet), "Le blocage est actif pour
     {{name}}" (blocked, whatever is blocked), "La règle « {{rule}} » est suspendue" (the rule is lifted).
  2. Give the name a verb in the present, or in the past with avoir, neither of which agrees with its gender:
     "{{name}} demande plus de temps" (asked for more time), "{{name}} a dit oui" (said yes). Only for one person,
     one device or one rule. {{names}} that can be several needs a plural verb in `_other`.
  3. Use a colon: "Blocage : {{names}}" (… blocked), "Blocage : {{rules}}, jusqu’à {{time}}"
     (… blocked until …), "C’est enregistré : {{name}}." (… saved).
- **No il, elle or leur for a named person, and no lui after a preposition ("avec lui").** Repeat the name, or turn it
  round. Son, sa, ses and "lui" before a verb are the same for a girl and a boy, so they are fine for one person: "{{name}} a
  FamilyFi Me sur son téléphone". Not for a group, which can be Les consoles and would need leurs. "Une nouvelle demande sera possible à {{time}}." (They can ask again at …)
- **C’est is neutral** when the thing has no name in the sentence: "C’est bloqué." (It is blocked.) "C’est débloqué."
- **Quote the name of a rule, a window or a profile** inside a sentence or a question: Mettre la règle « {{rule}} » en pause ? In a
  status line, a menu, a button or a list it stands without quotes. People, groups and devices are never quoted.
  **Always write "la règle" before the name after suspendre, mettre en pause, rétablir, activer, désactiver and sans,**
  with or without quotes. A rule is often called Jeux or Vidéo, and "Suspendre Jeux", "Jeux est en pause" or "30 minutes
  sans Jeux" would tell a parent that games stop, which is the opposite.
  Put "la règle", "le créneau" or "le profil" before it when an ending needs a gender: "La règle « {{rule}} » est
  désactivée." (… is turned off.) After de, à or jusqu’à that noun is required: "jusqu’à la fin de la règle
  « {{rule}} »" (until … ends). A bare quoted name takes a singular verb, as a title does: « Devoirs » commence à 17:00.
- **`{{device}}` in "this {{device}}"** is iPhone, iPad, téléphone or appareil. "Ce" and "cet" would each be wrong for
  half of them, and de would need d’. Write "ton {{device}}": "sur ton {{device}}", "de ton {{device}}". An entry with no
  value writes it out: cet iPhone, cet iPad, ce téléphone, cet appareil, cette tablette, ce Mac, cette télé.
  In some entries `{{device}}` is a device's own name. Then the rules for names apply.
- An app or a website is a name too. "Indisponible" has one form for both genders, so it may follow "est" after a single
  app: "YouTube est indisponible pour l’instant." (YouTube is off for now.) "En pause" never agrees either, and is for a
  rule: "La règle « {{rule}} » est en pause."

### Badge and status words

These stand alone beside a name, so they never agree with it. Each is a noun, or a phrase that has one form.

| English | French | In a longer line |
| --- | --- | --- |
| Online | En ligne | |
| Offline | Hors ligne | "Hors ligne depuis 20:00" (offline since …) |
| Blocked | Blocage | "Blocage jusqu’à 20:00", "Blocage par Sam jusqu’à 20:00" (… by Sam) |
| Unblocked | Blocage levé | "Blocage levé par Sam jusqu’à 20:00" |
| Limited | Blocage partiel | |
| Paused | En pause | "En pause jusqu’à 20:00". With who did it, a noun: "Pause par Sam jusqu’à 20:00", "Pause Internet par Sam jusqu’à 20:00" (all internet paused …) |
| Allowed | Exception. To a child: C’est autorisé | "Exception jusqu’à 20:00" |
| No internet | Pas d’Internet | "Pas d’Internet · blocage programmé" (scheduled) |
| Unassigned | À attribuer | |

- **Who did it comes straight after the noun,** as "par {{name}}", and the time comes last.
- **"Until you unblock", "until you resume" and "until resumed" in a status line are "jusqu’à nouvel ordre":**
  "Blocage jusqu’à nouvel ordre", "En pause jusqu’à nouvel ordre". Everyone says it, it is short, and it is right
  whoever ends it. A choice the parent makes stays in the first person: "Jusqu’à ce que je lève le blocage"
  (Until I unblock), "Jusqu’à ce que j’y mette fin" (Until I resume), "Jusqu’à ce que je bloque à nouveau" (Until I block
  it again). Never "je débloque", which means "I'm talking nonsense", and not "je reprenne", which sounds unfinished. "No end time" is "Sans heure de fin", also for a child.
- **Again** is "à nouveau" in a sentence and "Nouveau blocage" or "Nouvelle pause" before a time: "Nouveau blocage à
  20:00." (Blocked again at …)
- When our own noun is in the sentence, use the adjective and make it agree: "Cette télé est bloquée." (This TV is
  blocked.), "Tes apps sont bloquées." (Your apps are blocked.)

### People, without gender

- No doubled or dotted forms: not parent·e·s, administrateur·rice, "ceux et celles". Use a word with one form: parent,
  enfant, ado, adulte, personne, membre de la famille, admin, tout le monde, toute la famille.
- The reader's gender is unknown too. Not "tu es connecté" or "tu es prêt" but "Ta session est ouverte" (You're
  signed in), "C’est prêt" (You're ready). "Chez toi", "en ligne" and "en pause" are safe after "tu es".
- Avoid "seul", "sûr", "inscrit" and "invité" about a person.

### Numbers and plurals

- French has three forms. `_one` is for 0 and 1, `_other` from 2, `_many` for whole millions. Write all three:

  | Form | Text | Shown |
  | --- | --- | --- |
  | `_one` | {{count}} appareil | 0 appareil, 1 appareil |
  | `_other` | {{count}} appareils | 2 appareils |
  | `_many` | {{count}} d’appareils | 1 000 000 d’appareils |

- `_many` is `_other` with "de" or "d’" before the noun. Without a noun after the number (30 min, 3 autres) it is the
  same as `_other`. In an entry whose number is not shown, it is the same as `_other`.
- `_one` must read well with 0 and with 1, so keep the number and never write "un seul" or "l’unique".
- The verb, the article and the endings follow the number: "1 appareil attend" (1 device is waiting), "2 appareils
  attendent". Name our noun again rather than write "il" or "elle".
- A number can follow de and que: "2 appareils sur 3" (2 of 3), "plus de 1 heure".

### Times and lengths

- A time is "à {{time}}" (at), "jusqu’à {{time}}" (until), "dès {{time}}" (from), "depuis {{time}}" (since). Never add
  "heures" or "h" after it, since it reads 20:00 for most readers and 8 PM for one whose clock has 12 hours. Keep AM and
  PM as they are. "It is 20:00" is "Il est 20:00". Canada writes 20 h 00, but FamilyFi writes the time, not the translation.
- Noon is "midi", in lower case after à.
- `{{day}}` is lundi, demain or a date, with no "le" before it: "Commence demain à 20:00" (starts tomorrow at …).
- A length in a sentence is in full: 30 minutes, 1 heure, 1 heure 30 minutes. How long is "pendant {{length}}"
  (for), what is left until something is "dans {{length}}" (in), and "encore {{length}}" (… left). Before and after:
  "10 minutes avant", "après 1 heure". More: "30 minutes de plus".
- Short units take no full stop and no plural: 5 min, 2 h, 3 j, 1 h 30 min. Ago is "il y a 5 min".
- Something that happened at a time is a noun first, so nothing agrees: "Dernière activité : {{time}}" (last seen),
  "Dernière vérification il y a 5 min" (checked 5 min ago).

### Lists

- "Emma, Hugo et Léa": commas, then "et", with no comma before it. "Et" and "ou" never change before a vowel.
- {{names}}, {{rules}} and {{devices}} can be one or several. Give the verb its number in `_one` and `_other`, and use a colon
  where a form has to serve both.
- "3 more" at the end of a list is "3 autres": "Emma, Hugo et 3 autres". `_one` is "{{count}} autre".

### Tight places

- **A button has room for about 10 letters:** Bloquer, Débloquer, Reprendre, Répondre, Autoriser, Attribuer, Modifier.
- **A label under a mark** is 52 pixels wide, on two lines at most. No single word may be longer than about 9 letters:
  "Réseaux sociaux" breaks in two and fits, "Messagerie" does not. The state word below it has one line.
- **A tab** has room for one word of about 9 letters.
- **A line on a watch** has room for about 20 letters. Drop the article and the verb before you shorten a word:
  "Blocage jusqu’à 20:00".

| Long form | Short form | Only |
| --- | --- | --- |
| Mettre en pause | Pause | On a button. The one button that is a noun |
| Plus de temps | Prolonger | On a parent's button that extends a block or an unblock |
| Synchronisation | Synchro | In a menu or a tab |

## Blocking and allowing

| English | French | Example | Not, and why |
| --- | --- | --- | --- |
| Block | Bloquer, bloqué, le blocage | "Bloquer Internet pour Emma ?" (Block all internet for Emma?) | Not verrouiller, which is locking a phone's screen. Not couper, except for what a device loses: "Internet est coupé sur {{device}}" (… loses all internet). |
| Unblock | Débloquer, débloqué, le déblocage. In a question or a notice about a name: lever le blocage | "Lever le blocage pour Emma ?" (Unblock Emma?), "Blocage levé pour Emma jusqu’à 20:00." (Emma unblocked until 8 PM.) | Never with a person as its object: "débloquer Emma" sounds like curing someone, and "Emma débloque" means she talks nonsense. "Lever le blocage" is right whether all internet or one rule was blocking. Not déverrouiller, which is unlocking a phone. |
| Asked to unblock | demande un déblocage | "Emma demande un déblocage pour Télé pendant 30 minutes" (Emma asked to unblock TV for 30 minutes) | |
| Pause | Mettre en pause, en pause, la pause | "Internet est en pause pour Emma" (Emma is paused) | "En pause" has one form for everyone. Not suspendre, which is lifting a rule for one group, below. Not "pauser". |
| Blocked, unblocked, asked to be unblocked (a person, or their apps or internet) | With our noun: bloqué, débloqué. With a name: demande un déblocage | "Emma demande un déblocage" (Emma asked to be unblocked), "Emma demande un déblocage pendant 30 minutes" (… for 30 minutes), "Tes apps sont débloquées." (Your apps are unblocked.), "Internet est débloqué." (Your internet is unblocked.) | Not "la fin de la pause" or "en pause": to a child, a pause is only a rule's, and it means the rule is not blocking. |
| Resume | Reprendre, la reprise. With a rule as object: Rétablir | "Rétablir les règles pour Emma" (Resume Emma) | "Reprendre" alone on a button. Not "Reprendre Emma", which is correcting or taking back a person. |
| Allow | Autoriser, autorisé | "Autoriser 30 minutes" (Allow 30 minutes) | Apple's word. Not permettre. |
| Allowance | l’exception | "pauses, exceptions et attribution des appareils" (pauses, allowances and device assignment) | Apple's word on an app request. Not l’autorisation, which is a phone's permission. |
| Pause a rule (for everyone or a group) | Mettre en pause | "Mettre la règle « Heure du coucher » en pause ?" (Pause Bedtime?) | Not without "la règle": "Mettre « Jeux » en pause" reads as stopping the games. |
| Lift a rule, unblock a rule | Suspendre, la règle est suspendue | "Suspendre la règle « Heure du coucher » pour Emma ?" (Unblock Bedtime for Emma?). In a menu: "Suspendre la règle Vidéo" (Unblock Video) | Always with "la règle", since "Suspendre Vidéo" reads as blocking video. With "pour …" or "jusqu’à …", except in a menu. Not lever, which is only for a block: "lever l’heure du coucher" reads as a joke on getting up. Not débloquer, which would make the rule sound stuck. |
| Lifts … (what a choice does) | suspend | "Suspend la règle « Devoirs » pour Emma seulement." (Lifts Homework for Emma only.) | Where {{rules}} can be several: "Règles suspendues pour Emma seulement : {{rules}}." |
| Put a rule back, block a rule again | Rétablir, s’applique à nouveau | "« Heure du coucher » s’applique à nouveau pour Emma." (Bedtime applies to Emma again.) | Not "bloquer la règle", which blocks the rule itself. |
| Off for now (a rule, said to a child) | ne s’applique pas pour l’instant | "« {{name}} » ne s’applique pas pour l’instant." (… is off for now.) | An app that is off for now is "indisponible pour l’instant", not "en pause": a rule en pause is one that stops blocking. |
| Time off a rule | sans la règle « … » | "Emma demande 30 minutes sans la règle « Devoirs »" (Emma asked for 30 minutes off Homework) | Not "sans « Jeux »", which says the child wants no games. |
| All internet | tout Internet | "Tout Internet · tous les appareils" (All internet · every device) | In a question or a sentence "Internet" alone is enough: "Bloquer Internet pour …". As a choice of what a rule blocks too: the full words are cut off on a phone. |
| Everything else stays on | Le reste fonctionne. | "Bloque seulement cette catégorie. Le reste fonctionne." (Only this category. Everything else stays on.) | Not "reste allumé". |
| No internet | Pas d’Internet | "Pas d’Internet de la journée" (No internet all day) | Not hors ligne for a person. A device can be hors ligne. |
| On, off (a switch or a setting's value) | Oui, Non. With our noun: activé, désactivé | "La quarantaine est désactivée." (Quarantine is off.), "Bloque en ce moment" (On · Blocking now, under a rule) | Apple writes "Non" for the value Off. Never "activé" where the noun is not known. Under "Internet", a rule that is off is "Libre": "Internet, Non" would say there is no internet. |
| Turn on, turn off | activer, désactiver | "Active l’accès à distance." (Turn on remote access.) | Not allumer or éteindre, except a TV or another device itself. |
| Ask, an ask | demander, la demande | "Emma demande plus de temps" (Emma asked for more time) | Present tense while it waits for an answer. A child's button is "Demander" with what for: "Demander plus de temps". |
| Answer | répondre, la réponse | "Demande envoyée. En attente d’une réponse." (You asked. Waiting for an answer.) | |
| More time | Plus de temps | "Plus de temps" | Not Bonus de temps, Google's name for a different thing. |
| For…, Until… (choices) | Pendant…, Jusqu’à… | "Pendant…" | |
| Not now | Pas maintenant | "Pas maintenant" | Not refuser, which sounds hard on a child. |
| Yes (what a yes does) | Un oui … | "Un oui suspend la règle « {{rule}} » pour {{thing}} jusqu’à {{time}}." (Yes lifts … on … until ….) | |
| Not this time | Pas cette fois | "{{name}} a dit : pas cette fois." (… said not this time.) | |
| Heads-up | le rappel | "Rappel avant un blocage" (Heads-up before a block) | Not l’avertissement, which is a sanction at school. |

To Siri people say "avec FamilyFi" (with FamilyFi), and "dans FamilyFi" only in a question. What they say is an order with
tu: "Bloque Internet pour {{group}} avec {{app}}". A group's phrases name Internet, le blocage or les règles, and a rule's name
"la règle", so a group and a rule of the same name never share one.

## Rules

| English | French | Example | Not, and why |
| --- | --- | --- | --- |
| Rule | la règle | "Nouvelle règle" (New rule) | Not la politique (UniFi's word) and not le programme (only the times). **Never "tes règles", "ses règles" or "mes règles", and never "avoir" with les règles:** that is a girl's or a woman's period, and a teen will laugh or be embarrassed. "Your rules" is "les règles de ta famille" to a child, and "les règles" or "les règles de FamilyFi" to a parent. |
| Draft rule | le brouillon de règle | "Un brouillon de règle a été partagé avec toi" (A draft rule was shared with you) | Brouillon is what mail apps call an unsent message. Not l’ébauche. |
| Window | le créneau, les créneaux | "2 créneaux sans Internet" (2 internet windows) | Not la fenêtre, which is on a screen. Not la plage horaire, which is too long, and "plage" alone is a beach. |
| Schedule (the times), scheduled | les horaires, programmé | "Modifier la règle et ses horaires" (Edit rule and schedule), "Blocage programmé" (scheduled block) | Not l’emploi du temps, which is a school timetable. Canada also says l’horaire, in the singular. |
| Today's schedule | Programme du jour | "Programme du jour" | |
| Always, on a schedule | Tout le temps, À certaines heures | "À certaines heures…" (On a schedule…) | Not Toujours, except for Apple's own settings. |
| Weekdays, weekends, every day | En semaine, Le week-end, Tous les jours | | Canada: la fin de semaine. |
| Applies to | Concerne | "Concerne : Emma" (Applies to Emma) | Not "s’applique à" before a name. "S’applique" alone is fine: "La règle s’applique à nouveau." |
| Category | la catégorie | "Catégories" | |
| Video, social media, gaming | Vidéo, Réseaux sociaux, Jeux | "Réseaux sociaux · Blocage" (Social, blocked) | Not Réseaux alone, which is networks here. Canada also says médias sociaux. |
| Messaging | Tchat | "Tchat" | Not Messagerie, which breaks under a mark. Not Messages, Apple's app, which always works. Not Chat, which is a cat. Canada: clavardage. |
| Adult (the category) | Contenu adulte | "Contenu adulte · Blocage" (Adult, blocked) | Not Adulte or Adultes, which are the people. |
| Partial, open, no rule (under a mark) | En partie, Libre, Sans règle | | Not Partiel or Ouvert, which agree. |
| Gambling, dating, AI | Jeux d’argent, Rencontre, IA | | Not Rencontres, one letter too long under a mark. Whether Rencontre fits is to check. |
| Quarantine (the built-in rule) | la quarantaine | "Activer la quarantaine ?" (Turn on Quarantine?) | |
| Lock DNS (the built-in rule) | la protection DNS | "Protection DNS" (DNS protection) | Not "Bloquer le DNS" or "Verrouiller le DNS", which sound like the internet stops. The rule keeps devices on the home's own DNS. |
| Block countries (the built-in rule) | le blocage par pays | "Blocage par pays" | Not Pays bloqués, which is untrue while the rule is off. |
| Block button default | Règle du bouton Bloquer | "Règle du bouton Bloquer" | |
| Website | le site web, le site | "1 site web" (1 website) | |
| Profile (Screen Time) | le profil | "Le profil bloque ces apps quand une règle est active." (Profiles turn apps off while a rule is on.) | A rule or a profile is "active" while it blocks now, and "activé" when its switch is on. |
| Routine (the rules and blocks FamilyFi Me keeps on a phone) | la routine | "Ta routine a changé" (Your routine changed) | Not le programme, which is only the day's times. |
| Didn’t start (a rule on a phone) | n’a pas démarré | "La règle « Devoirs » n’a pas démarré sur {{phone}}" (Homework didn’t start on …) | Not "n’a pas commencé", which sounds like it is still to come. |
| Filter, filter rule | le filtre, la règle de filtrage | "Filtre · 3 réglages" (Filter · 3 settings) | |
| Content filtering, filtering service | le filtrage de contenu, le service de filtrage | "Services de filtrage" (Filtering services) | |
| Basic filtering, Block ads, Safe Search (filters) | Filtrage de base, Blocage des pubs, SafeSearch | "Blocage des pubs" (Block ads) | A filter's name is a noun. Publicités is too long for a label. SafeSearch is Google's word. UniFi's French is to check. |
| Parental controls, privacy (groups of filters) | Contrôle parental, Vie privée | | |
| Chat, messaging, instant messengers (filter categories) | Salons de discussion, Tchat, Messageries instantanées | | Tchat stays the word for Messaging, as in the marks. |
| Not offered by (a filtering service) | Indisponible dans | "Indisponible dans CyberSecure" | Not Non proposé, which agrees. |
| Carries over (a rule, to another service) | est reprise telle quelle | "Reprise telle quelle." (Carries over.) | |
| Bedtime | Heure du coucher | "Heure du coucher" | Not Temps d’arrêt, Apple's name for its own feature. |
| Children's bedtime, teens' bedtime | Coucher des enfants, Coucher des ados | | |
| Homework, dinner | Devoirs, Repas du soir | | Not Dîner, which is lunch in Belgium, Switzerland and Canada, and not Souper, which sounds old in France. |
| School mornings, school nights | Matins d’école, Veilles d’école | | Not Soirs d’école, which leaves Sunday out. |

The names from Bedtime down are saved as a rule's name. A rule keeps the name it was saved with. After changing one here,
run `pnpm run i18n`, which adds it to `src/i18n/known-names.json`.

## People, groups and devices

| English | French | Example | Not, and why |
| --- | --- | --- | --- |
| Family | la famille | "Famille" (the page) | |
| Things | le groupe d’appareils, les groupes d’appareils. The page and its tab: Groupes | In a narrow choice: "Famille et groupes" (People and things) | Not Choses, Objets or Things. The full words are too long for a tab, and beside "Famille" and "Appareils" the tab "Groupes" is clear. "Groupes" alone names only that page. In a sentence, "groupe" alone is either kind, so write groupe d’appareils for a Thing. After a name in a narrow menu: "Télé (groupe)" (TV (group)). To a child: Appareils partagés (shared devices). |
| Group (either kind) | le groupe | "Tous les groupes" (all groups) | |
| Household | le foyer | "Ton foyer est prêt." (Your household is ready.) | Netflix says foyer in France and in Canada. Google Home says maison, which is a house here. Not le ménage, which is also housework. |
| Your child, your kids | ton enfant, tes enfants | "Ton enfant demande plus de temps" (Your child asked for more time) | Not l’utilisateur. |
| Family member, your family | le membre de la famille, ta famille | "Nouveau membre" (Add a family member), "Ajouter le membre" (Add family member) | "De la famille" is left out of a title, a menu or a button, where the page already says it. Keep it in a sentence. |
| Person | la personne | "la personne qui le connecte" (whoever connects it) | Always feminine, whoever it is. For someone in the family group, write le membre de la famille. |
| Child, teen, adult (roles) | Enfant, Ado, Adulte | "Ado · 2 appareils" (Teen · 2 devices) | One form each. Not Adolescent, which has two. |
| A parent (said to a child) | tes parents, un parent | "Demande ici, et tes parents décident." (Ask here and your parents decide.) | |
| Device | l’appareil | "3 appareils" (3 devices) | Not le dispositif or le périphérique. |
| Phone, tablet, computer | le téléphone, la tablette, l’ordinateur | "Configurer sur le téléphone" (Set up on phone) | Not portable, GSM, natel or cellulaire, which each belong to one country. Not smartphone. |
| Watch | Apple: l’Apple Watch, feminine. Others: la montre | "Configurer la montre" (Set up watch) | "Cette Apple Watch" (this Watch). Not "la Watch". |
| TV | la télé | "Associer une télé" (Pair a TV) | Not le téléviseur, which is a shop's word. |
| Console, speaker, printer | la console de jeux, le haut-parleur, l’imprimante | | "Console" alone is UniFi's: "ta console UniFi". Not l’enceinte, which France also says: alone on a line near a name, "Enceinte" reads as "pregnant". |
| Unassigned | à attribuer | "3 nouveaux appareils sont à attribuer." (3 new devices are waiting in Unassigned.) | Not non attribué, which agrees. Not en quarantaine, which is the rule. |
| Assign, assigned | attribuer, attribué | "Attribuer des appareils" (Assign devices) | Not assigner, which is a court's word in France. |
| Move to a group, put in a group | mettre dans un groupe | "Mettre 2 appareils dans le groupe {{group}}" (Put 2 devices in …) | Not déplacer, which sounds like moving the device. |
| Private Wi-Fi address | l’adresse Wi-Fi privée | "Adresse Wi-Fi privée → Non" (off) | Apple's own words. On Android: Confidentialité, Utiliser l’adresse MAC de l’appareil (to check, since makers differ). |

## Network and gateway

| English | French | Example | Not, and why |
| --- | --- | --- | --- |
| Gateway | la passerelle | "Impossible de joindre ta passerelle" (Can't reach your gateway) | Not le routeur or la box. UniFi's French is to check. |
| Reach, can't reach | joindre, impossible de joindre | "FamilyFi n’arrive pas à joindre ta passerelle." (FamilyFi can't reach your gateway.) | Not atteindre or contacter. |
| Wi-Fi | le Wi-Fi | "le Wi-Fi de la maison" (home Wi-Fi) | Not Wifi or WiFi, except in UniFi's menus. |
| Network, home network | le réseau, le réseau de la maison | "Adresse sur le réseau de la maison" (Home network address) | Not réseau domestique or réseau local. |
| Not checking in (a child's phone) | ne se connecte plus à FamilyFi | "{{phone}} ne se connecte plus à FamilyFi" (… isn't checking in) | Not "ne donne plus de nouvelles", which is said of a missing person, and a phone can be named Emma. Not "ne répond plus", which is a call. |
| Cellular data | les données mobiles | | Apple says données cellulaires in some places. Everyone understands mobiles. |
| At home, away | chez toi, ailleurs | "chez toi et ailleurs" (at home and away) | Not à la maison for the reader, which is unclear with more than one house. |
| House (one of several) | la maison | "Maison principale" (Main house), "Cet appareil affiche la maison où tu es." (… shows the house you're at) | Not le foyer, which is the household. |
| In-home access | Accès depuis la maison | "Accès depuis la maison" | Not Accès à la maison, which is getting into the house. |
| Remote access | Accès à distance | "Active l’accès à distance." (Turn on remote access.) | |
| Finding home, lookup service | Recherche d’adresse, le service d’adresses | "le service d’adresses de FamilyFi" (FamilyFi's lookup service) | Not Trouver la maison, which sounds like house hunting. |
| Route (to home) | le chemin | "Utiliser ce chemin" (Use this route), "3 chemins" (3 routes) | Not la route or l’itinéraire, which are for a car. Cloudflare's own setting keeps its name. |
| Quick tunnel | Quick Tunnel | "via Quick Tunnel" (through Quick tunnel) | A Cloudflare product name. |
| Watch (a network), manage (a network) | surveiller, gérer | "FamilyFi ne gère pas ce réseau" (this network isn't managed by FamilyFi) | Surveiller only for a network or devices, never for a child. |
| UniFi policy | la politique UniFi. For a rule's own: l’entrée sur la passerelle | "Chaque créneau est une entrée sur ta passerelle." (Each window is a separate entry on your gateway.) | Not la stratégie, Microsoft's word. UniFi's French is to check. |
| Firewall policy | la politique de pare-feu | "Politique de pare-feu" | |
| Hostname, reverse proxy, endpoint | le nom d’hôte, le proxy inverse, l’adresse | "Enregistrer l’adresse" (Save endpoint) | |
| Self-signed, pinned (a certificate) | autosigné, épinglé | "Certificat épinglé" (Pinned certificate) | |
| Fingerprint, pin (of a key or certificate) | l’empreinte | "Empreinte de la clé" (Key fingerprint) | |
| Automatic, Advanced, My domain (ways home) | Cloudflare automatique, Cloudflare avancé, Mon domaine | "En ligne via Cloudflare automatique" (Connected through Cloudflare Automatic) | |
| Team domain, AUD tag (Cloudflare Access) | le domaine d’équipe, la balise AUD | | |
| Override (a DNS resolver) | le résolveur choisi | "Retirer ce résolveur" (Remove override) | Not le remplacement, which says nothing. |
| Blocked upstream, test domain | Blocage en amont, le domaine de test | | |
| iCloud Private Relay, private DNS | le Relais privé iCloud, le DNS privé | | Apple's and Google's own words. |
| Smart-home devices | les appareils connectés de la maison | | Not la domotique, a specialist's word. |
| Log (a server's) | le journal | "le journal du serveur" (the server log) | |
| Updater (Watchtower), release notes | l’outil de mise à jour, les nouveautés | "Watchtower, l’outil de mise à jour" | |
| Checkup | le Check-up | "Le Check-up a trouvé un problème" (Checkup found a problem) | Google uses Check-up too. Not Bilan, which sounds like a report on the child. |
| Check (verb) | vérifier | "Vérifier" (Check now) | "Now" is left out on a button. |
| Sync | la synchronisation, synchroniser | "Synchroniser" (Sync now) | |
| Maintenance | Maintenance | | |
| Update | la mise à jour, installer | "La mise à jour est prête" (update ready) | The button is "Installer". Not "Mettre à jour" on a button, which is too long. |

UniFi's menu paths stay in English ("UniFi Network → Settings → WiFi"), since their French names have not been checked
on a console set to French. Apple's and Google's menus use the names on a French phone.

## Pairing, accounts and assistants

| English | French | Example | Not, and why |
| --- | --- | --- | --- |
| Pair, paired | associer, associé, l’association | "Associer un appareil" (Pair Device) | Google's word, for phones, TVs and agents alike. Not appairer or coupler. An Apple Watch and its iPhone are "jumelés", Apple's word, only for the pairing Apple does. |
| Pairing code | le code d’association | "Afficher le code d’association" (Show pairing code) | |
| Check number | le numéro de contrôle | "La télé affiche-t-elle 4821 ?" (Does the TV show 4821?) | Not le code, which is the pairing code beside it. |
| Join a home (a TV) | rejoindre un foyer | "Rejoindre ce foyer ?" (Join this home?) | Not cette maison, which is one of several houses. |
| Set up | configurer, la configuration | "Configurer FamilyFi Me" (Set up FamilyFi Me) | Not paramétrer. |
| Connect (an agent, Home Assistant) | connecter | "Connecter un agent" (Connect an agent) | |
| Revoke, unpair (a paired device) | dissocier | "Dissocier cet appareil ?" (Unpair this device?) | Not révoquer, except for an API key in UniFi. Not déconnecter, which is signing out. |
| Revoked | Association supprimée | "Association supprimée le {{date}}" (Revoked …), "Afficher les associations supprimées" (Show revoked) | Not dissocié, which agrees, and "les dissociés" alone reads as people. |
| Single-use, one-time | à usage unique | "un code à usage unique" (a single-use code) | |
| Scope, access (an agent's) | l’accès | "dans les limites de son accès" (within its scope) | |
| Instance (a FamilyFi server) | le serveur | "Faire confiance à ce serveur" (Trust this FamilyFi) | |
| Custom connector | le connecteur personnalisé | | |
| Push relay | le relais push | "le relais push de FamilyFi" (FamilyFi's push relay) | |
| Remove, delete | retirer, supprimer | "Supprimer la règle" (Delete rule) | Retirer takes something off a list. Supprimer destroys it. |
| Login (an account) | le compte | "Créer un compte" (Create login) | Not l’identifiant or le login. A linked login is "le compte lié", since associé means paired. |
| Sign in, sign out | se connecter, se déconnecter | "Se connecter" (Sign in) | Always with "se" for a person. |
| Signed in, signed out | la session est ouverte, fermée | "Session fermée" (Signed out) | Not connecté, which agrees and also means online. |
| Username, password | le nom d’utilisateur, le mot de passe | | |
| Admin, administrator | l’admin | "Retirer le rôle d’admin ?" (Turn off admin?) | Not administrateur, which has a gender. |
| Built-in admin | l’admin intégré | "Admin intégré" | One name for this account everywhere, as in English. Not l’admin de secours or le compte de secours, its old names. |
| AI assistant (Claude, ChatGPT) | l’assistant IA | "Assistants IA" (AI assistants) | Not l’IA alone, and not bot. |
| AI agent (Claude Code, Codex) | l’agent IA | "Associer un agent" (Pair Agent) | |
| Claude | Claude | | Not claude.ai. |
| Source-available | Code source consultable | | Not open source or logiciel libre, which it is not. |
| Rules only, read only, full access | Règles seulement, Lecture seule, Accès complet | | |

## Everywhere

| English | French | Example | Not, and why |
| --- | --- | --- | --- |
| Settings | les réglages | "Dans « Réglages » › « Foyer »" (in Settings › Household) | Apple's word, and short. On an Android phone's own settings: Paramètres. |
| Select, choose | choisir. To tick several: sélectionner | "Choisir un groupe" (Choose a group) | Not cliquer. |
| Tap (only on a phone) | appuyer sur | "Appuie sur un groupe pour voir sa journée." (Tap one to see its day.) | Google's word. Apple writes toucher, but "touche un appareil" is unclear. Press and hold: "Appuie longuement sur". |
| Save | Enregistrer | "Enregistrer" (Save) | Not sauvegarder, which is backing up here. A child's game is the exception: "Sauvegarde ta partie" (Save your game). |
| Cancel, done, edit, back | Annuler, Terminé, Modifier, Retour | | Terminé has one form on a button. |
| Continue, next, close, add, copy | Continuer, Suivant, Fermer, Ajouter, Copier | | |
| Undo | Annuler | "Annuler" | Beside a Cancel button, name what comes back: "Garder le créneau" (keep the window). |
| Dismiss (a message, a finding) | Fermer, Ignorer | | |
| Try again | Réessayer | "Réessaie." (Try again.) | Not "Essaie encore", which sounds like a game. |
| Not found, deleted (a page) | introuvable, supprimé | "Règle introuvable" (Rule not found) | Introuvable has one form. |
| Not up to date, needs attention | Pas à jour, à vérifier | "Synchronisation à vérifier" (Sync needs attention) | |
| Alert | la notification | "Notifications" (Alerts) | Not l’alerte, which frightens. Apple and Google say notification. |
| Screen Time | Temps d’écran, no article | "Autorise FamilyFi Me dans Temps d’écran." (Allow FamilyFi Me in Screen Time.) | Apple's own words. |
| Always allowed, downtime, app limits | Toujours autorisées, Temps d’arrêt, Limites d’app | | Apple's own words. |
| Family Sharing | le Partage familial | "{{phone}} n’est pas dans ton Partage familial" (… isn’t in your Family Sharing) | Apple's own words. |
| While Using the App | Lorsque l’app est active | | Apple's own words. |
| Apps With Screen Time Access | Apps avec accès à Temps d’écran | | Apple's page. **(to check)** |
| Always work (a child's list of apps) | Toujours utilisables | | Not Fonctionnent toujours, which is too long. |
| System controls (Siri, Control Center) | les commandes système | | |
| Shortcuts, Control Center | Raccourcis, Centre de contrôle | | Apple's own words. |
| Phone, Messages, FaceTime and Maps | Téléphone, Messages, FaceTime et Plans | "Téléphone, Messages, FaceTime et Plans fonctionnent toujours." (… still work.) | Apple's own names. |
| App | l’app, les apps | "Tes apps" (your apps) | Not l’application or l’appli. |
| Passcode, Precise Location | le code, Position exacte | "Configure un code sur ton {{device}}." (Set a passcode for this …) | Apple's own words. |
| Nearby devices (Android) | Appareils à proximité | "FamilyFi Me a besoin de l’autorisation « Appareils à proximité »." (needs Nearby devices) | Google's own words. |
| Quick Settings, tile, Home screen (Android) | Réglages rapides, le bloc, l’écran d’accueil | "Ajouter aux Réglages rapides" (Add to Quick Settings), "Bloquer" (Block, the name of a tile) | Google's own words. Not la tuile. |
| Not blocked | Pas de blocage | "Pas de blocage jusqu’à 20:00" (Not blocked until …) | Not débloqué, which means it was blocked. |
| Nothing planned | Rien de prévu | | |
| Extra time (a child's) | le temps en plus | "Ton temps en plus se termine dans 5 minutes." (Your extra time ends in …) | |
| Asks for more time (a list of them) | Demandes de temps en plus | | |
| Starts in, ends in (a heads-up's title) | début dans, fin dans, after a colon | "Devoirs : début dans 10 minutes" (Homework starts in 10 minutes) | The colon keeps a rule's name from needing a gender or a plural. On a small widget, right before the time left: "Devoirs dans". |
| This is intended | C’est voulu | | |
| Countdown | le compte à rebours | | |
| Applying, applied, pending, partial, failed, superseded (a change) | Mise en place…, En place, En attente, En partie, Échec, Modification remplacée | | Not Appliqué or Remplacé alone, which agree. |
| Problem, note (in Checkup) | le problème, la remarque | "2 remarques" (2 notes) | |
| Unsaved changes | Modifications non enregistrées | | |
| Location, house area | la position, la zone de la maison | "Utiliser la position" (Use location) | |
| Monogram | l’abréviation | "Abréviation, 4 caractères au plus" (Monogram, up to 4 characters) | Not le monogramme, which is embroidered. |
| DNS resolver, certificate, token | le résolveur DNS, le certificat, le jeton | | |
| Backup, export | la sauvegarde, l’export | "Exporter le foyer" (Export household) | |
| Import, restore | importer, restaurer | "Importer un export" (Import an export) | |
| Lock, unlock (a phone) | verrouiller, déverrouiller | "Déverrouille ton téléphone pour débloquer" (Unlock to unblock) | Only for a phone's screen. |

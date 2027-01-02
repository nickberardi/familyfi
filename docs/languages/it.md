# Italian word list

The words FamilyFi uses in Italian, on every screen, in alerts and in what the server says. Read it
before you add or change an entry in `src/i18n/it/`. The voice is the one in [voice.md](../voice.md).
There is one Italian for Italy and Switzerland, and a note in a row where a region says it
differently.

Each word has its meaning in English (the gloss), one example with its meaning, and what not to use.
Where two good words compete, the last column says why this one was chosen. **(to confirm)** marks a word
that has not been checked on a device or by a speaker.

## How to write

- **Say tu** to parents and children alike: tu, tuo, ti, te. Never Lei, Suo, La or Voi as an address, and never
  capitals for tu. An alert that reaches both parents still says tu to each. For several people, name them:
  "tutti" (everyone), "in famiglia" (in the family), "i tuoi figli" (your kids).
- **Buttons are tu imperatives:** "Blocca" (block), "Salva" (save), "Abbina dispositivo" (pair device). Apple and
  Google do the same in Italian, and it is shorter than the infinitive. An instruction in a sentence has the same
  form: "Scegli un gruppo" (choose a group). In the negative it is "Non chiudere l’app" (don't close the app).
  On a card only "Pausa" and "Più tempo" are nouns. A button that makes something new may be one too: "Nuova regola" (new rule).
- **A button drops the article, a sentence keeps it:** "Elimina regola" (delete rule), but "Elimina la regola e
  creane un’altra." (Delete the rule and make another.) Only il, la, i, le go. Un and una may stay: "Aggiungi una casa".
- **A question starts with "Vuoi":** "Vuoi eliminare la regola?" (Delete the rule?). Never "Sei sicuro", which has a gender.
- **Quote with “ and ”,** as Apple does in Italian, not « and ». Quote the name of a page, button or switch in a
  sentence: in “Regole” (in Rules).
- **Write the curly apostrophe ’:** l’app, un’ora, un po’. Write È with its accent, never E’, and perché, finché, sì.
- **No space before …:** "Per…" (for…). Something under way is a noun: "Salvataggio…" (saving…),
  "Caricamento…" (loading…), "Controllo…" (checking…).
- **No dash inside a sentence.** Write two sentences. A dash without spaces joins two ends: lun–ven.
- **Small letters** for days, months and languages, and after the first word of a title or button. "Paese" (country) has a capital.
- **Short sentences, the verb early.** If a sentence has three commas, make it two.
- **No officialese:** not "effettuare", "provvedere", "al fine di", "si prega di", "è necessario". Leave out "per favore".
- **English words that stay:** internet, online, offline, computer, tablet, app, password, account, server, gateway,
  Wi-Fi, backup, file, link, chat, social. They have no plural -s: "2 app", "3 computer". Internet is masculine,
  in lower case and without an article: "Internet è bloccato" (the internet is blocked) at the start of a sentence, "blocca internet".

### Gender

- **No doubled or marked forms:** not bambini/e, figlio/a, tutt*, tuttə, "figlio o figlia". Choose words that have
  one form or a gender of their own: persona, genitore, adolescente, admin, famiglia.
- The ordinary plural is fine for a mixed group: tutti, i tuoi figli, i bambini, gli adulti, i tuoi genitori. The
  singular is not, for someone we don't know: never "tuo figlio" or "il bambino".
- Nothing about the reader may have an ending. "Hai" is safe, "sei" with a participle is not: "Hai chiesto più tempo" (you asked for
  more time), "Ti diamo il benvenuto" (welcome), never "Sei connesso" or "Benvenuto".
- An ending may agree with a noun of our own in the same text: "La regola è sospesa" (the rule is lifted),
  "Questa TV è bloccata" (this TV is blocked), "Tutti i dispositivi sono offline".

### Names

A name can be a person, a group of devices, a device, a rule or a time window, so nothing around it may
depend on its gender, its number or its first letter.

| Kind of sentence | Write | Not |
| --- | --- | --- |
| A state of a person or group | "Il blocco per {{name}} è attivo" (… is blocked), "Internet è bloccato per {{name}}" (only when it is all internet) | "{{name}} è bloccato" |
| Until, and by whom | "Blocco fino alle {{time}}, deciso da {{name}}" (blocked until … by …), "Blocco tolto da {{name}} fino alle {{time}}" (unblocked until … by …). Never the name straight after the time. | "Bloccata da {{name}}" |
| Something a person did | "{{name}} ha chiesto più tempo" (… asked for more time). A verb with "ha" has no ending. The verb is singular, so only a person or one device stands before it, never a group, which can be "Le console". | "{{name}} è uscita", "{{name}} l’ha bloccata" |
| Something added, saved or deleted | Our noun first: "La regola “{{rule}}” è stata eliminata." (rule deleted), "Modifiche salvate per {{name}}." (… saved) | "{{name}} salvato" |
| One or more names in one text | The names after "per" or a colon: "Blocco per {{names}}" (… blocked), "Con il cavo: {{names}}." (… is wired) | "{{names}} sono bloccati" |
| Rules in a status line | The names, a colon, then our noun: "{{rules}}: blocco fino alle {{time}}" (… blocked until), "{{rule}}: regola sospesa fino alle {{time}}" (… unblocked until) | "{{rules}} bloccati" |
| A rule or window that starts or ends | Present tense: "“{{window}}” inizia alle {{time}}." (starts at), "“{{window}}” è in corso." (has started) | "{{window}} è iniziata" |

- **No article before a name, and no joined preposition.** Never il, la, l’, i, le, del, della, dal, al, sul, nel before {{name}}.
  Use per, di, da, con, a, su alone. "Per" suits every kind of name, so prefer it: "Le regole per {{name}}" (…'s rules).
  "Di" is for what someone owns: "telefono di {{name}}" (…'s phone). For a group write "nel gruppo {{group}}" (in the group).
- **"E", "a" and "di" never change before a name:** "{{items}} e {{last}}" gives "Sam e Emma", "a {{name}}" gives "a Anna". Both are
  correct, and "ed" and "ad" would be wrong before any other letter. No "d’" either. In our own words write "ed" only
  before e and "ad" only before a. Where "a {{name}}" can be "per {{name}}", write "per".
- **Never two "per" in one phrase.** Turn the length into the object: "{{name}} ha chiesto {{length}} senza blocco per {{thing}}"
  (asked to unblock … for …), "{{length}} in più per {{name}}" (added … for …).
- No lo, la, gli or le for a named person. Repeat the name. Suo, sua, suoi and sue follow the thing owned, so "i
  suoi dispositivi" (their devices) is right for anyone.
- Quote the name of a rule, a window or a profile in a sentence or a question: Vuoi sospendere la regola “{{rule}}”? In a
  status line, a menu, a button or a list it stands without quotes. People, groups and devices are never quoted.
- `{{device}}` in "questo {{device}}" (this device) is iPhone, iPad, telefono or dispositivo. All are masculine, but their
  articles differ, so write questo, "su questo {{device}}" or "il tuo {{device}}", never il, l’, del or sul. Text for a watch has entries of its own.

### Words that stand alone beside a name

A badge, a mark or a status has no noun to agree with, so it is a noun or a phrase that never changes.

| English | Italian | Not, and why |
| --- | --- | --- |
| Blocked | Blocco attivo. In a line: "Blocco fino alle 20:00" (until 8 PM), "Blocco finché non lo togli" (until you unblock). Under an icon: Blocco | Not Bloccato or Bloccata. |
| Unblocked | Blocco tolto. In a line: "Blocco tolto fino alle 20:00" (until 8 PM), "Blocco tolto finché non riprendi" (until you resume) | Not Sblocco attivo, which looks like Blocco attivo. Not Sbloccato. |
| Paused | In pausa | Not Sospeso, which is a rule that is lifted. |
| Limited | Con limiti | Not Limitato. |
| Online, offline | Online, Offline | Not Connesso, unless the text names the dispositivo. |
| Allowed | Permesso. In a line: "Permesso fino alle 20:00" | It is the noun, so it stays Permesso. Not Consentito. |
| Partial, open (nothing blocks it) | In parte, Via libera | Not Aperto. |
| Unassigned | Senza gruppo | Not Non assegnato. |
| On, off (beside a label) | Sì, No | They never change. Attivo or attiva, non attivo or non attiva only when our noun is there: "Regola non attiva" (rule off). On the Rules page the state of a rule is "Attiva" and "Non attiva", so the button there is "Attiva regola". A setting of Apple's keeps Apple's word: "Non attivo". |

### Numbers, times and plurals

- Give `_one`, `_many` and `_other`. `_many` is for exact millions and has the same text as `_other`. Zero takes `_other`: "0 dispositivi".
- The verb, the article and the ending change with the number: "1 dispositivo è" (1 device is), "2 dispositivi sono" (2 devices
  are). Give all the forms even when they are the same: 1 app, 2 app. The same goes for computer, TV, tablet, account, password, file, gateway,
  backup, policy and min. "{{count}} more" at the end of a list is "1 altro", "altri 2", and "1 altra", "altre 2" when the text counts only apps, categories or rules.
- **A time always follows alle or dalle:** "alle {{time}}" (at), "fino alle {{time}}" (until), "dalle {{time}}" (from),
  "dalle {{from}} alle {{to}}" (from … until …). The time is "20:00" or "01:00", so "alle 01:00" is right, and never add "ore". With a 12-hour clock
  the same entry gives "alle 8 PM". At one o'clock shared code turns it into "all’1 PM" or "dall’1:30 PM", so an entry always says
  alle or dalle, never "all’" or "dall’".
- **A range takes no preposition.** `{{times}}` is "20:00–07:00". Put it after a colon, a comma or a noun:
  "Senza internet: {{times}}" (no internet …). Never "dalle {{times}}".
- **A date, or a value that can be a time or a date, follows a colon:** "Abbinamento: {{date}}" (paired …), "Inizio connessione: {{time}}"
  (connected since …), "Ultima connessione: {{time}}" (last seen …). "Il" would be wrong before 8 and 11 (l’8, l’11).
- `{{day}}` is "domani" or "lun", with no article: "Inizia {{day}} alle {{time}}" (starts tomorrow at …).
- Every day is "Ogni giorno", weekdays "Lun–ven", weekends "Sab e dom". Not giorni feriali, which can include Saturday.
- A length: "per {{length}}" (for), "tra {{length}}" (in, not fra), "da {{length}}" (for, up to now), "entro {{length}}" (within), "{{length}} prima" (before), "dopo {{length}}" (after),
  "{{length}} in più" (more), "ancora {{length}}" (left), "{{length}} fa" (ago). "1 ora e 30 minuti" has "e" in words, and "1 h 30 min" has none in short.
- An hour and a day in words: "per un’ora", "per un giorno", "dopo un’ora", "dopo un giorno". Not "un’1 ora".
- Short units take no full stop: 5 min, 2 h. Days are written out: "3 giorni fa" (3d ago), "1 giorno fa".

### Tight places

- A button on a card has room for about 10 letters: Blocca, Sblocca, Riprendi, Pausa, Più tempo, Consenti, Rispondi, Assegna, Modifica, Dissocia.
- A label under an icon has room for about 9: Famiglia, Gruppi, Regole, Altro, Categorie, Video, Social, Giochi, Chat, VPN, IA,
  Azzardo, Incontri, Per adulti, Blocco, In parte, Via libera. "Dispositivi" has no shorter word.
- A watch line leaves out articles and "è": "Blocco fino alle 20:00", "Ora di dormire tra 5 min" (Bedtime in 5 min). A watch button is one word: "Chiedi" (ask).
- Where "Blocco attivo" does not fit, as on a watch, write "Blocco". "Blocco tolto" has no shorter form: "Sblocco" is misread as Blocco.
- Never cut a word with a full stop ("Disp."). Choose a shorter word.

## Blocking and allowing

| English | Italian | Example | Not, and why |
| --- | --- | --- | --- |
| Block | Blocca, il blocco | "Vuoi bloccare internet per Sam?" (Block all internet for Sam?) | The object is the internet, a category, an app or a website, never a person: "blocca Sam" is blocking a contact. Apple and Google say blocca too. Where a sentence could also mean locking a phone, name what is blocked. |
| Unblock | Button: Sblocca. In a sentence: togliere il blocco. With all internet: sbloccare internet | "Vuoi togliere il blocco per Sam?" (Unblock Sam?) | "Togliere il blocco" is right whether all internet or one rule is blocking. Menu: "Togli blocco per Sam" (unblock Sam). For a rule, see Lift. To a child, say what works: "Internet funziona di nuovo." (Your internet is unblocked.) Not disattivare il blocco. |
| Pause | Button: Pausa. In a sentence: mettere in pausa. State: in pausa. Noun: la pausa | "Internet in pausa fino alle 20:00" (all internet paused until 8 PM) | For the internet and apps of a person or group. When English pauses a rule, see Lift. Not interrompere or fermare. |
| Asked to be unblocked | ha chiesto di togliere il blocco, senza blocco | "Sam ha chiesto 2 ore senza blocco" (Sam asked to be unblocked for 2 hours) | Not "togliere la pausa": to a child, a pause by a parent is a blocco too. |
| Resume | Riprendi | "In pausa finché non riprendi" (paused until you resume) | Apple's own word. Not ripristina, which is restoring a backup. |
| Keep blocked longer, extend | prolungare | "Vuoi prolungare il blocco per Sam?" (Keep Sam blocked longer?) | Not estendere. |
| Allowance | il permesso | "pause, permessi e assegnazione dei dispositivi" (pauses, allowances and device assignment) | An app's permission on a phone is an autorizzazione, so the two never meet. |
| Allow | Consenti, il permesso | "Consenti 30 minuti" (allow 30 minutes), "Permesso fino alle 20:00, dato da Sam" (allowed until 8 PM by Sam) | Not permetti or autorizza. |
| Lift, pause or unblock a rule, for a time | sospendere, sospesa | "La regola “Ora di dormire” è sospesa per Sam fino alle 20:00." (Bedtime is unblocked for Sam until 8 PM.) | Always with "la regola": a rule is often called "Giochi", and "Sospendi Giochi" sounds like stopping the games. In a menu: "Sospendi la regola Ora di dormire". For everyone: "Sospendi per tutti", "Sospesa per tutti". Only a rule is sospesa: a person who is sospeso is suspended from school. Never "regola in pausa", since "Sam in pausa" means the opposite, no internet. Not togliere, which sounds like deleting the rule, and not sbloccare. Say "la regola", so "sospesa" has its noun. With several rules, the names follow a colon: "Regole sospese: Video e Giochi". |
| Put a rule back | vale di nuovo, valgono di nuovo; riattivare | "La regola “Ora di dormire” vale di nuovo per Sam." (Bedtime blocked again for Sam.) | In a menu: "Riattiva la regola Ora di dormire" (block Bedtime again). Not "blocca di nuovo", which blocks the rule. With several rules: "Valgono di nuovo per Sam: Video e Giochi." |
| Limited (the badge) | Con limiti | "Con limiti" | See above. |
| All internet | Tutto internet | "Tutto internet · tutti i dispositivi" (all internet, all devices) | Only as a label. In a sentence "internet" is enough, and as a choice of what a rule blocks "Internet": the full words are cut off on a phone. Not l’intero internet. |
| No internet | Senza internet | "Senza internet in questa fascia oraria" (no internet, scheduled) | Not offline for a person. A device can be offline. |
| On, off | See the table above. Verbs: attivare, disattivare | "Attiva l’accesso remoto." (Turn on remote access.) | Not accendere or spegnere, which are for a device's power. Not abilitare. |
| Ask, an ask | chiedere, la richiesta | "Sam ha chiesto più tempo" (Sam asked for more time) | Always "ha chiesto", not "chiede". Not domanda. A child's own buttons are "Chiedi di sbloccare" (ask to unblock) and "Chiedi più tempo" (ask for more time). |
| Time off a rule | senza | "Sam ha chiesto 30 minuti senza la regola “Ora di dormire”" (asked for 30 minutes off Bedtime) | With no length: "un po’ di tempo senza la regola “Ora di dormire”". |
| Off for now (said to a child) | per ora non vale | "“Ora di dormire” per ora non vale" (Bedtime is off for now) | For an app: "Per ora non disponibile". Not in pausa, since the app screens say blocco. In an alert the rule has its noun: "La regola “Giochi” non vale fino alle 20:00." |
| Extra time | il tempo in più | "Il tempo in più finisce tra 5 minuti" (Your extra time ends in 5 minutes) | |
| More time | Più tempo | "Più tempo" | Apple's words. Google says "Chiedi più tempo" too. Not Tempo extra. |
| For…, Until… (choices) | Per…, Fino a… | "Fino alle 20:00" (until 8 PM) | Before a time field: "Fino alle". With a rule: "Fino alla fine della regola “Ora di dormire”" (until Bedtime ends). |
| Until you unblock, resume, put it back | finché non togli il blocco, finché non riprendi, finché non riattivi la regola | "Finché non tolgo il blocco" (until I unblock) | Not "fino a sblocco". |
| No end time | Senza orario di fine | "In pausa, senza orario di fine" (paused, with no end time) | Not senza una fine, which sounds like for ever. Not a tempo indeterminato, which is for work contracts. |
| For the rest of today | Per il resto della giornata | "Per il resto della giornata" | Not per tutto oggi. |
| Now, next, started (a rule or window) | Adesso, Dopo, In corso | "“Ora di dormire” è in corso." (Bedtime has started.) | In corso never changes. Not Iniziata. |
| Waiting for an answer | In attesa di una risposta | "Hai già chiesto. In attesa di una risposta." (You already asked. Waiting for an answer.) | |
| Yes, a yes | Sì, ha detto di sì | "Mamma ha detto di sì" (Mum said yes), "Con un sì, Sam ha 2 ore senza blocco." (Yes unblocks Sam for 2 hours.) | Not ha approvato. |
| Not now | Non ora | "Non ora" | Not rifiuta, which sounds hard on a child. |
| Not this time | Questa volta no | "Mamma ha detto: questa volta no" (Mum said not this time) | |
| Heads-up | l’avviso | "Avviso prima di un blocco" (heads-up before a block) | Not preavviso, which is what an employer gives. An alert is a notifica, and a notice in Checkup is a segnalazione. |

To Siri people say "con FamilyFi" (with FamilyFi), and "in FamilyFi" only in a question. A group's phrases
name the internet or its rules: "Blocca internet per {{group}} con {{app}}", "Più tempo per {{group}} con {{app}}". A rule's
have "la regola" before the name: "Riattiva la regola {{rule}} con {{app}}". So a group and a rule of the same name
never share one.

## Rules

| English | Italian | Example | Not, and why |
| --- | --- | --- | --- |
| Rule | la regola | "Nuova regola" (new rule) | Not l’orario (only the times) and not la policy (UniFi's word). |
| Draft rule | la bozza di regola | "Hai ricevuto una bozza di regola" (A draft rule was shared with you) | Bozza is what mail apps call an unsent message. |
| Internet rule | la regola su internet | "Ora nessuna regola su internet blocca questo gruppo." (No internet rule is blocking this group now.) | |
| Block button default | Pulsante Blocca. In a sentence: la regola del pulsante Blocca | "Pulsante Blocca: Tutto internet" (Block button default: all internet) | A button is il pulsante, a switch is l’interruttore. |
| Applies, in force | vale | "Le regole valgono di nuovo." (The rules apply again.) | Not è applicata. |
| Window | la fascia oraria | "2 fasce orarie senza internet" (2 windows without internet) | Not finestra, which is a window on a screen. After the first time on a page, "fascia" is enough. |
| Schedule (the times), scheduled | gli orari, con orari. As the choice beside Sempre: In certi orari | "Orari di oggi" (today's schedule), "Regola con orari" (scheduled rule) | Not a orari, which nobody says. Not il programma, which is also a TV show or a piece of software. |
| Always, all day | Sempre, Tutto il giorno | "Ora di dormire · sempre" (Bedtime, always) | |
| Applies to | vale per | "Vale per: Sam" (applies to Sam) | Not si applica a, which needs an article. |
| Category | la categoria | "Categorie" | |
| Website | il sito web, plural i siti web | "Aggiungi un sito web" (add a website) | |
| Video, social media, gaming, messaging | Video, Social, Giochi, Chat | "Solo Giochi" (gaming only) | Not Gaming. Not Messaggi, which is Apple's app. |
| Adult (the category) | Per adulti | "Per adulti · Blocco" (adult, blocked) | Not Adulti, which is the people. |
| Gambling | Azzardo | "Azzardo" | The full name, Gioco d’azzardo, is cut off under an icon. Not Scommesse, which is only betting. |
| Dating, AI, VPN | Incontri, IA, VPN | | Apple writes IA in Italian. Not AI. |
| Filter (a kind of rule), filter rule | il filtro, la regola con filtro | "Le tue regole con filtro" (your filter rules) | Like "regola con orari". Not regola di filtraggio. |
| Content filtering | il filtro dei contenuti | "Filtro dei contenuti" (the page) | Not filtraggio. UniFi's own Italian name is to confirm. |
| Filtering service (the plugin) | il servizio di filtro | "Scegli servizio di filtro" (choose filtering service) | Not plugin, which only the API says. UniFi Network and CyberSecure keep their names. |
| Basic filtering, Block ads, Safe Search (filter switches) | Filtro di base, Blocco pubblicità, SafeSearch | "Serve “Filtro di base”" (needs basic filtering) | Filter names are nouns. SafeSearch is Google's own spelling in Italian. |
| Carries over (a rule, to another service) | passa com’è | "La tua regola passa com’è" (your rule carries over as it is) | |
| Parental controls (a heading) | Controllo genitori | | Not Controllo parentale, which is about relatives. |
| Quarantine (the built-in rule) | la quarantena | "Vuoi attivare la quarantena?" (Turn on Quarantine?) | As a title: Quarantena. |
| Lock DNS (the built-in rule) | la protezione DNS | "Protezione DNS" (DNS protection) | Not Blocca DNS, which reads as blocking DNS itself. The rule keeps devices on the home's own DNS. |
| Built-in (a rule) | Di sistema | "Quarantena · Di sistema" | Never changes. Not Integrata. The built-in admin is l’account admin integrato, where “account” gives the word its ending. |
| Block countries (the built-in rule) | Blocco dei Paesi | "Blocco dei Paesi", "Paesi bloccati" (the list of blocked countries) | |
| Bedtime | Ora di dormire | "Ora di dormire" | Not Riposo or Pausa di utilizzo, the names of features by Apple. |
| Children's bedtime, teens' bedtime | Ora di dormire dei bambini, Ora di dormire degli adolescenti | | |
| Homework, dinner | Compiti, Cena | | |
| School mornings, school nights | Mattine di scuola, Sere prima della scuola | | Not Sere di scuola, which sounds like evening classes. |

The names from Bedtime down are saved as a rule's name. A rule keeps the name it was saved with. After changing one here,
run `pnpm run i18n`, which adds it to `src/i18n/known-names.json`.

## People, groups and devices

| English | Italian | Example | Not, and why |
| --- | --- | --- | --- |
| Family | la famiglia | "Famiglia" (the page) | |
| Things | Gruppi di dispositivi, one is un gruppo di dispositivi. As a tab under an icon: Gruppi | In a narrow choice: "Persone e gruppi" (people and Things) | Not Cose or Oggetti, which say nothing here. After a name in a narrow menu: "TV (gruppo)" (TVs (group)). On a child's screens and the pages about them: Dispositivi in comune (shared devices). |
| Group (either kind) | il gruppo | "Tutti i gruppi" (all groups) | |
| Shared Things (on a child's screens) | Dispositivi in comune. On a watch: In comune | "Mostra dispositivi in comune" (show shared Things) | Not condivisi, which suggests an account shared online. |
| Monogram | la sigla | "Sigla: fino a 4 caratteri" (monogram, up to 4 characters) | |
| Household | la casa | "Tutto pronto per la tua casa." (Your household is ready.) | Not "La tua casa è pronta", which sounds like a building that is finished. "Loading household" is only "Caricamento…". Not nucleo familiare, which is officialese, and not Famiglia, which is another page. Someone "no longer in the household" is "non è più in FamilyFi". |
| House (a family with more than one) | la casa | "Casa principale" (main house), "Aggiungi una casa" (add a house) | The same word: each house has its own FamilyFi. |
| House area | l’area della casa | "Vuoi rimuovere l’area della casa?" (Clear the house area?) | |
| Your kids | i tuoi figli | "Quando i tuoi figli chiedono più tempo" (when your kids ask for more time) | |
| Your child (one, unnamed) | qualcuno in famiglia | "Qualcuno in famiglia ha chiesto più tempo" (Your child asked for more time) | Not tuo figlio, which is a boy. Where no one has to be named, say "Nuova richiesta di più tempo" (new ask for more time). |
| Family member | una persona della famiglia, la persona | "Aggiungi una persona" (add a family member) | Not il familiare or il membro, whose articles have a gender. |
| Child, teen, adult (roles) | Bambini, Ragazzi, Adulti. The label Role: Fascia d’età | "Fascia d’età: Bambini" (role: Child), "Ragazzi · 2 dispositivi" (teen, 2 devices) | The name of the age group, in the plural, since Bambino and Adulto have a gender. The label makes the plural read right beside one name, so not Ruolo, which is only for admin. In a sentence: "le persone nella fascia d’età “Bambini”" (people set as Child), never "fascia" alone, which is a window. |
| Family Sharing (Apple) | “In famiglia” (to confirm) | "Aggiungi Sam a “In famiglia”" (add Sam to Family Sharing) | Apple's own name. Always quoted, since the words are also ours. |
| Someone, everyone, no one | qualcuno, tutti, nessuno | "Tutti online adesso" (everyone online right now) | |
| A parent, your parents (said to a child) | un genitore, i tuoi genitori | "Chiedi qui e decidono i tuoi genitori." (Ask here and your parents decide.) | Not adulto responsabile. |
| Device | il dispositivo | "3 dispositivi" (3 devices) | Not apparecchio. |
| Phone | il telefono | "Configura sul telefono" (set up on the phone) | Not cellulare or smartphone. In Switzerland not natel either. |
| Watch | Apple: l’Apple Watch, plural gli Apple Watch. Others: l’orologio | "Configura orologio" (set up watch) | |
| TV | la TV, plural le TV | "Abbina una TV" (pair a TV) | Not televisore. |
| Computer, tablet, console, printer, speaker | Computer, Tablet, Console, Stampante, Altoparlante | | A UniFi console is "la console UniFi". |
| Unassigned | Senza gruppo | "3 nuovi dispositivi sono ancora senza gruppo." (3 new devices are still unassigned.) | Not in quarantena, which is the rule. |
| Assign | assegnare | "Assegna dispositivi" (assign devices) | |
| Private Wi-Fi address | l’indirizzo Wi-Fi privato | "Indirizzo Wi-Fi privato → Non attivo" (off) | Apple's own words. |

## Network and gateway

| English | Italian | Example | Not, and why |
| --- | --- | --- | --- |
| Gateway | il gateway | "Il gateway non risponde" (can't reach your gateway) | Not il router. |
| Can't reach | non raggiunge, non risponde | "FamilyFi non raggiunge il gateway" (FamilyFi can't reach the gateway) | Not irraggiungibile. |
| Wi-Fi | il Wi-Fi | "Wi-Fi di casa" (home Wi-Fi) | Not WiFi or wireless. |
| Home network | la rete di casa | "Indirizzo nella rete di casa" (home network address) | Not rete domestica. |
| At home, away | a casa, fuori casa | "a casa e fuori casa" (at home and away) | |
| In-home access | l’accesso dalla rete di casa | "Accesso dalla rete di casa" | Not accesso in casa, which is getting into the house, and not accesso da casa, which people say for working from home. |
| Remote access | l’accesso remoto | "Attiva l’accesso remoto." (Turn on remote access.) | Not accesso da remoto. |
| Finding home, lookup service | Trova nuovo indirizzo, il servizio indirizzi | "il servizio indirizzi di FamilyFi" (FamilyFi's lookup service) | Not Trova casa, which sounds like looking for a house. Not servizio di lookup. |
| Route (to home) | il percorso | "Usa questo percorso" (use this route), "3 percorsi" (3 routes) | Not rotta or route, except Cloudflare's own setting. |
| Quick tunnel | Quick Tunnel | "tramite Quick Tunnel" (through Quick tunnel) | A Cloudflare product name. |
| Wired, wireless | Con il cavo, Wi-Fi | | |
| Certificate, fingerprint, DNS resolver | il certificato, l’impronta, il resolver DNS | | |
| Trust (a certificate, by a device or FamilyFi itself) | riconoscere | "FamilyFi non riconosce il certificato del gateway." (FamilyFi doesn't trust the gateway's certificate.) | When a person decides to trust it, autorizzare. |
| Pin a certificate, the pin, self-signed | fissare, l’impronta, autofirmato | "Certificato fissato" (pinned certificate) | |
| DoH override, endpoint | il resolver DoH, l’endpoint | "Aggiungi resolver DoH" (add DoH override) | |
| Checking (of DNS categories, on or off) | il controllo automatico | "Vuoi disattivare il controllo automatico?" (Turn off checking?) | Beside Controlla ora, which still works when it is off. |
| UniFi site | il sito UniFi | "Scegli un sito" (choose a site) | Always sito UniFi or beside the gateway, since a website is a sito web. |
| The FamilyFi host, the computer running FamilyFi | il computer con FamilyFi | "I controlli partono dal computer con FamilyFi" (checks run from the FamilyFi host) | Hostname is nome host. |
| Cloudflare Automatic, Advanced, My domain | Cloudflare automatico, Cloudflare avanzato, Il mio dominio | | |
| Smart home | la domotica | "Wi-Fi per la domotica" (smart home Wi-Fi) | |
| Watch (a network), manage (a network) | controllare, gestire | "FamilyFi non gestisce la rete Ospiti" (Guests isn't managed by FamilyFi) | Not sorvegliare, which sounds like spying. |
| UniFi policy | la policy UniFi, plural le policy. For a rule's own: la voce sul gateway | "Ogni fascia oraria è una voce a sé" (each window is its own entry) | Not criterio. UniFi's help is in English, so its Italian word is to confirm. |
| Written to the gateway | inviare al gateway | "FamilyFi ora la invia al gateway." (FamilyFi writes it to the gateway next.) | Not scrivere. |
| Applying…, applied | Invio…, Fatto | "Invio ancora in corso." (Still applying.) | Not Applicazione…, which reads as "app". |
| Leftover policy | la policy rimasta | "2 policy rimaste" (2 leftover policies) | |
| Old policy | la vecchia policy | "2 vecchie policy di FamilyFi" (2 old FamilyFi policies) | |
| Put back (what someone changed in UniFi) | ripristinare | "FamilyFi ha ripristinato la regola sul gateway." (FamilyFi put the rule back on your gateway.) | |
| Checkup | il check-up | "Il check-up ha trovato un problema" (Checkup found a problem) | As a page: Check-up. Not Controllo, which is the verb below. |
| Finding, dismissed finding, note | la segnalazione, la segnalazione ignorata, la nota | "2 segnalazioni ignorate" (2 dismissed) | |
| Last checked | ultimo controllo, after a colon | "Ultimo controllo: 5 minuti fa" (checked 5 minutes ago) | |
| Check (verb) | controllare | "Controlla ora" (check now) | Not verificare. |
| Sync | la sincronizzazione | "Sincronizza ora" (sync now) | Not Sync as the page's name. |
| Maintenance | Manutenzione | | |

UniFi's menu paths stay in English ("UniFi Network → Settings → WiFi"), since their Italian names have not
been checked on a console set to Italian. Apple's and Google's menus use the names on an Italian phone.

## Pairing, accounts and assistants

| English | Italian | Example | Not, and why |
| --- | --- | --- | --- |
| Pair | abbinare, l’abbinamento | "Abbina dispositivo" (pair device) | Apple's own word. Not associare or accoppiare. |
| Check number (on a TV) | il numero di controllo | "Numero di controllo" | Not codice, which is the pairing code beside it. |
| Join (a TV, to a home) | aggiungere | "Vuoi aggiungere questa TV?" (Join this home?) | Not unirsi, which people do. |
| Pairing code | il codice di abbinamento | "Mostra codice di abbinamento" (show pairing code) | |
| One-time (a code, a key) | monouso | "Crea un codice monouso" (create a one-time code) | |
| Not checking in (a phone) | non raggiunge FamilyFi | "Non raggiunge FamilyFi" | |
| Trust (a server, a certificate) | autorizzare | "Vuoi autorizzare questo server?" (Trust this server?) | Not fidarsi. Allowing internet stays Consenti. |
| Expired | scaduto, scaduta with our noun | "Codice scaduto" (code expired), "Accesso scaduto" (beside a device) | Not Scaduto alone beside a name. |
| Connect (an agent, Home Assistant) | connettere, connesso | "Connetti un agente" (connect an agent) | Not collegare, so that button and state match. |
| Revoke, unpair (a paired device) | dissociare. The state: Abbinamento rimosso | "Vuoi dissociare la TV?" (Revoke TV?) | Not Annulla abbinamento, Apple's words: it would stand beside the button Annulla. Not scollegare, which sounds like being offline. An API key in UniFi is "revocata". |
| Remove, delete | rimuovere, eliminare | "Elimina regola" (delete rule) | Rimuovi takes something off a list. Elimina destroys it. For a group say the word: "Vuoi eliminare il gruppo Sam?", never "eliminare Sam", which is killing Sam. Not cancella, which is too close to cancel. |
| Login (an account) | l’account | "Crea account" (create login) | Not il login. L’accesso is getting in. |
| Sign in, sign out | accedere, uscire | "Accedi" (sign in), "Esci" (sign out) | Not fare il login. As a state, "Accesso terminato" (signed out), not Disconnesso. |
| Username, password | il nome utente, la password | | |
| Admin, built-in admin | l’admin, l’account admin integrato | "Vuoi togliere il ruolo di admin?" (Turn off admin?) | Not amministratore, which has a gender. Plural: gli admin. The built-in admin always has “account” before it, so it reads as an account and not a person. Not admin di sistema, which is an IT administrator, and not predefinito, which sounds like the one used by default. |
| AI assistant (Claude, ChatGPT) | l’assistente IA | "Assistenti IA" (AI assistants) | Not bot. |
| AI agent (Claude Code, Codex) | l’agente IA | "Abbina agente" (Pair Agent) | |
| Acts as | agisce per conto di | "Agisce per conto di Sam" (acts as Sam) | |
| Claude | Claude | | Not claude.ai. |
| Source-available | Il codice sorgente è consultabile | | Not open source, which it is not. |
| Rules only, read only, full access, asks only | Solo regole, Sola lettura, Accesso completo, Solo richieste | | |

## Everywhere

| English | Italian | Example | Not, and why |
| --- | --- | --- | --- |
| Settings, setup | le impostazioni, la configurazione | "In “Impostazioni” › “Casa”" (in Settings › Household) | |
| Set up (verb) | configurare | "Configura" (set up) | Not impostare. |
| Select, choose | scegliere, selezionare | "Scegli un gruppo" (choose a group) | Selezionare is only for ticking items in a list or for a button named in a sentence. Not cliccare. |
| Tap (only on a phone) | toccare | "Tocca un orologio per scegliere i suoi gruppi." (Tap one to choose its groups.) | |
| Save | salvare | "Salva" (save) | |
| Cancel, done, edit, back, continue, skip | Annulla, Fine, Modifica, Indietro, Continua, Salta | | |
| Undo | Annulla | | The same word as cancel, as on an iPhone. They never stand side by side. |
| This can't be undone | Non puoi annullare questa operazione. | | |
| Dismiss (a message, a finding) | Chiudi, Ignora | | |
| Try again | Riprova | "Riprova tra un minuto." (Try again in a minute.) | Not "Prova di nuovo". |
| Didn't work, couldn't | non è riuscito, non riesce a | "FamilyFi non riesce a salvare il nome." (FamilyFi couldn't save the name.) | Not Impossibile salvare, and not errore unless there is a code. |
| Alert | la notifica | "Notifiche" (alerts) | Not l’avviso (a heads-up) and not l’allarme, which frightens. Notifiche is Apple's word. |
| Push relay | il servizio push | | Not relay. |
| Encrypted | cifrato, cifrata | "Salvata cifrata" (stored encrypted) | Not criptato. |
| Update, up to date | l’aggiornamento, aggiornare | "Aggiornamento pronto" (update ready) | "Up to date" beside the heading Aggiornamenti: "Aggiornato", which leaves the heading room on a phone. |
| Not up to date (what a screen shows) | Da aggiornare | "Da aggiornare" | |
| Release, version | la versione | "Novità della versione" (release notes) | Not la release. |
| Installation, instance | l’installazione | "Un’installazione, una casa." (One instance, one household.) | |
| Unknown, none, nothing | Non disponibile, Nessuno, Niente | "Niente in programma" (nothing planned) | For a row with a known noun: "Nessun gruppo" (no group). |
| Screen Time | Tempo di utilizzo | "Tempo di utilizzo" | Apple's own words. |
| Routine (the rules a phone keeps with Screen Time) | la routine | "La tua routine è cambiata" (your routine changed) | Not programma. Said to a child. To a parent, name its rules: "Regole inviate a …". |
| Apps With Screen Time Access | App con accesso a Tempo di utilizzo (to confirm) | | A page in Apple's settings. |
| Downtime, app limits | la pausa di utilizzo, le limitazioni app | | Apple's own words. |
| Card, sheet | la scheda | "Questa scheda si aggiorna quando si connette." (This sheet updates when it connects.) | |
| Phone, Messages, Maps (Apple's apps) | Telefono, Messaggi, Mappe | "Telefono, Messaggi, FaceTime e Mappe funzionano sempre." (… always work.) | Apple's own names. |
| Countdown | il conto alla rovescia | "Conto alla rovescia del blocco" (block countdown) | |
| Lock screen, cellular data | la schermata di blocco, i dati mobili | | |
| Experimental, noon, just now | In prova, Mezzogiorno, adesso | | Mezzogiorno is only a label, never after alle. |
| Profile (Screen Time) | il profilo | "Nuovo profilo" (new profile), "Attivo durante: {{rules}}" (on during …) | |
| Shortcuts, Control Center | Comandi rapidi, Centro di Controllo | | Apple's own words. |
| Passcode, Precise Location | il codice, Posizione esatta | "Imposta un codice per questo iPhone." (Set a passcode for this iPhone.) | Apple's own words. |
| Always allowed (apps) | App sempre consentite | "App sempre consentite" | Apple's phrase. Its menu also appears as "Sempre consentiti" (to confirm), so don't quote it as a menu name. |
| iCloud Private Relay | Relay privato iCloud | | Apple's own words. |
| App permission | l’autorizzazione | | Not il permesso, which is an allowance. |
| Nearby devices (Android) | Dispositivi nelle vicinanze (to confirm) | "A FamilyFi Me serve “Dispositivi nelle vicinanze”" (needs Nearby devices) | |
| Quick Settings, tile, Home screen (Android) | Impostazioni rapide, il riquadro, schermata Home | "Aggiungi a Impostazioni rapide" (add to Quick Settings) | Google's own words. |
| Backup, export | il backup, l’esportazione | "Esporta i dati della casa" (export household) | |
| Lock, unlock (a phone) | bloccare, sbloccare lo schermo | "Sblocca lo schermo per togliere il blocco" (unlock the phone to unblock) | Always with "lo schermo", because Blocca and Sblocca are also FamilyFi's buttons. |

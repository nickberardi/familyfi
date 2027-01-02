# Spanish word list

The words FamilyFi uses in Spanish, on every screen, in alerts and in what the server says. Read it
before you add or change an entry in `src/i18n/es/`. The voice is the one in [voice.md](../voice.md).
There is one Spanish for Spain and Latin America, and a note in a row where a region says it
differently.

Each word has its meaning in English (the gloss), one example with its meaning, and what not to use.
Where two good words compete, the last column says why this one was chosen. A word marked
**(unconfirmed)** is one we could not find on the maker's own Spanish pages.

## How to write

- **Say tú,** to parents and children alike: tú, tu, te, ti. Never usted, vos or vosotros, and no verb
  or pronoun of theirs: not "su dispositivo" for "your device", not "podéis", not "elegí".
- **Speak to one reader, also when several could read it.** Write "tu familia", "tus dispositivos",
  "todos los grupos", never "ustedes" or "vuestra".
- **Buttons, menu items and titles that name an action are infinitives:** "Bloquear" (block), "Vincular
  dispositivo" (pair device). Apple and Google do the same, and an infinitive reads the same in every
  country. An instruction in a sentence speaks to the reader: "Elige un grupo" (choose a group). What a person says
  to Siri is an order too: "Bloquea internet para {{group}} en {{app}}".
- **One Spanish for all.** Use the word both sides of the Atlantic know, even if one of them would say
  another. Never coger, pulsar, ordenador, vale or checar, and never móvil or celular for a phone.
- **Where Apple or Google use one name in Spain and another in Latin America, write the Latin American
  one,** since one `es-ES` folder can hold Spain's. The row gives both.
- **Simple past, not the perfect:** "Mamá bloqueó tu internet" (Mum blocked your internet), not
  "ha bloqueado". For something that is still so, the present is better: "Sam pide más tiempo" (Sam asked for more time).
- **Open and close questions:** "¿Quitar este dispositivo?" The ¿ goes where the question starts: "Si lo quitas, ¿qué
  pasa?" There are no exclamation marks, so ¡ is never needed.
- **Quote with “ and ”.** Quote the name of a page, button or switch in a sentence: En “Reglas” (under
  Rules). The full stop goes after the closing mark. Not « », which looks foreign on a phone in Latin America.
- **No space before …**: "Hasta…" (until…), "Guardando…" (saving…).
- **Capitals only at the start** of a sentence, a button or a name. Days and months are lower case. Keep
  the accents on capitals.
- **No dash inside a sentence.** Write two sentences. An en dash without spaces joins two ends: lun–vie, 20:00–21:00.
- **No officialese:** not "realizar", "proceder a", "dicho dispositivo", "a continuación". Leave out "por favor".

### People and gender

- **No doubled or marked forms:** never niños/as, hijos e hijas, niñ@s, niñxs or niñes. First look for a word
  that serves everyone: familia, persona, familiar, adolescente, alguien de tu familia, quien.
- A plural such as "tus padres" (your parents) or "tus hijos" (your kids) serves everyone, and is right
  when there is no better word. A singular does not: never write "tu hijo" or "el niño" for one child.
- When an alert doesn't know the child's name, use "te piden": "Te piden más tiempo" (Your child asked for more time).
- Don't describe the reader with an adjective or a participle: not "Bienvenido", "¿Estás seguro?" or "Estás conectado".
  Write "Hola", ask the question itself, or say "Tu sesión está abierta" (you are signed in).

### Names

A name can be a person, a group of devices, a device, a rule or a time window. Its gender and its number are
unknown, so nothing in the sentence may agree with it.

- **Never put an adjective or a participle on a name:** not "{{name}} está bloqueado". Say what is blocked, or use a
  noun of our own: "Internet está bloqueado para {{name}}" (internet is blocked), "Bloqueo activo para {{name}}" (is blocked).
  Use the second when a rule could be what blocks, since Blocked doesn't always mean all internet.
- **For, of, by, to:** "para {{name}}", "de {{name}}", "por {{name}}", and "a {{name}}" after aplicar. Never an article before a name, and never "del" or "al": "el
  teléfono de {{name}}" ({{name}}'s phone).
- **Who did it** comes last, after a comma: "Bloqueo hasta las {{time}}, por {{name}}" (blocked until … by …).
  In a sentence, make the person act: "{{name}} bloqueó tu internet".
- **A person who asks or answers can be the subject:** "{{name}} pide más tiempo", "{{name}} dice que sí". A group or a list of names
  can't, since "Las consolas tiene" is wrong. Put it after a colon: "Con bloqueo: {{names}}" (… blocked).
- **A rule, a window or a single device takes a singular verb, and any adjective needs our noun first:** "“{{rule}}” empieza a las {{time}}"
  (starts at), "La regla “{{rule}}” está en pausa" (is paused). For a list of rules use the colon: "Se aplican otra vez a {{name}}: {{rules}}".
- **No él, ella, lo or la for a named person.** Repeat the name, or use "le", which serves one person of any gender: "Dale más tiempo".
  Where the name can be a group, "Las consolas" would need "dales", so write "Más tiempo para {{name}}".
  "Su" is fine for "their" when the name is in the same sentence.
- Quote the name of a rule, a window or a profile in a sentence or a question: ¿Pausar la regla “{{rule}}”? In a
  status line, a menu, a button or a list it stands without quotes. People, groups and devices are never quoted.
- `{{device}}` in "este {{device}}" (this device) is iPhone, iPad, teléfono or dispositivo. All are masculine, so
  write este, un, el, del, conectado. Never add a feminine noun to them, such as "la tableta" or "la computadora".
  Text for a watch or a tablet has entries of its own.

### Words that stand alone beside a name

A badge or a status stands beside any name, so it never ends in -o or -a for the name's sake. Use these everywhere the
word stands alone. When our own noun is in the same line, it may agree: "Regla activada" (rule turned on).

| English | Spanish | In a longer line |
| --- | --- | --- |
| Blocked | Con bloqueo | "Bloqueo hasta las {{time}}" (blocked until …). Under a small mark, one word: "Bloqueo" |
| Unblocked, not blocked | Sin bloqueo | "Sin bloqueo hasta las {{time}}" |
| Paused | En pausa | "En pausa hasta las {{time}}" |
| Limited | Con límites | "Con límites: {{names}}" |
| Allowed | Permiso activo | "Permiso hasta las {{time}}". Not Con permiso, which in Latin America is "excuse me". |
| Online | En línea | "Toda la familia en línea" (everyone online) |
| Offline | Sin conexión | "Sin conexión · Última conexión: {{time}}" (offline, last seen …) |
| Unassigned | Sin asignar | "Dispositivos sin asignar" |
| Partial, Open (a category's mark) | Parcial, Sin bloqueo | |
| On, Off | Sí, No | See "On, off" below. |

### "y" and "o" before a name

"Y" becomes "e" before the sound i ("Sam e Inés"), and "o" becomes "u" before the sound o ("Sam u Olivia"). The text can't know which
name comes, so **"y" or "o" never stands right before a placeholder that holds a name.**

- A list of names is joined with commas only. The entry `time.listAnd` is "{{items}}, {{last}}", and `settings.namesEach` is "{{names}}, {{name}}": "Sam, Inés, 2 más" (Sam, Inés and 2 more).
- Put a word of ours between: "y también {{name}}", "y la regla “{{rule}}”", "o bien {{name}}".
- Or put the name first: "{{device}} y {{count}} dispositivos más" (… and … other devices).
- Between two words of our own, follow the rule: "bloqueo e internet", "7 u 8", "minutos u horas". "Y" stays before hie-: "agua y hielo".

### Numbers and plurals

- Give all three forms: `_one`, `_many` and `_other`. Zero takes `_other`. The verb, the article and the ending change with them:
  "Queda 1 minuto" (1 minute left), "Quedan 5 minutos".
- `_many` is for whole millions. It needs "de" before the noun: "{{count}} de dispositivos". Everything else is as in `_other`. With no
  noun after the number, or only a unit such as min, `_many` is the same as `_other`: "{{count}} más".
- With a plural, "más" (more) goes after the noun: "30 minutos más" (30 more minutes).

### Times and lengths

- **Write "las" before a time in a sentence or a status line:** "a las {{time}}" (at), "hasta las {{time}}" (until), "desde las {{time}}" (from).
  It works with "20:00" and with "8 PM". Never "a la(s)", never "h" or "horas" after it.
- **Always write "las", also for one o'clock.** The shared code turns it into "la" when the time is one: "a la 1 PM", "hasta la 01:00".
- **A value that can be a date follows a colon.** On the device pages `{{time}}` is "26 dic, 19:52", so "desde las {{time}}" would be wrong:
  "Última conexión: {{time}}" (last seen), "Inicio de la conexión: {{time}}" (connected since), "Última revisión: {{time}}" (checked). The same goes for `{{date}}`.
- **No article** after a label and a colon, after a day, or in a range: "Empieza: {{day}}, {{time}}" (starts tomorrow at 8 PM), "Bloqueo: {{times}}"
  (blocked 20:00–21:00). `{{day}}` is "hoy", "mañana" or a short day such as "vie", so never write "el {{day}}".
- When a time says when somebody did something, put it first: "A las {{time}} pediste el desbloqueo" (you asked to be unblocked at …).
  At the end it would read as the time they want.
- Never "Son las {{time}}" (it is …), which is wrong at one o'clock in two places. Write "Hora: {{time}}".
- The entries for AM and PM stay "{{time}} AM" and "{{time}} PM", as phones show them, not "p. m.".
- A length that lasts is "durante": "durante 30 minutos" (for 30 minutes). Not "por". When something happens after it, "en" or "dentro de":
  "Empieza en 5 minutos". Time left is "Quedan 5 min". Where the entry has no plural forms, write "Tiempo restante: {{left}}", which fits any number. Ago is "hace": "hace 5 min".
- Written out: "1 hora y 30 minutos". Short: 5 min, 2 h, 3 d, with a space, no full stop and no plural: "1 h 30 min". Never "hrs" or "mins", and not "m", which is metres.

### Tight places

- A button has room for about 10 letters, a label under an icon for about 9, a line on a watch for about 20. Choose a short word before
  cutting one, and never shorten with a full stop ("Dispos.").
- Buttons that fit: Bloquear, Pausar, Reanudar, Permitir, Responder, Más tiempo, Ahora no, Guardar, Cancelar, Vincular. "Desbloquear" and
  "Desvincular" have 11 and stay: every shorter word means something else.
- Under an icon: Familia, Aparatos, Reglas, Revisión, Ajustes, Más, Juegos, Mensajería, Apuestas, Citas. A category's
  label has two lines, so "Redes sociales" and "Contenido +18" fit. "Dispositivos" has 12 and stays, as in
  Google's own apps (unconfirmed). Check that it isn't cut off.
- On a watch, drop the verb or the article's noun, not the time: "Hasta las 20:00", "Empieza: 20:00", "Quedan 5 min".

## Blocking and allowing

| English | Spanish | Example | Not, and why |
| --- | --- | --- | --- |
| Block | bloquear, el bloqueo | "¿Bloquear todo internet para Sam?" (Block all internet for Sam?) | The object is internet, an app or a website, not a person: "bloquear a Sam" is what you do to a contact. Not cortar, restringir or inhabilitar. |
| Unblock | desbloquear, el desbloqueo | "¿Desbloquear internet para Sam?" (Unblock Sam?) | The object is internet or what is blocked, never a person. Never a rule, see Lift. To a child, say what works: "Tu internet ya funciona." (Your internet is unblocked.) |
| Unlock (a phone) | desbloquear el teléfono, always with the phone named | "Primero desbloquea el teléfono" (unlock to unblock) | Spanish has one word for unblock and unlock, and phones use it. Never put both meanings in one sentence. |
| Pause | pausar, poner en pausa, la pausa | "Pausar para todos los grupos" (pause for everyone) | Not detener or suspender. |
| Unpause, end a pause | quitar la pausa | "La regla se aplica otra vez al quitar la pausa." (The rule applies again when the pause ends.) | Not despausar. |
| Resume | reanudar | "En pausa hasta que reanudes" (paused until you resume). With no one named: "hasta que se reanude" | Not continuar, which is the button to go on. |
| Allowance | el permiso | "Pausas, permisos y asignación de dispositivos" (pauses, allowances and device assignment) | Not la excepción. |
| Allow | permitir | "Permitir 30 minutos" (allow 30 minutes) | Not autorizar, which sounds like an office. |
| Lift (a rule, for a time), unblock a rule | levantar la regla. For the state: no se aplica | "Levantar la regla Hora de dormir" (Unblock Bedtime), "La regla “Hora de dormir” no se aplica a Sam hasta las 20:00." (Bedtime is unblocked for Sam until 8 PM.) | Always with "la regla": "Levantar Hora de dormir" alone sounds like getting up. Not "está levantada", which also says that somebody is out of bed. Say for whom or until when in a sentence. Not desbloquear, which would unblock the rule itself. Not quitar, which removes it. |
| Put a rule back, block a rule again | volver a aplicar, se aplica otra vez | "La regla “Hora de dormir” se aplica otra vez a Sam." (Bedtime blocked again for Sam.) | Not "volver a bloquear" with a rule, which blocks the rule. |
| A rule is off for now | no se aplica por ahora | "“Hora de dormir” no se aplica por ahora" | |
| Time off a rule | tiempo sin | "Sam pide 30 minutos sin la regla “Hora de dormir”" (asked for 30 minutes off Bedtime) | Always with "la regla": "sin “Juegos”" sounds like no games. Not "30 minutos libres de". |
| All internet | todo internet | "Todo internet · todos los dispositivos" (all internet, all devices) | Internet has no article and a small i. When it needs an adjective, it is masculine. With tu: "tu internet". As a choice of what a rule blocks, only "Internet": the full words are cut off on a phone. |
| No internet | sin internet | "Sin internet, según el horario" (no internet, on schedule) | Not sin conexión for a person. A device can be offline. |
| Loses internet, gets it back | quedarse sin internet, volver a tener internet | "{{device}} se queda sin internet." (loses all internet) | |
| On, off | A switch or value with no noun: Sí, No. With our noun it agrees: "Cuarentena activada". In a sentence: activar, desactivar | "Activa el acceso remoto." (Turn on remote access.) | Not encendido or apagado, which are for a device with power: "la TV está encendida". Not habilitar. On a page about one rule, "regla" is understood: "Activa · bloquea ahora" (On · Blocking now). |
| Ask, an ask | pedir, la petición | "Sam pide desbloquear internet durante 30 minutos" (Sam asked to be unblocked for 30 minutes) | Not solicitar or la solicitud, which are for forms, and not el pedido, which is an order in a shop. Not preguntar, which is asking a question. |
| Ask to unblock, ask for time (a child's buttons) | Pedir desbloqueo, Pedir tiempo, Pedir más tiempo | "Pídelo aquí y tus padres deciden." (Ask here and your parents decide.) | |
| Yes (to an ask) | sí, decir que sí | "Un sí levanta toda la regla “{{rule}}” para {{thing}} hasta las {{time}}." (Yes lifts all of … on … until ….) For a child with no name: "para quien lo pide" | Not aprobar. |
| Answer | responder, la respuesta | "Esperando respuesta" (waiting for an answer) | Not contestar, which is for a call. |
| More time | más tiempo | "Más tiempo" | Not tiempo extra as a button, Google's name for a different thing. It is fine for "your extra time ends": "Tu tiempo extra termina en 5 minutos". |
| Not now | Ahora no | "Ahora no" | Not rechazar or denegar, which sound hard on a child. |
| Not this time | Esta vez no | "Mamá dice que esta vez no" (Mum says not this time) | |
| For…, until… | Durante…, Hasta… | "Hasta que desbloquees" (until you unblock), "Hasta que yo lo desbloquee" (until I unblock) | Keep "yo": without it, the choice reads as until he or she unblocks it. |
| Heads-up | el aviso | "Aviso antes de un bloqueo" (heads-up before a block) | Not la advertencia, which sounds like a threat. |
| Extend, keep … longer | alargar | "¿Alargar la pausa de “Tarea”?" (Keep Homework paused longer?) | Not extender. |
| Unfiltered | sin filtros | "En línea y sin filtros" | |
| Block, Unblock or Resume a named group, in a menu | Bloquear para, Desbloquear para, Reanudar para | "Desbloquear para Sam" (Unblock Sam) | The group is never the object. |

To Siri people say "en FamilyFi" (in FamilyFi). A group's phrases name internet or its rules, and a rule's say "la regla" first, so a
group and a rule of the same name never share one.

## Rules

| English | Spanish | Example | Not, and why |
| --- | --- | --- | --- |
| Rule | la regla | "Regla nueva" (new rule) | Not la norma, el horario (only the times) or la política (UniFi's word). |
| Draft rule | el borrador de regla | "Te compartieron un borrador de regla" (A draft rule was shared with you) | Borrador is what mail apps call an unsent message. |
| A rule applies, stops blocking | se aplica, deja de bloquear | "Las reglas se aplican otra vez" (the rules apply again) | Not rige or está vigente. |
| Window | la franja | "2 franjas sin internet" (2 windows without internet) | Not la ventana, which is a window on a screen. Not "franja horaria", which some countries say for a time zone. |
| Schedule (the times) | el horario, según el horario | "Horario de hoy" (today's schedule) | Not la programación, which is also for TV and code. |
| Always, all day | siempre, todo el día | "Todo el día, todos los días" (all day, every day) | |
| Applies to | se aplica a | "Se aplica a: Sam" (applies to Sam) | |
| Category | la categoría | "Categorías" | |
| A category misses a website | no incluye | "La categoría Video no incluye 2 sitios web" (misses 2 websites) | Not "le faltan". |
| Routine (what a child's phone gets: the day's rules) | la rutina | "Tu rutina cambió" (your routine changed) | Only to the child. To a parent, "las reglas". |
| A rule starts, didn't start | empieza, no empezó | "La regla “{{rule}}” no empezó en {{phone}}" (… didn't start on …) | Not no se inició. |
| Content filtering, filtering service | el filtrado de contenido, el servicio de filtrado | "Servicios de filtrado" (filtering services) | Filtrado is what the service does, filtro is one thing it filters. Not la filtración, which is a leak. |
| Filter, filter rule | el filtro, la regla de filtro | "Todavía no tienes reglas de filtro." (You have no filter rules yet.) | |
| Basic filtering, Safe Search, Block ads (filter switches) | Filtrado básico, Búsqueda segura, Bloqueo de anuncios | "Necesita “Filtrado básico” o “Bloqueo de anuncios”." (Needs basic filtering or Block ads.) | Nouns, as all filter names are. Google also says SafeSearch in Spain. |
| Parental controls, Privacy (a filter's sections) | Control parental, Privacidad | | |
| Not offered by (a service), carries over | No disponible en, pasa como está | "Tu regla pasa como está" (your rule carries over as it is) | |
| Get around (a rule) | saltarse | "Un dispositivo con su propio DNS puede saltarse esto." (… can get around this.) | Not evadir or eludir, which are for the law. |
| Social media, gaming, messaging | Redes sociales, Juegos, Mensajería | "Solo juegos" (gaming only) | Not Social or Gaming. Not Mensajes, the name of Apple's and Google's own app, which can keep working while the category is blocked. |
| Video | Video | "Video" | Spain: Vídeo. |
| Adult (the category) | Contenido +18. In a sentence: contenido para adultos | "Contenido +18 · Bloqueo" (adult, blocked) | Not Erotismo, which sounds like a genre on offer and is too mild for pornography. Not "Para adultos" or "Adultos", which is the people: "Adultos · Con bloqueo" would block the parents. |
| Gambling | Apuestas | "Apuestas" | Not Juegos de azar, which is long and looks like Juegos. |
| Dating, AI | Citas, IA | | |
| Quarantine (the built-in rule) | la cuarentena, as a name Cuarentena | "¿Activar la cuarentena?" (Turn on Quarantine?) | |
| Lock DNS (the built-in rule) | Protección de DNS | "Protección de DNS" (DNS protection) | Not "Bloquear DNS", which reads as blocking DNS itself. The rule keeps devices on the home's own DNS. |
| Built-in (a rule, a category) | de FamilyFi | "“Cuarentena” es una regla de FamilyFi" (Quarantine is built in) | Not integrada, which is only for the built-in admin. |
| Block countries (the built-in rule) | Bloquear países | "Bloquear países" | |
| Bedtime | Hora de dormir | "Hora de dormir" | Not Tiempo de descanso or Tiempo de inactividad, the names of features by Google and (unconfirmed) Apple. |
| Children's bedtime, teens' bedtime | Hora de dormir de los niños, Hora de dormir de los adolescentes | | |
| Homework, dinner | Tarea, Cena | "Tarea" | Spain: Deberes. "Tarea" is understood there, "deberes" is less so in much of Latin America. |
| School mornings, school nights | Mañanas de clase, Noches antes de clase | | Not "Noches de clase", which are evening classes, and not "Noches entre semana", which leaves out Sunday. |

The names from Bedtime down are saved as a rule's name. A rule keeps the name it was saved with. After changing one here,
run `pnpm run i18n`, which adds it to `src/i18n/known-names.json`.

## People, groups and devices

| English | Spanish | Example | Not, and why |
| --- | --- | --- | --- |
| Family | la familia | "Familia" (the page) | |
| Things | Aparatos, one is un grupo de aparatos | "Personas y aparatos" (people and Things) | Not Cosas, which says nothing, and not Equipos, which are also teams. After a name in a narrow menu: "TV (grupo)" (TVs (group)). On a child's watch it is the same word. |
| Group (either kind) | el grupo | "Todos los grupos" (all groups) | |
| Everyone | todos los grupos (a rule), todas las personas (Lock DNS, which leaves Things out), toda la familia (people) | "En pausa para todos los grupos" (paused for everyone) | |
| Household | el hogar | "Tu hogar está listo." (Your household is ready.) | Not la casa, which is the building. |
| House, home | la casa | "Agregar una casa" (add a house), "casa principal" (main house) | |
| Your child, your kids | the name, te piden, or tus hijos | "Cuando tus hijos piden más tiempo" (when your child asks for more time) | Not tu hijo, see People and gender. Not el menor or el usuario. |
| Someone where a name would go | alguien de tu familia | "las reglas de alguien de tu familia" (your child's rules) | |
| Family member | el familiar | "Agregar un familiar" (add a family member) | The noun serves any gender. "Un familiar" is right for everyone. Not "persona nueva" for adding one, which sounds like a stranger. |
| Person | la persona | "Personas y aparatos" (people and Things) | For one member of the family, write familiar. |
| Child, teen, adult (roles) | In a list headed Rol: Infantil, Joven, Adulto. Beside a name: rol infantil, rol joven, rol adulto | "Sam · rol adulto" (Sam, adult) | The word agrees with "rol", not with the person. Not Niño or Adulto alone beside a name. In a sentence: "las personas con rol infantil", "las personas adultas". Over a list of times the plurals are fine: "Niños: {{times}}", "Adolescentes", "Adultos". |
| A parent (said to a child) | tus padres | "Pide a tus padres que lo activen." (Ask a parent to turn it back on.) | Also for one parent. Not papás, which is regional, and not "tu padre o tu madre". |
| Parent, adult (said to a parent) | una persona adulta | "en el teléfono de una persona adulta" (on a parent's phone) | |
| Device | el dispositivo | "3 dispositivos" (3 devices) | |
| Phone | el teléfono | "Configurar en el teléfono" (set up on phone) | Not móvil (Spain) or celular (Latin America). |
| Tablet | la tableta | "Esta tableta" (this tablet) | Spain also says tablet. |
| Computer | la computadora | "una computadora en casa" (a computer at home) | Spain: el ordenador. Not el equipo, which is also a team. |
| Watch | Apple: el Apple Watch, short el Watch. Others: el reloj | "Configurar reloj" (set up watch) | |
| TV | la TV | "Vincular una TV" (pair a TV) | Short, and understood everywhere. Not el televisor, which is long. |
| Speaker, printer, console | el altavoz, la impresora, la consola de juegos | | Latin America also says bocina or parlante, but altavoz is known everywhere. |
| Block button default (a group's setting) | Qué controla el botón “Bloquear” | "Qué controla el botón “Bloquear”: Todo internet" (Block button default: All internet) | Not "predeterminado", which doesn't say what it does. |
| Monogram | Iniciales | "Iniciales, hasta 4 caracteres" (up to 4 characters) | Not monograma, which is embroidery. |
| House area | Zona de la casa | "Borrar la zona de la casa" (clear the house area) | |
| Unassigned | Sin asignar | "Hay 3 dispositivos nuevos en “Sin asignar”." (3 new devices are waiting in Unassigned.) | Not en cuarentena, which is the rule. |
| Assign | asignar | "Asignar dispositivos" (assign devices) | |
| Put in a group | poner en | "Poner en un grupo" (put in a group) | |
| Private Wi-Fi address | la dirección Wi-Fi privada | "Dirección Wi-Fi privada → Desactivada" (off) | Apple's own words. |
| Isn't checking in | no se comunica con FamilyFi | "{{phone}} no se comunica con FamilyFi" | |

## Network and gateway

| English | Spanish | Example | Not, and why |
| --- | --- | --- | --- |
| Gateway | el gateway | "No se puede conectar con tu gateway" (can't reach your gateway) | UniFi's own Spanish pages for Mexico keep the word, and the product is called Cloud Gateway. Not el router, and not puerta de enlace or pasarela, which a parent doesn't know either. |
| Can't reach | no se puede conectar con | "FamilyFi no puede conectar con tu gateway" | Not alcanzar. |
| Firewall | el firewall | | UniFi in Spain also says cortafuegos. |
| Wi-Fi | el Wi-Fi | "el Wi-Fi de casa" (home Wi-Fi) | Apple in Spain writes wifi in places. |
| Home network, network | la red de casa, la red | "Dirección en la red de casa" (home network address) | Not red doméstica. |
| At home, away | en casa, fuera de casa | "en casa y fuera de casa" (at home and away) | |
| In-home access | Acceso en casa | "Acceso en casa" | |
| Remote access | el acceso remoto | "Activa el acceso remoto." (Turn on remote access.) | |
| Finding home, lookup service | Encontrar la dirección nueva, el servicio de direcciones | "el servicio de direcciones de FamilyFi" (FamilyFi's lookup service) | Not servicio de localización, which is about where a person is. |
| Route (to home) | la ruta | "Usar esta ruta" (use this route), "3 rutas" (3 routes) | |
| Quick tunnel | Quick Tunnel | "por Quick Tunnel" (through Quick tunnel) | A Cloudflare product name. |
| Watch (a network), manage (a network) | vigilar, administrar | "FamilyFi no administra la red Invitados" (Guests isn't managed by FamilyFi) | Vigilar is only for networks, never for people. Not gestionar, which is Spain's word. |
| UniFi policy | la política de UniFi. For a rule's own: la entrada en el gateway | "Cada franja es una entrada aparte" (each window is its own entry) | |
| Write to the gateway, apply | enviar al gateway, aplicar | "FamilyFi la envía ahora al gateway." (FamilyFi writes it to the gateway next.) | Not escribir. |
| Console (UniFi) | la consola UniFi | "en la consola UniFi" (in the UniFi console) | Always with UniFi: a console alone is for games. |
| Checkup | la Revisión, in a sentence with its article | "La Revisión encontró un problema" (Checkup found a problem) | Capital R, since it is a page. Not Chequeo, which is at the doctor's. |
| Check (verb) | revisar | "Revisar ahora" (check now) | Not chequear or comprobar. |
| Problem, note (in Checkup) | el problema, la nota | "2 notas" (2 notes) | Not aviso, which is the heads-up. |
| Sync | la sincronización, sincronizar | "Sincronizar ahora" (sync now) | |
| Maintenance | Mantenimiento | | |
| Applied, failed, partial, pending, superseded (a change) | Aplicado, Con errores, Parcial, Pendiente, Reemplazado | "Cambio aplicado" (applied) | They agree with "el cambio", never with a name. |
| DNS resolver, DNS server | el servidor DNS | "Revisa si tu servidor DNS filtra estas categorías." (Checks whether your DNS resolver filters these.) | Not "el resolver" or "resolutor". |
| Wired, wireless | Por cable, Por Wi-Fi | "Por cable · Sala" (wired, Sala) | Not cableado or inalámbrico, which would agree with a name. |
| Trust (a server, a certificate) | confiar en | "Confiar en este FamilyFi" (trust this FamilyFi) | |
| Fingerprint, pinned certificate | la huella, el certificado fijado | "Fijar este certificado" (pin this certificate) | |
| DNS-over-HTTPS endpoint, DoH override | la dirección DNS-over-HTTPS, el servidor propio | "Quitar servidor propio" (remove override) | Not la anulación. |
| DNS lookups | las consultas DNS | "tu gateway no ve esas consultas" (your gateway doesn't see those lookups) | |
| Tunnel, hostname, token | el túnel, el nombre de host, el token | "Nombre de host" (hostname) | |
| Cloudflare Automatic, Advanced, My domain | Cloudflare automático, Cloudflare avanzado, Mi dominio | "Conexión por Cloudflare automático" | |
| Computer FamilyFi runs on, FamilyFi host | la computadora donde funciona FamilyFi | | Not el anfitrión. |

UniFi's menu paths stay in English ("UniFi Network → Settings → WiFi"), since their Spanish names have not
been checked on a console set to Spanish. Apple's and Google's menus use the names on a phone in Spanish.

## Pairing, accounts and assistants

| English | Spanish | Example | Not, and why |
| --- | --- | --- | --- |
| Pair | vincular, la vinculación | "Vincular dispositivo" (pair device) | Google's word in Spain and Latin America. Not emparejar. Apple says enlazar for its watch, so quote that only when naming Apple's own button. |
| Pairing code | el código de vinculación | "Mostrar código de vinculación" (show pairing code) | |
| Check number (on a TV) | el número de control | "Número de control 42" | Not el código, which is the pairing code beside it. |
| Join (a home, on the TV) | unirse | "¿Unirse a esta casa?" (Join this home?) | |
| Connect (an agent, Home Assistant) | conectar | "Conectar un agente" (connect an agent) | |
| Revoke, unpair (a paired device) | desvincular | "¿Desvincular {{name}}?" (Revoke …?) | Not cerrar sesión, which is signing out. An API key in UniFi is "revocar". |
| Remove, delete | quitar, eliminar | "Eliminar regla" (delete rule) | Quitar takes something off a list. Eliminar destroys it. Not borrar, which is Clear: "Borrar" empties a field or a choice. For ticked devices, "Quitar selección" (clear), as Borrar would seem to delete them. Never eliminar with a person's name: "¿Eliminar el grupo {{name}}?" (delete …?). |
| Login (an account) | la cuenta | "Crear cuenta" (create login) | Not el login. A linked login is "la cuenta de {{name}}", not "vinculada", which is for devices. |
| Sign in, sign out | iniciar sesión, cerrar sesión | "Iniciar sesión" (sign in) | Not entrar, acceder or ingresar. "Signed out" is "Sesión cerrada". |
| Signed in as, acts as | Sesión iniciada como, actúa en nombre de | "Sesión iniciada como Sam" | |
| Username, password | el nombre de usuario, la contraseña | | Not la clave, which is the key. |
| API key | la clave API | "Pega una clave API." (Paste an API key.) | |
| Admin | admin | "¿Quitar el rol de admin?" (Turn off admin?) | Not administrador, which is long and has a gender. In a sentence: "otra persona con rol de admin" (another admin). |
| Built-in admin | la cuenta de admin integrada | "Esta es la cuenta de admin integrada." (This is the built-in admin account.) | Always with "cuenta", so that "integrada" agrees with our noun and it reads as an account, not a person. Not "admin de FamilyFi", which is every admin in the household, and not "admin de recuperación", its old name. |
| AI assistant (Claude, ChatGPT) | el asistente de IA | "Asistentes de IA" (AI assistants) | Not AI or bot. |
| AI agent (Claude Code, Codex) | el agente de IA | "Vincular agente" (Pair Agent) | |
| Claude | Claude | | Not claude.ai. |
| Source-available | Código fuente disponible | | Not código abierto, which it is not. |
| Rules only, read only, full access | Solo reglas, Solo lectura, Acceso completo | | |
| Asks only | Solo peticiones | | |
| Apple Watch paired with its iPhone | enlazado | "el Watch enlazado" (the paired Watch) | Only for Apple's own pairing. FamilyFi's is vincular. |
| Single-use (code) | de un solo uso | | |
| Linked login | la cuenta asociada | "Si hay una cuenta asociada, se queda." (A linked login stays.) | |
| Not theirs (a device) | No le pertenece | | |

## Everywhere

| English | Spanish | Example | Not, and why |
| --- | --- | --- | --- |
| Settings (FamilyFi's own page) | Ajustes | "En “Ajustes” › “Hogar”" (in Settings › Household) | Short, and known everywhere. |
| Settings (the phone's own app) | Configuración | "Abre Configuración" (open Settings) | Spain: Ajustes. Apple and Google both differ this way. |
| Setup (the page), set up | Primeros pasos, configurar | "Configurar el tiempo en pantalla" (set up Screen Time) | Not Configuración for our page, which is the phone's app. |
| Select, choose | elegir | "Elegir un grupo" (choose a group). For ticking a box: seleccionar | Not hacer clic. |
| Tap (only on a phone) | tocar | "Toca una para elegir sus grupos." (Tap one to choose its groups.) | Not pulsar or presionar. Press and hold is "mantén presionado". |
| Scan, paste, copy | escanear, pegar, copiar | "Escanea el código" (scan the code) | |
| Save | guardar | "Guardar" (save) | |
| Add | agregar | "Agregar una regla" (add a rule) | Spain: añadir. |
| Cancel, done, edit, back, continue, open | Cancelar, Listo, Editar, Atrás, Continuar, Abrir | | |
| Close, dismiss (a finding), hide | Cerrar, Descartar, Ocultar | | |
| Undo, skip, details, status | Deshacer, Omitir, Detalles, Estado | | |
| Starts, ends | empieza, termina | "“{{block}}” termina a las {{time}}" (ends at) | Not comienza or finaliza. |
| Countdown | la cuenta regresiva | "Cuenta regresiva de un bloqueo" (block countdown) | Spain: cuenta atrás. |
| Expires, expired | expirar | "Este código expiró." (This code expired.) | Not caducar, which Latin America uses for food, or vencer, which is for a bill. In a list: "Vinculación expirada". |
| Try again | On a button Reintentar. In a sentence: Inténtalo de nuevo | "Inténtalo de nuevo en un minuto." (Try again in a minute.) | |
| Something went wrong, couldn't … | Algo salió mal, No se pudo … | "No se pudo guardar." (Couldn't save.) | Not "Ups" or "Error al guardar". |
| Alert, notification | la notificación | "Notificaciones" (alerts) | Apple's and Google's word. Not la alerta, which frightens, and not el aviso, which is the heads-up. |
| Push relay | el servicio de envío de FamilyFi | | Not el relé. |
| e.g. | Por ejemplo, … | "Por ejemplo, Consolas" (e.g. Consoles) | Not "p. ej.". |
| App, website | la app, el sitio web | "Apps y sitios web" (apps and websites) | Not aplicación. |
| Profile | el perfil | "Perfil nuevo" (new profile) | |
| Update, version, release | actualizar, la actualización, la versión | "Hay una actualización" (there is an update) | |
| Screen Time | Tiempo en pantalla | "Tiempo en pantalla" | Apple's own words. Spain: Tiempo de uso. |
| Always allowed (Screen Time) | Siempre permitidas | | Apple's own words in Latin America. It agrees with "apps". |
| Family Sharing | Compartir en familia (unconfirmed) | "{{phone}} no está en tu grupo de Compartir en familia" (… isn't in your Family Sharing) | Spain: En familia. |
| Apps With Screen Time Access | Apps con acceso a Tiempo en pantalla (unconfirmed) | | A menu in the iPhone's settings. |
| Shortcuts, Control Center | Atajos, centro de control | | Apple's own words. Android's shortcuts are "accesos directos". |
| Passcode, Precise Location | el código, Ubicación precisa | "Configura un código para este iPhone." (Set a passcode for this iPhone.) | Apple's own words in Latin America. Spain: Ubicación exacta. |
| Location, Always (the choice) | la ubicación, Siempre | "Usar la ubicación" (use location) | |
| While Using the App (the choice) | Al usar la app (unconfirmed) | "Elige “Al usar la app”." (Choose While Using the App.) | |
| iCloud Private Relay | Retransmisión privada de iCloud | | Apple's own words. Spain: Relay privado de iCloud. |
| Nearby devices (Android) | Dispositivos cercanos | "FamilyFi Me necesita “Dispositivos cercanos”" (needs Nearby devices) | Google's own words. |
| Quick Settings, tile (Android) | Configuración rápida, la tarjeta | "Agregar a Configuración rápida" (add to Quick Settings) | Google's own words. Spain: Ajustes rápidos, recuadro. |
| Home screen | Android: la pantalla principal. iPhone: la pantalla de inicio | | Their own words. Spain says pantalla de inicio for both. |
| Lock screen | la pantalla de bloqueo | | Apple in Latin America says pantalla bloqueada, but this is clear everywhere. |
| Cellular data | los datos móviles | "Los datos móviles no cambian." (Cellular data is not affected.) | Not datos celulares, which Spain doesn't use. This names no menu, so the Latin American name isn't needed. |
| Backup, export | la copia de seguridad, la exportación | "Exportar hogar" (export household) | Not el respaldo, which Spain doesn't use. |
| Time zone | la zona horaria | | |
| Weekdays, weekends, every day, daily | Entre semana, Fines de semana, Todos los días, A diario | | |
| Noon, just now | Mediodía, ahora mismo | | |

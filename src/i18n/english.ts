/**
 * English, for server code, scripts and tests that write it on purpose. It holds every English
 * sentence, so ESLint stops `src/lib`, `src/ui` and `src/components`, which the browser and the apps
 * load, from importing it: they take `words`.
 */
import alerts from "./en/alerts.json";
import child from "./en/child.json";
import connect from "./en/connect.json";
import countries from "./en/countries.json";
import devices from "./en/devices.json";
import errors from "./en/errors.json";
import groups from "./en/groups.json";
import intents from "./en/intents.json";
import lengths from "./en/lengths.json";
import me from "./en/me.json";
import phone from "./en/phone.json";
import rules from "./en/rules.json";
import settings from "./en/settings.json";
import setup from "./en/setup.json";
import shell from "./en/shell.json";
import time from "./en/time.json";
import tv from "./en/tv.json";
import waits from "./en/waits.json";
import watch from "./en/watch.json";
import { createWords, type Area, type Table, type Words } from "./words";

export const ENGLISH_TABLE = { alerts, child, connect, countries, devices, errors, groups, intents, lengths, me, phone, rules, settings, setup, shell, time, tv, waits, watch } satisfies Record<Area, Table[string]>;

export const ENGLISH: Words = createWords("en", ENGLISH_TABLE);

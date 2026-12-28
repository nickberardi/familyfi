/** Every language's text, for the server, and writing in any of them. */
import { canonicalTag } from "./languages";
import deAlerts from "./de/alerts.json";
import deChild from "./de/child.json";
import deConnect from "./de/connect.json";
import deCountries from "./de/countries.json";
import deDevices from "./de/devices.json";
import deErrors from "./de/errors.json";
import deGroups from "./de/groups.json";
import deIntents from "./de/intents.json";
import deLengths from "./de/lengths.json";
import deMe from "./de/me.json";
import dePhone from "./de/phone.json";
import deRules from "./de/rules.json";
import deSettings from "./de/settings.json";
import deSetup from "./de/setup.json";
import deShell from "./de/shell.json";
import deTime from "./de/time.json";
import deTv from "./de/tv.json";
import deWaits from "./de/waits.json";
import deWatch from "./de/watch.json";
import frAlerts from "./fr/alerts.json";
import frChild from "./fr/child.json";
import frConnect from "./fr/connect.json";
import frCountries from "./fr/countries.json";
import frDevices from "./fr/devices.json";
import frErrors from "./fr/errors.json";
import frGroups from "./fr/groups.json";
import frIntents from "./fr/intents.json";
import frLengths from "./fr/lengths.json";
import frMe from "./fr/me.json";
import frPhone from "./fr/phone.json";
import frRules from "./fr/rules.json";
import frSettings from "./fr/settings.json";
import frSetup from "./fr/setup.json";
import frShell from "./fr/shell.json";
import frTime from "./fr/time.json";
import frTv from "./fr/tv.json";
import frWaits from "./fr/waits.json";
import frWatch from "./fr/watch.json";
import esAlerts from "./es/alerts.json";
import esChild from "./es/child.json";
import esConnect from "./es/connect.json";
import esCountries from "./es/countries.json";
import esDevices from "./es/devices.json";
import esErrors from "./es/errors.json";
import esGroups from "./es/groups.json";
import esIntents from "./es/intents.json";
import esLengths from "./es/lengths.json";
import esMe from "./es/me.json";
import esPhone from "./es/phone.json";
import esRules from "./es/rules.json";
import esSettings from "./es/settings.json";
import esSetup from "./es/setup.json";
import esShell from "./es/shell.json";
import esTime from "./es/time.json";
import esTv from "./es/tv.json";
import esWaits from "./es/waits.json";
import esWatch from "./es/watch.json";
import itAlerts from "./it/alerts.json";
import itChild from "./it/child.json";
import itConnect from "./it/connect.json";
import itCountries from "./it/countries.json";
import itDevices from "./it/devices.json";
import itErrors from "./it/errors.json";
import itGroups from "./it/groups.json";
import itIntents from "./it/intents.json";
import itLengths from "./it/lengths.json";
import itMe from "./it/me.json";
import itPhone from "./it/phone.json";
import itRules from "./it/rules.json";
import itSettings from "./it/settings.json";
import itSetup from "./it/setup.json";
import itShell from "./it/shell.json";
import itTime from "./it/time.json";
import itTv from "./it/tv.json";
import itWaits from "./it/waits.json";
import itWatch from "./it/watch.json";
import { ENGLISH_TABLE } from "./english";
import { layered } from "./layers";
import { createWords, type Area, type Table, type Words } from "./words";

/**
 * Every language's files. A region (`de-AT`) gets an entry only for the text that differs from its
 * language's.
 */
export const FILES: Record<string, Table> = {
  en: ENGLISH_TABLE,
  de: {
    alerts: deAlerts,
    child: deChild,
    connect: deConnect,
    countries: deCountries,
    devices: deDevices,
    errors: deErrors,
    groups: deGroups,
    intents: deIntents,
    lengths: deLengths,
    me: deMe,
    phone: dePhone,
    rules: deRules,
    settings: deSettings,
    setup: deSetup,
    shell: deShell,
    time: deTime,
    tv: deTv,
    waits: deWaits,
    watch: deWatch,
  },
  fr: {
    alerts: frAlerts,
    child: frChild,
    connect: frConnect,
    countries: frCountries,
    devices: frDevices,
    errors: frErrors,
    groups: frGroups,
    intents: frIntents,
    lengths: frLengths,
    me: frMe,
    phone: frPhone,
    rules: frRules,
    settings: frSettings,
    setup: frSetup,
    shell: frShell,
    time: frTime,
    tv: frTv,
    waits: frWaits,
    watch: frWatch,
  },
  es: {
    alerts: esAlerts,
    child: esChild,
    connect: esConnect,
    countries: esCountries,
    devices: esDevices,
    errors: esErrors,
    groups: esGroups,
    intents: esIntents,
    lengths: esLengths,
    me: esMe,
    phone: esPhone,
    rules: esRules,
    settings: esSettings,
    setup: esSetup,
    shell: esShell,
    time: esTime,
    tv: esTv,
    waits: esWaits,
    watch: esWatch,
  },
  it: {
    alerts: itAlerts,
    child: itChild,
    connect: itConnect,
    countries: itCountries,
    devices: itDevices,
    errors: itErrors,
    groups: itGroups,
    intents: itIntents,
    lengths: itLengths,
    me: itMe,
    phone: itPhone,
    rules: itRules,
    settings: itSettings,
    setup: itSetup,
    shell: itShell,
    time: itTime,
    tv: itTv,
    waits: itWaits,
    watch: itWatch,
  },
};

/** A language's text, in `areas` or in all of them. */
export function tableFor(locale: string, areas?: readonly Area[], files: Record<string, Table> = FILES): Table {
  return layered(files, locale, areas);
}

/**
 * What writes each language's text, made once. Kept by the files it reads (`de` for `de-AT` until that
 * region has its own), so the tags a request makes up never add to it.
 */
const writers = new Map<string, Words["t"]>();

/** A language's words. One FamilyFi has no text in is English, plural rules included. */
export function wordsFor(locale: string, hour12 = true): Words {
  const asked = canonicalTag(locale);
  const tag = asked && FILES[asked.split("-")[0]!] ? asked : "en";
  const files = FILES[tag] ? tag : tag.split("-")[0]!;
  let t = writers.get(files);
  if (!t) {
    t = createWords(files, tableFor(files)).t;
    writers.set(files, t);
  }
  return { locale: tag, hour12, t };
}

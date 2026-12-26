/** Loading a language's text: its region over its language over English. */
import { canonicalTag } from "./languages";
import deLengths from "./de/lengths.json";
import deWaits from "./de/waits.json";
import enAlerts from "./en/alerts.json";
import enChild from "./en/child.json";
import enConnect from "./en/connect.json";
import enCountries from "./en/countries.json";
import enDevices from "./en/devices.json";
import enGroups from "./en/groups.json";
import enLengths from "./en/lengths.json";
import enMe from "./en/me.json";
import enPhone from "./en/phone.json";
import enRules from "./en/rules.json";
import enSettings from "./en/settings.json";
import enSetup from "./en/setup.json";
import enShell from "./en/shell.json";
import enSiri from "./en/siri.json";
import enTime from "./en/time.json";
import enTv from "./en/tv.json";
import enWaits from "./en/waits.json";
import enWatch from "./en/watch.json";
import { createWords, type Table, type Words } from "./words";

/**
 * Every language's files. A region (`de-AT`) gets an entry only for the text that differs from its
 * language's.
 */
export const FILES: Record<string, Table> = {
  en: { alerts: enAlerts, child: enChild, connect: enConnect, countries: enCountries, devices: enDevices, groups: enGroups, lengths: enLengths, me: enMe, phone: enPhone, rules: enRules, settings: enSettings, setup: enSetup, shell: enShell, siri: enSiri, time: enTime, tv: enTv, waits: enWaits, watch: enWatch },
  de: { lengths: deLengths, waits: deWaits },
};

export function tableFor(locale: string, files: Record<string, Table> = FILES): Table {
  const tag = canonicalTag(locale);
  const table: Table = {};
  for (const layer of ["en", tag?.split("-")[0], tag]) {
    for (const [area, entries] of Object.entries((layer && files[layer]) || {})) {
      table[area] = { ...table[area], ...entries };
    }
  }
  return table;
}

export function wordsFor(locale: string): Words {
  // English text needs English plural rules.
  const tag = canonicalTag(locale);
  return createWords(tag && FILES[tag.split("-")[0]!] ? tag : "en", tableFor(locale));
}

/**
 * The mock household (`FAMILYFI_MODE` dev, test and demo): who lives there, their equipment, and the rules on them.
 * `dev-seed.ts` writes it to the database and `unifi/dev-mock.ts` reports its online
 * devices as UniFi clients, so the two agree on every MAC without importing each other.
 *
 * It is broad on purpose — every card, rule and device state the UI draws has a subject:
 * adults with no rules, teens sharing rules, a child on suggested schedules, a paused
 * member, a things group with an allowance, Things shared with children (TV and Games), a paused
 * rule, a group with no rules, devices
 * offline and unassigned. The browser specs lean on some of it: Betsy (desktop) and Abby
 * (phone) are the groups they edit, Betsy holds no category rule, and TV is the things
 * group they pause.
 */

import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem } from "@/lib/filter-items";
import type { FilterValue } from "@/lib/rules";

export type DevNetwork = "lan" | "iot";

export type DevGroup =
  | { kind: "family"; name: string; familyRole: "adult" | "teen" | "child" }
  | { kind: "things"; name: string; monogram: string; /** Shared with children in FamilyFi Me. */ kidsCanAsk?: boolean };

export const DEV_GROUPS: readonly DevGroup[] = [
  { kind: "family", name: "Nick", familyRole: "adult" },
  { kind: "family", name: "Melinda", familyRole: "adult" },
  { kind: "family", name: "Betsy", familyRole: "teen" },
  { kind: "family", name: "Abby", familyRole: "teen" },
  { kind: "family", name: "Cassie", familyRole: "child" },
  { kind: "things", name: "TV", monogram: "TV", kidsCanAsk: true },
  { kind: "things", name: "Computers", monogram: "PC" },
  { kind: "things", name: "Games", monogram: "GAME", kidsCanAsk: true },
  { kind: "things", name: "Servers", monogram: "SRV" },
];

/** The administrator login, linked to Nick's card. Melinda is an adult with no login. */
export const DEV_ADMIN = { username: "nick", displayName: "Nick", group: "Nick" } as const;

export type DevDevice = {
  mac: string;
  name: string;
  /** Group name, or null for a device left unassigned. */
  group: string | null;
  network: DevNetwork;
  type: "WIRED" | "WIRELESS";
  /** Index into the fixture access points (Upstairs AP, Living Room AP), for wireless clients. */
  accessPoint?: 0 | 1;
  /** Reported by the mock gateway as connected now. */
  online: boolean;
};

/**
 * Makers' IEEE prefixes, so FamilyFi names each maker and the checkup finds the Sonos speakers.
 * A device given none keeps a locally administered address: on Wi-Fi that is a phone's private
 * address, which Galaxy S24 and Melinda's iPhone use so the checkup has them to show.
 */
const OUI = {
  apple: "f0:18:98",
  roku: "b0:a7:37",
  amazon: "44:65:0d",
  nintendo: "98:b6:e9",
  gigabyte: "e0:d5:5e",
  sonos: "5c:aa:fd",
  sony: "ac:9b:0a",
} as const;

const device = (n: number, rest: Omit<DevDevice, "mac">, maker?: keyof typeof OUI): DevDevice => ({
  mac: `${maker ? OUI[maker] : "02:00:00"}:00:01:${n.toString(16).padStart(2, "0")}`,
  ...rest,
});

export const DEV_DEVICES: readonly DevDevice[] = [
  device(1, { name: "Nick's iPhone", group: "Nick", network: "lan", type: "WIRELESS", accessPoint: 0, online: true }, "apple"),
  device(2, { name: "Nick's MacBook Pro", group: "Nick", network: "lan", type: "WIRELESS", accessPoint: 0, online: true }, "apple"),
  device(3, { name: "Nick's Apple Watch", group: "Nick", network: "lan", type: "WIRELESS", online: false }, "apple"),
  device(4, { name: "Melinda's iPhone", group: "Melinda", network: "lan", type: "WIRELESS", accessPoint: 1, online: true }),
  device(5, { name: "Melinda's iPad", group: "Melinda", network: "lan", type: "WIRELESS", online: false }, "apple"),
  device(6, { name: "Betsy's iPhone", group: "Betsy", network: "lan", type: "WIRELESS", accessPoint: 0, online: true }, "apple"),
  device(7, { name: "Betsy's MacBook Air", group: "Betsy", network: "lan", type: "WIRELESS", accessPoint: 0, online: true }, "apple"),
  device(8, { name: "Abby's iPhone", group: "Abby", network: "lan", type: "WIRELESS", accessPoint: 0, online: true }, "apple"),
  device(9, { name: "Abby's iPad", group: "Abby", network: "lan", type: "WIRELESS", online: false }, "apple"),
  device(10, { name: "Cassie's iPad", group: "Cassie", network: "lan", type: "WIRELESS", accessPoint: 1, online: true }, "apple"),
  device(11, { name: "Cassie's Kindle", group: "Cassie", network: "lan", type: "WIRELESS", online: false }, "amazon"),
  device(12, { name: "Living Room Apple TV", group: "TV", network: "iot", type: "WIRED", online: true }, "apple"),
  device(13, { name: "Bedroom Roku", group: "TV", network: "iot", type: "WIRELESS", accessPoint: 0, online: true }, "roku"),
  device(14, { name: "Family iMac", group: "Computers", network: "lan", type: "WIRED", online: true }),
  device(15, { name: "Office PC", group: "Computers", network: "lan", type: "WIRED", online: true }),
  device(16, { name: "Xbox Series X", group: "Games", network: "iot", type: "WIRED", online: true }),
  device(17, { name: "PlayStation 5", group: "Games", network: "iot", type: "WIRED", online: false }, "sony"),
  device(18, { name: "Nintendo Switch", group: "Games", network: "iot", type: "WIRELESS", accessPoint: 1, online: true }, "nintendo"),
  device(19, { name: "Synology NAS", group: "Servers", network: "lan", type: "WIRED", online: true }),
  device(20, { name: "Raspberry Pi", group: "Servers", network: "lan", type: "WIRED", online: true }),
  device(21, { name: "Home Assistant", group: "Servers", network: "iot", type: "WIRED", online: true }),
  // Unassigned, so the Devices quarantine banner and its counts have subjects.
  device(22, { name: "Guest Laptop", group: null, network: "lan", type: "WIRELESS", accessPoint: 1, online: true }, "gigabyte"),
  device(23, { name: "Galaxy S24", group: null, network: "lan", type: "WIRELESS", accessPoint: 0, online: true }),
  device(24, { name: "Echo Dot", group: null, network: "iot", type: "WIRELESS", accessPoint: 1, online: true }, "amazon"),
  // One Sonos wired and two on Wi-Fi, on the IoT network the phones are not on, for the checkup.
  device(25, { name: "Living Room Sonos Arc", group: "TV", network: "iot", type: "WIRED", online: true }, "sonos"),
  device(26, { name: "Kitchen Sonos Era 100", group: "TV", network: "iot", type: "WIRELESS", accessPoint: 1, online: true }, "sonos"),
  device(27, { name: "Bedroom Sonos One", group: "TV", network: "iot", type: "WIRELESS", accessPoint: 0, online: true }, "sonos"),
];

/** An address on the device's network, unique per device. */
export function devDeviceIp(item: DevDevice): string {
  const host = 20 + DEV_DEVICES.indexOf(item);
  return item.network === "lan" ? `192.0.2.${host}` : `198.51.100.${host}`;
}

/**
 * Apps for the mock DPI catalog beside the fixture's, so an app rule reads like one.
 * The ids are made up; nothing outside the mock sends them anywhere.
 */
export const DEV_APPS = [
  { id: 20001, name: "YouTube" },
  { id: 20002, name: "Roblox" },
  { id: 20003, name: "TikTok" },
  { id: 20004, name: "Fortnite" },
  { id: 20005, name: "Discord" },
  { id: 20006, name: "Netflix" },
] as const;

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const SCHOOL_DAYS = [1, 2, 3, 4, 5];
const SCHOOL_NIGHTS = [0, 1, 2, 3, 4];

export type DevRule = {
  name: string;
  kind: "internet" | "filter";
  groups: string[];
  windows?: { name: string; days: number[]; start: string; end: string }[];
  /** What a filter rule blocks, by the filter plugin's item ids. */
  filterValues?: Record<string, FilterValue>;
};

/**
 * One rule of every shape the Rules page and the cards draw: internet windows (two for the
 * child, one shared by both teens, two in one rule for the TV), category schedules, an
 * always-on category, an app rule, a shared website rule, and groups with no rule at all.
 */
/** The groups the seed household's Lock DNS covers, switched on: the teens and the child. */
export const DEV_LOCK_DNS_GROUPS: readonly string[] = ["Betsy", "Abby", "Cassie"];

export const DEV_RULES: readonly DevRule[] = [
  { name: "Bedtime", kind: "internet", groups: ["Cassie"], windows: [{ name: "Bedtime", days: EVERY_DAY, start: "20:00", end: "07:00" }] },
  { name: "Homework", kind: "internet", groups: ["Cassie"], windows: [{ name: "Homework", days: SCHOOL_DAYS, start: "15:30", end: "17:30" }] },
  { name: "Kid apps", kind: "filter", groups: ["Cassie"], filterValues: { [dpiAppItem(20001)]: true, [dpiAppItem(20002)]: true, [dpiAppItem(20003)]: true } },
  { name: "School nights", kind: "internet", groups: ["Betsy", "Abby"], windows: [{ name: "", days: SCHOOL_NIGHTS, start: "22:30", end: "07:00" }] },
  { name: "No TikTok", kind: "filter", groups: ["Betsy", "Abby"], filterValues: { [BLOCKED_WEBSITES]: ["tiktok.com", "tiktokcdn.com"] } },
  { name: "Late gaming", kind: "filter", groups: ["Abby"], filterValues: { [dpiCategoryItem(8)]: true }, windows: [{ name: "Late", days: EVERY_DAY, start: "21:00", end: "23:00" }] },
  {
    name: "TV downtime",
    kind: "internet",
    groups: ["TV"],
    windows: [
      { name: "Dinner", days: EVERY_DAY, start: "18:00", end: "20:00" },
      { name: "Overnight", days: EVERY_DAY, start: "23:00", end: "07:00" },
    ],
  },
  {
    name: "TV video evenings",
    kind: "filter",
    groups: ["TV"],
    filterValues: { [dpiCategoryItem(4)]: true },
    windows: [
      { name: "After school", days: SCHOOL_DAYS, start: "16:00", end: "18:00" },
      { name: "Late", days: EVERY_DAY, start: "21:00", end: "23:00" },
    ],
  },
  {
    name: "Gaming hours",
    kind: "internet",
    groups: ["Games"],
    windows: [
      { name: "School day", days: SCHOOL_DAYS, start: "07:30", end: "15:30" },
      { name: "Overnight", days: EVERY_DAY, start: "22:00", end: "07:00" },
    ],
  },
  { name: "Adult content", kind: "filter", groups: ["Computers"], filterValues: { [dpiCategoryItem(22)]: true } },
  { name: "Focus hours", kind: "filter", groups: ["Computers"], filterValues: { [dpiCategoryItem(24)]: true }, windows: [{ name: "Work", days: SCHOOL_DAYS, start: "09:00", end: "17:00" }] },
];

/**
 * What is happening right now, so each live state has a subject: Cassie is paused, Games
 * has an allowance on its internet rule, and Focus hours is paused for everyone. Each is
 * started by Nick and ends this long after the seed runs.
 */
export const DEV_LIVE_STATES = {
  pausedGroup: { group: "Cassie", forMs: 2 * 60 * 60 * 1000 },
  allowance: { group: "Games", rule: "Gaming hours", forMs: 90 * 60 * 1000 },
  pausedRule: { rule: "Focus hours", forMs: 45 * 60 * 1000 },
  by: "Nick",
} as const;

/** The household's category resolver: Cloudflare for Families, which filters malware and adult content. */
export const DEV_DOH_URL = "https://family.cloudflare-dns.com/dns-query";

export type DevVerdict = { slug: string; verdict: "blocked" | "partial" | "open"; blockedCount?: number };

/**
 * What a check through Cloudflare for Families reports, so every category's mark has a
 * verdict: Adult blocked, some of Dating, the rest open. Video is deliberately left
 * unmeasured, because "we never looked" has to stay visibly distinct from "we looked and
 * it is clear" — that is the pair most likely to regress, and collapsing it is exactly the
 * false assurance to avoid.
 */
export const DEV_UPSTREAM_VERDICTS: readonly DevVerdict[] = [
  { slug: "adult", verdict: "blocked" },
  { slug: "dating", verdict: "partial", blockedCount: 3 },
  { slug: "social", verdict: "open" },
  { slug: "gaming", verdict: "open" },
  { slug: "vpn", verdict: "open" },
  { slug: "ai", verdict: "open" },
  { slug: "gambling", verdict: "open" },
  { slug: "messaging", verdict: "open" },
];

import { minutesText } from "./alert-copy";
import { namesList } from "./checkup";
import type { HouseArea } from "./house-area";
import type { Account, ContentFilterTier, Group, UnifiSettings } from "./types";
import { consoleHostFromBaseUrl } from "./unifi-host";

export function managedNetworksLabel(unifi: UnifiSettings): string {
  if (unifi.manageAllNetworks) return "All site networks";
  const selected = unifi.networks.filter((network) => unifi.managedNetworkIds.includes(network.id));
  if (selected.length === 0) return "None — discovery watches no VLANs";
  return selected.map((network) => network.name).join(", ");
}

/** Settings › Gateway's facts. `mono` marks a machine value (a host, console or site ID), set in the code font. */
export function gatewayFacts(unifi: UnifiSettings | null): { k: string; v: string; mono?: true }[] {
  if (!unifi?.configured) {
    return [
      { k: "Console", v: "Not configured" },
      { k: "Host", v: "—" },
      { k: "Site", v: "—" },
      { k: "Networks", v: "—" },
    ];
  }
  const host =
    unifi.mode === "cloud"
      ? unifi.consoleId || "—"
      : consoleHostFromBaseUrl(unifi.baseUrl) || unifi.baseUrl || "—";
  return [
    { k: "Console", v: unifi.mode === "cloud" ? "Cloud" : "Local" },
    { k: unifi.mode === "cloud" ? "Console ID" : "Host", v: host, ...(host !== "—" ? { mono: true as const } : {}) },
    // The site's name once FamilyFi has read it; until then its ID.
    unifi.siteName ? { k: "Site", v: unifi.siteName } : { k: "Site", v: unifi.siteId || "—", ...(unifi.siteId ? { mono: true as const } : {}) },
    { k: "Networks", v: managedNetworksLabel(unifi) },
    { k: "TLS", v: unifi.tlsInsecure ? "Allow self-signed" : "Verify certificates" },
    { k: "Status", v: connectionStatusLabel(unifi.connectionStatus) },
    // Once a sync has read it.
    ...(unifi.contentFilterTier ? [{ k: "Content filter", v: contentFilterTierLabel(unifi.contentFilterTier) }] : []),
  ];
}

/** What the gateway's content filter can do, in a household's words. */
export function contentFilterTierLabel(tier: ContentFilterTier): string {
  if (tier === "full") return "Every category (UniFi CyberSecure)";
  if (tier === "free") return "Basic categories and ad blocking";
  return "Not available on this gateway";
}

export function connectionStatusLabel(status: string): string {
  if (status === "connected") return "Connected";
  if (status === "error") return "Error";
  if (status === "unconfigured") return "Not configured";
  return status;
}

export function keyState(unifi: UnifiSettings | null): { label: string; bg: string; ink: string } {
  if (!unifi?.configured) {
    return { label: "Missing", bg: "var(--ff-field-strong)", ink: "var(--ff-muted)" };
  }
  if (unifi.connectionStatus === "error") {
    return { label: "Failed", bg: "var(--ff-danger-tint)", ink: "var(--ff-danger)" };
  }
  return { label: "Working", bg: "var(--ff-on-tint)", ink: "var(--ff-on)" };
}

export function householdMemberNote(group: Pick<Group, "familyRole" | "deviceCount">, account?: Account): string {
  const devices = `${group.deviceCount} ${group.deviceCount === 1 ? "device" : "devices"}`;
  if (group.familyRole === "adult") {
    if (account?.isAdmin) return `Adult · admin · login ${account.username} · ${devices}`;
    // Only administrators use FamilyFi: a login without it cannot sign in.
    if (account) return `Adult · login ${account.username} · not an admin, can't sign in · ${devices}`;
    return `Adult · no FamilyFi login · ${devices}`;
  }
  if (group.familyRole === "teen") return `Teen · pause and schedule · ${devices}`;
  if (group.familyRole === "child") return `Child · pause and bedtime · ${devices}`;
  return devices;
}

export function usernameFromName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24);
}

/** The time zones the timezone field suggests; any IANA zone can be typed. */
export const TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "Europe/London",
  "Europe/Paris",
  "UTC",
] as const;

export const FAMILY_ROLE_CHOICES = ["child", "teen", "adult"] as const;

/**
 * The line under the Gateway card's time zone: where FamilyFi could read the UniFi console's zone and
 * the field shows it, whether it is already saved or only filled in; else none.
 */
export function consoleTimezoneHint(saved: string, consoleZone: string | undefined, draft: string): string | null {
  if (!consoleZone || draft !== consoleZone) return null;
  return saved === consoleZone ? SETTINGS_COPY.timezoneFromConsole : SETTINGS_COPY.timezoneConsoleOffer(saved);
}

/** The Settings page's words. */
export const SETTINGS_COPY = {
  title: "Settings",
  sub: "Household, gateway and maintenance",
  tabs: "Settings sections",
  gateway: "Gateway",
  timezone: "Timezone",
  saveTimezone: "Save timezone",
  /** Under the time zone while the saved one is the UniFi console's own. */
  timezoneFromConsole: "From your UniFi console.",
  /** Under the time zone while it is filled in from the console but not saved. */
  timezoneConsoleOffer: (saved: string) => `Filled in from your UniFi console. FamilyFi uses ${saved} until you save.`,
  /** Saves a new gateway again when the old one couldn't be reached, leaving its rules there. */
  forgetOldGateway: "Forget it and switch",
  editConnection: "Edit connection",
  /** Where a client that cannot change the gateway sends the household instead. */
  gatewayOnWeb: "Manage the gateway connection and networks in FamilyFi’s web Settings.",
  key: "UniFi API key",
  noKey: "No key saved",
  keyIssuer:
    "FamilyFi can’t issue or rotate this key — only a UniFi console admin can. Create one in your UniFi console, then paste it here. Revoking the old key in UniFi is what actually retires it.",
  keyIssuerElsewhere:
    "FamilyFi can’t issue or rotate this key — only a UniFi console admin can. Replace it in FamilyFi’s web Settings. Revoking the old key in UniFi is what actually retires it.",
  keyStored: "Stored encrypted · every UniFi call is made server-side, never from this browser.",
  keyStoredPhone: "Stored encrypted · every UniFi call is made server-side, never from this device.",
  household: "Household",
  householdSub: "Everyone can be paused and given schedules · adults can be admins with their own login",
  admin: "Admin",
  removeLogin: "Remove login",
  addMemberPlaceholder: "Add a family member",
  add: "Add",
  createLogin: "Create login",
  cancel: "Cancel",
  username: "Username",
  password: "Password",
  confirmPassword: "Confirm password",
  passwordPlaceholder: "At least 8 characters",
  confirmPlaceholder: "Type it again",
  loginNote: "This password unlocks FamilyFi only — the gateway keeps its own credentials.",
} as const;

/** Settings' tabs, in order: the household first, then the gateway, then the occasional maintenance. */
export const SETTINGS_TABS = [
  { value: "household", label: "Household" },
  { value: "gateway", label: "Gateway" },
  { value: "maintenance", label: "Maintenance" },
] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number]["value"];

/** The tab a link or address asks for; anything else opens Household. */
export function settingsTab(value: string | string[] | null | undefined): SettingsTab {
  const asked = Array.isArray(value) ? value[0] : value;
  return SETTINGS_TABS.find((tab) => tab.value === asked)?.value ?? "household";
}

/** The line under the key: why it is failing, or when it was last used. */
export function keyStatusLine(unifi: Pick<UnifiSettings, "connectionError"> | null, lastSweep: string | null, sweepAge: (iso: string) => string): string {
  if (unifi?.connectionError) return unifi.connectionError;
  if (lastSweep) return `Last sweep ${sweepAge(lastSweep)}`;
  return "Save a key to start discovery and quarantine.";
}

/** The recovery account's line in Household. */
export function recoveryNote(account: Pick<Account, "username">): string {
  return `Recovery admin · username ${account.username} · password is FAMILYFI_DEFAULT_PASSWORD on the server`;
}

export function createLoginTitle(group: Pick<Group, "name">): string {
  return `Create login for ${group.name}`;
}

/** The create-login form's first line: every login is an administrator's, so it says so before the password. */
export function createLoginLede(group: Pick<Group, "name">): string {
  return `${group.name} becomes an administrator and can change every rule. ${SETTINGS_COPY.loginNote}`;
}

/** What the new-login form says about the two passwords, and whether it can be sent. */
export function loginFormState(username: string, password: string, confirm: string) {
  const hint =
    password.length < 8 ? "At least 8 characters." : password !== confirm ? "The two passwords must match." : "Looks good — this login is only for FamilyFi.";
  const passwordsOk = password.length >= 8 && password === confirm;
  return { hint, passwordsOk, canCreate: passwordsOk && username.trim().length >= 2 };
}

/** Turning an adult's admin off: they lose FamilyFi entirely, so it asks first. */
export function removeAdminConfirm(account: Pick<Account, "username">, group: Pick<Group, "name">) {
  return {
    title: "Turn off admin?",
    message: `${account.username} is signed out and can no longer sign in to FamilyFi, and the phones, Watches and agents acting as ${group.name} are removed. ${group.name} stays in the household.`,
    confirmLabel: "Turn off admin",
  };
}

/** What removing a login does, where the platform asks first. */
export function removeLoginConfirm(account: Pick<Account, "username">, group: Pick<Group, "name">) {
  return {
    title: "Remove login?",
    message: `${account.username} is signed out and can no longer sign in, and the phones, Watches and agents acting as ${group.name} are removed. ${group.name} stays in the household.`,
    confirmLabel: "Remove login",
  };
}

/** Pair FamilyFi Me's card for asks: how long one waits for an answer, how long after Not now before they can ask again, and how long before a block FamilyFi Me gives its heads-up. */
export const ASKS_CARD_COPY = {
  title: "Asking for more time",
  sub: "When FamilyFi Me lets them ask, and how long an ask waits for you",
  timeout: "An ask waits for an answer",
  timeoutNote: "Then it closes, and they can ask again.",
  wait: "After Not now, they can ask again",
  ahead: "Heads-up before a block",
  aheadNote: "FamilyFi Me tells them this long before a block starts or ends, and they can ask for more time from then.",
} as const;

/** The waits the asks card offers for an unanswered ask, in minutes (the server takes 5 to 1440). */
export const ASK_TIMEOUT_CHOICES = [5, 15, 30, 60, 120, 240, 1440] as const;
/** The waits the asks card offers after Not now, in minutes (the server takes 0 to 1440). */
export const ASK_WAIT_CHOICES = [0, 15, 30, 60, 120] as const;
/** How long before a block the heads-up comes, in minutes (the server takes 0, off, to 30). */
export const ASK_AHEAD_CHOICES = [0, 2, 5, 10, 15] as const;

/**
 * A wait as Settings lists it: "Right away", "For 15 minutes", "For an hour", "For a day". A value
 * set elsewhere that is not a choice is listed too, so the menu shows what is set.
 */
export function askWaitLabel(minutes: number, kind: "timeout" | "wait" | "ahead"): string {
  // The heads-up: "Off", "5 minutes before".
  if (kind === "ahead") return minutes === 0 ? "Off" : `${minutesText(minutes)} before`;
  if (minutes === 0) return kind === "wait" ? "Right away" : "Never";
  // The wait reads with its label: "After Not now, they can ask again after 30 minutes".
  const lead = kind === "wait" ? "After" : "For";
  if (minutes === 1440) return `${lead} a day`;
  if (minutes === 60) return `${lead} an hour`;
  return `${lead} ${minutesText(minutes)}`;
}

/** Settings' choices for one of the waits, with the value set now among them. */
export function askWaitChoices(kind: "timeout" | "wait" | "ahead", current: number | undefined): { value: number; label: string }[] {
  const values: number[] = [...(kind === "timeout" ? ASK_TIMEOUT_CHOICES : kind === "ahead" ? ASK_AHEAD_CHOICES : ASK_WAIT_CHOICES)];
  if (current !== undefined && !values.includes(current)) values.push(current);
  return values.sort((a, b) => a - b).map((value) => ({ value, label: askWaitLabel(value, kind) }));
}

/** The House area card's words: where this house is, for a family with more than one. */
export const HOUSE_AREA_COPY = {
  title: "House area",
  sub: "If your family has more than one house, the FamilyFi app uses this to tell which house it’s in. Your devices’ own location never leaves them.",
  place: "Location",
  placePlaceholder: "38.8977, -77.0365",
  placeHint: "Latitude and longitude, as a map app shares them.",
  fromConsole: "Filled in from your UniFi console’s map. Check it, then save.",
  /** An info notice atop the card while FamilyFi reaches the console as a Local console, whose key can’t read the console’s map. */
  cloudKeyTitle: "Location can’t come from UniFi yet",
  cloudKeyNote: "FamilyFi reads your console’s map location only when it connects with Cloud console ID, in the web’s Gateway settings. Until then, type the location in here.",
  radius: "How far it reaches",
  save: "Save area",
  saving: "Saving…",
  clear: "Clear area",
  notSet: "Not set. With one house, nothing needs it.",
  clearConfirm: {
    title: "Clear the house area?",
    message: "FamilyFi forgets this house’s location and size, so the FamilyFi app can no longer tell this house from your others by location.",
    confirmLabel: "Clear area",
  },
  invalid: "Enter latitude and longitude, like 38.8977, -77.0365.",
  wifi: "Wi-Fi here",
  noWifi: "FamilyFi reads this house’s Wi-Fi names at its next Checkup.",
} as const;

/** The house's Wi-Fi names as one line, every name shown: "Home and Home IoT". */
export function houseWifiLine(names: string[]): string {
  return names.length ? namesList(names, names.length) : HOUSE_AREA_COPY.noWifi;
}

/** The sizes offered for a house area, in metres; the server takes 100 to 5,000. */
export const HOUSE_RADIUS_CHOICES = [100, 200, 300, 500, 1000, 2000, 5000] as const;

export { HOUSE_RADIUS_DEFAULT_METERS } from "./house-radius";

/** A house area's size in both units, so a family in either reads it: "200 m (about 660 ft)". */
export function houseRadiusLabel(meters: number): string {
  const feet = Math.round((meters * 3.28084) / 10) * 10;
  const metric = meters >= 1000 ? `${meters / 1000} km` : `${meters} m`;
  const imperial = feet >= 5280 ? `${Math.round((feet / 5280) * 10) / 10} mi` : `${feet.toLocaleString("en-US")} ft`;
  return `${metric} (about ${imperial})`;
}

/** The size menu: the usual sizes, and a size set elsewhere kept on offer. */
export function houseRadiusChoices(current: number | null | undefined): { value: number; label: string }[] {
  const sizes: number[] = [...HOUSE_RADIUS_CHOICES];
  if (current && !sizes.includes(current)) sizes.push(current);
  return sizes.sort((a, b) => a - b).map((value) => ({ value, label: houseRadiusLabel(value) }));
}

// One coordinate: a hemisphere letter before or after the number, or a sign. A letter between two
// numbers belongs to either, so the place is read both ways: first as the letter after the first number
// ("38.8977 N 77.0365 W"), then as the letter before the second ("N 38.8977 W 77.0365").
const houseCoordinate = (lastLetter: string) => String.raw`([NSEW])?\s*([-+]?\d+(?:\.\d+)?)\s*°?\s*${lastLetter}`;
const housePlace = (firstAfter: string) => new RegExp(String.raw`^\s*${houseCoordinate(firstAfter)}\s*(?:,\s*|\s+)${houseCoordinate("([NSEW])?")}\s*$`, "i");
const HOUSE_PLACES = [housePlace("([NSEW])?"), housePlace(String.raw`([NSEW](?![\s°]*[NSEW]?\s*[-+]?\d))?`)];

/**
 * Latitude and longitude typed or pasted as a map app shares them ("38.8977, -77.0365", or
 * "38.8977° N, 77.0365° W" with the hemisphere letters), or null when they are not a place on Earth.
 * The hemisphere letter may come before or after its number, never both. A letter on the wrong number,
 * a letter and a sign together, or any text left over is refused rather than guessed.
 */
export function parseHousePlace(text: string): { latitude: number; longitude: number } | null {
  const read = (before: string | undefined, number: string, after: string | undefined, positive: string, negative: string) => {
    const value = Number(number);
    if (before && after) return Number.NaN;
    const letter = before ?? after;
    if (!letter) return value;
    const hemisphere = letter.toUpperCase();
    if (/^[-+]/.test(number) || (hemisphere !== positive && hemisphere !== negative)) return Number.NaN;
    return hemisphere === negative ? -value : value;
  };
  const normal = text.replace(/[\u2212\u2013]/g, "-");
  for (const pattern of HOUSE_PLACES) {
    const match = pattern.exec(normal);
    if (!match) continue;
    const latitude = read(match[1], match[2]!, match[3], "N", "S");
    const longitude = read(match[4], match[5]!, match[6], "E", "W");
    if (Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) return { latitude, longitude };
  }
  return null;
}

/** A saved place as the field shows it, five decimals (about a metre). */
export function housePlaceText(area: { latitude: number; longitude: number } | null | undefined): string {
  if (!area) return "";
  const round = (value: number) => String(Math.round(value * 100000) / 100000);
  return `${round(area.latitude)}, ${round(area.longitude)}`;
}

/**
 * Whether the House area card has something to save: a place it can read that differs from the saved
 * one, or another size. The field shows a saved place rounded, so the two are compared as the field
 * shows them, and a place saved with more digits never reads as changed.
 */
export function houseAreaChanged(area: HouseArea | null, place: string, radiusMeters: number): boolean {
  const typed = parseHousePlace(place);
  if (!typed) return false;
  if (!area) return true;
  const saved = parseHousePlace(housePlaceText(area));
  return !saved || typed.latitude !== saved.latitude || typed.longitude !== saved.longitude || radiusMeters !== area.radiusMeters;
}

/** Settings › Household: whether devices find this home through FamilyFi's lookup service. */
export const ROUTE_LOOKUP_COPY = {
  title: "Finding home",
  switchLabel: "Let devices find this home through FamilyFi's lookup service",
  description:
    "If the address devices use to reach home changes, as a Quick tunnel's does after a restart, they find the new one through FamilyFi's lookup service without pairing again.",
  disclosureTitle: "What leaves your home",
  disclosure: [
    "FamilyFi's lookup service keeps one copy of the address Remote access publishes, such as your Quick tunnel, Tailscale or domain address. Your FamilyFi signs it so devices can tell it is genuine. Devices ask for it only when they can't reach home.",
    "Addresses on your home network and Cloudflare Access tokens never leave home. The lookup service never sees what devices send home.",
    "Turning this off removes the copy. Turning it on again starts a new copy, which devices pick up the next time they reach home.",
  ],
} as const;

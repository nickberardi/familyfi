import { dateLocale } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { namesList } from "./checkup";
import { roleLabel } from "./display";
import type { HouseArea } from "./house-area";
import type { Account, GatewayHealth, Group, UnifiSettings } from "./types";
import { consoleHostFromBaseUrl } from "./unifi-host";

export function managedNetworksLabel(unifi: UnifiSettings, { t }: Words): string {
  if (unifi.manageAllNetworks) return t("settings.gatewayAllNetworks");
  const selected = unifi.networks.filter((network) => unifi.managedNetworkIds.includes(network.id));
  if (selected.length === 0) return t("settings.gatewayNoNetworks");
  return selected.map((network) => network.name).join(", ");
}

/** Settings › Gateway's facts. `mono` marks a machine value (a host, console or site ID), set in the code font. */
export function gatewayFacts(unifi: UnifiSettings | null, words: Words): { k: string; v: string; mono?: true }[] {
  const { t } = words;
  const console = t("settings.gatewayConsole");
  const site = t("settings.gatewaySite");
  const networks = t("settings.gatewayNetworks");
  if (!unifi?.configured) {
    return [
      { k: console, v: t("settings.gatewayNotConfigured") },
      { k: t("settings.gatewayHost"), v: "—" },
      { k: site, v: "—" },
      { k: networks, v: "—" },
    ];
  }
  const cloud = unifi.mode === "cloud";
  const host = cloud ? unifi.consoleId || "—" : consoleHostFromBaseUrl(unifi.baseUrl) || unifi.baseUrl || "—";
  return [
    { k: console, v: t(cloud ? "settings.gatewayCloud" : "settings.gatewayLocal") },
    { k: t(cloud ? "settings.gatewayConsoleId" : "settings.gatewayHost"), v: host, ...(host !== "—" ? { mono: true as const } : {}) },
    // The site's name once FamilyFi has read it; until then its ID.
    unifi.siteName ? { k: site, v: unifi.siteName } : { k: site, v: unifi.siteId || "—", ...(unifi.siteId ? { mono: true as const } : {}) },
    { k: networks, v: managedNetworksLabel(unifi, words) },
    { k: t("settings.gatewayTls"), v: t(unifi.tlsInsecure ? "settings.gatewaySelfSigned" : "settings.gatewayVerify") },
    { k: t("settings.gatewayStatus"), v: connectionStatusLabel(unifi.connectionStatus, words) },
  ];
}

export function connectionStatusLabel(status: string, { t }: Words): string {
  if (status === "connected") return t("settings.gatewayConnected");
  if (status === "error") return t("settings.gatewayError");
  if (status === "unconfigured") return t("settings.gatewayNotConfigured");
  return status;
}

export function keyState(unifi: UnifiSettings | null, { t }: Words): { label: string; bg: string; ink: string } {
  if (!unifi?.configured) {
    return { label: t("settings.keyMissing"), bg: "var(--ff-field-strong)", ink: "var(--ff-muted)" };
  }
  if (unifi.connectionStatus === "error") {
    return { label: t("settings.keyFailed"), bg: "var(--ff-danger-tint)", ink: "var(--ff-danger)" };
  }
  return { label: t("settings.keyWorking"), bg: "var(--ff-on-tint)", ink: "var(--ff-on)" };
}

export function householdMemberNote(group: Pick<Group, "familyRole" | "deviceCount">, account: Account | undefined, words: Words): string {
  const { t } = words;
  const facts = [roleLabel(group.familyRole, words)];
  if (group.familyRole === "adult") {
    if (account?.isAdmin) facts.push(t("settings.memberAdmin"));
    if (account) facts.push(t("settings.memberLogin", { username: account.username }));
    else facts.push(t("settings.memberNoLogin"));
    // Only administrators use FamilyFi: a login without it cannot sign in.
    if (account && !account.isAdmin) facts.push(t("settings.memberNotAdmin"));
  }
  if (group.familyRole === "teen") facts.push(t("settings.memberTeen"));
  if (group.familyRole === "child") facts.push(t("settings.memberChild"));
  facts.push(t("devices.count", { count: group.deviceCount }));
  return facts.filter(Boolean).join(" · ");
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
export function consoleTimezoneHint(saved: string, consoleZone: string | undefined, draft: string, { t }: Words): string | null {
  if (!consoleZone || draft !== consoleZone) return null;
  return saved === consoleZone ? t("settings.timezoneFromConsole") : t("settings.timezoneOffer", { zone: saved });
}

/** The Settings page's words. */
export function settingsCopy({ t }: Words) {
  return {
    title: t("settings.title"),
    sub: t("settings.sub"),
    tabs: t("settings.tabs"),
    gateway: t("settings.gateway"),
    timezone: t("settings.timezone"),
    saveTimezone: t("settings.timezoneSave"),
    /** Saves a new gateway again when the old one couldn't be reached, leaving its rules there. */
    forgetOldGateway: t("settings.gatewayForgetOld"),
    editConnection: t("settings.gatewayEdit"),
    /** Where a client that cannot change the gateway sends the household instead. */
    gatewayOnWeb: t("settings.gatewayOnWeb"),
    key: t("settings.key"),
    noKey: t("settings.keyNone"),
    keyIssuer: t("settings.keyIssuer"),
    keyIssuerElsewhere: t("settings.keyIssuerElsewhere"),
    keyStored: t("settings.keyStored"),
    keyStoredPhone: t("settings.keyStoredPhone"),
    household: t("settings.household"),
    householdSub: t("settings.householdSub"),
    admin: t("settings.admin"),
    removeLogin: t("settings.loginRemove"),
    addMemberPlaceholder: t("settings.householdAddMember"),
    add: t("settings.householdAdd"),
    createLogin: t("settings.loginCreate"),
    cancel: t("settings.cancel"),
    username: t("settings.loginUsername"),
    password: t("settings.loginPassword"),
    confirmPassword: t("settings.loginConfirm"),
    passwordPlaceholder: t("settings.loginPasswordPlaceholder"),
    confirmPlaceholder: t("settings.loginConfirmPlaceholder"),
    loginNote: t("settings.loginNote"),
  } as const;
}

/** The web's form for how FamilyFi reaches the gateway, and its key editor. */
export function gatewayFormCopy({ t }: Words) {
  return {
    local: t("settings.gatewayModeLocal"),
    cloud: t("settings.gatewayModeCloud"),
    ip: t("settings.gatewayIp"),
    /** Where FamilyFi will send its requests, for the address typed so far. */
    talksTo: (host: string) => t("settings.gatewayAddress", { address: `https://${host.trim() || "…"}/proxy/network/integration` }),
    consoleId: t("settings.gatewayConsoleId"),
    site: t("settings.gatewaySite"),
    chooseSite: t("settings.gatewayChooseSite"),
    switchSite: t("settings.gatewaySwitchSite"),
    selfSigned: t("settings.gatewayAllowSelfSigned"),
    watchNote: t("settings.gatewayWatchNote"),
    watchAll: t("settings.gatewayWatchAll"),
    noVlans: t("settings.gatewayNoVlans"),
    saveNetworks: t("settings.gatewaySaveNetworks"),
    done: t("settings.done"),
    pasteKey: t("settings.keyPaste"),
    saveKey: t("settings.keySave"),
    replaceKey: t("settings.keyReplace"),
    test: t("settings.gatewayTest"),
    testFailed: t("settings.gatewayTestFailed"),
    saveFailed: t("settings.gatewaySaveFailed"),
  } as const;
}

/** Under the key being pasted: what to paste, then what saving it does. */
export function pastedKeyLine(looksRight: boolean, replaces: boolean, { t }: Words): string {
  if (!looksRight) return t("settings.keyPasteNote");
  return t(replaces ? "settings.keyLooksRightReplace" : "settings.keyLooksRight");
}

const TABS = ["household", "gateway", "maintenance"] as const;

export type SettingsTab = (typeof TABS)[number];

/** Settings' tabs, in order: the household first, then the gateway, then the occasional maintenance. */
export function settingsTabs({ t }: Words): readonly { value: SettingsTab; label: string }[] {
  const labels = { household: t("settings.tabHousehold"), gateway: t("settings.tabGateway"), maintenance: t("settings.tabMaintenance") };
  return TABS.map((value) => ({ value, label: labels[value] }));
}

/** The tab a link or address asks for; anything else opens Household. */
export function settingsTab(value: string | string[] | null | undefined): SettingsTab {
  const asked = Array.isArray(value) ? value[0] : value;
  return TABS.find((tab) => tab === asked) ?? "household";
}

/** The line under the key: why it is failing, that it works, or to save one; none while a saved key is set up. */
export function keyStatusLine(unifi: Pick<UnifiSettings, "connectionStatus" | "connectionError" | "apiKeyMasked"> | null, { t }: Words): string | null {
  if (unifi?.connectionError) return unifi.connectionError;
  if (unifi?.connectionStatus === "connected") return t("settings.keyReaching");
  if (unifi?.apiKeyMasked) return null;
  return t("settings.keySaveOne");
}

/** The create-login form's first line: every login is an administrator's, so it says so before the password. */
export function createLoginLede(group: Pick<Group, "name">, { t }: Words): string {
  return `${t("settings.loginCreateLede", { name: group.name })} ${t("settings.loginNote")}`;
}

/** Whether a new login's password is long enough and typed the same twice. */
export function newPasswordOk(password: string, confirm: string): boolean {
  return password.length >= 8 && password === confirm;
}

/** What the new-login form says about the two passwords, and whether it can be sent. */
export function loginFormState(username: string, password: string, confirm: string, { t }: Words) {
  const passwordsOk = newPasswordOk(password, confirm);
  const hint = password.length < 8 ? t("settings.loginTooShort") : passwordsOk ? t("settings.loginGood") : t("settings.loginNoMatch");
  return { hint, passwordsOk, canCreate: passwordsOk && username.trim().length >= 2 };
}

/** Turning an adult's admin off: they lose FamilyFi entirely, so it asks first. */
export function removeAdminConfirm(account: Pick<Account, "username">, group: Pick<Group, "name">, { t }: Words) {
  return {
    title: t("settings.adminOffTitle"),
    message: t("settings.adminOffBody", { username: account.username, name: group.name }),
    confirmLabel: t("settings.adminOffConfirm"),
  };
}

/** What removing a login does, where the platform asks first. */
export function removeLoginConfirm(account: Pick<Account, "username">, group: Pick<Group, "name">, { t }: Words) {
  return {
    title: t("settings.loginRemoveTitle"),
    message: t("settings.loginRemoveBody", { username: account.username, name: group.name }),
    confirmLabel: t("settings.loginRemove"),
  };
}

/** Pair FamilyFi Me's card for asks: how long one waits for an answer, how long after Not now before they can ask again, and how long before a block FamilyFi Me gives its heads-up. */
export function asksCardCopy({ t }: Words) {
  return {
    title: t("settings.asksTitle"),
    sub: t("settings.asksSub"),
    timeout: t("settings.asksTimeout"),
    timeoutNote: t("settings.asksTimeoutNote"),
    wait: t("settings.asksWait"),
    ahead: t("settings.asksAhead"),
    aheadNote: t("settings.asksAheadNote"),
  } as const;
}

export { ASK_AHEAD_CHOICES, ASK_TIMEOUT_CHOICES, ASK_WAIT_CHOICES, askWaitChoices, askWaitLabel } from "./wait-copy";

/** A place as the House area field shows one. */
const PLACE_EXAMPLE = "38.8977, -77.0365";

/** The House area card's words: where this house is, for a family with more than one. */
export function houseAreaCopy({ t }: Words) {
  return {
    title: t("settings.houseTitle"),
    sub: t("settings.houseSub"),
    place: t("settings.housePlace"),
    placePlaceholder: PLACE_EXAMPLE,
    placeHint: t("settings.housePlaceHint"),
    fromConsole: t("settings.houseFromConsole"),
    /** An info notice atop the card while FamilyFi reaches the console as a Local console, whose key can’t read the console’s map. */
    cloudKeyTitle: t("settings.houseCloudKeyTitle"),
    cloudKeyNote: t("settings.houseCloudKeyNote"),
    radius: t("settings.houseRadius"),
    save: t("settings.houseSave"),
    saving: t("settings.houseSaving"),
    clear: t("settings.houseClear"),
    notSet: t("settings.houseNotSet"),
    clearConfirm: {
      title: t("settings.houseClearTitle"),
      message: t("settings.houseClearBody"),
      confirmLabel: t("settings.houseClear"),
    },
    invalid: t("settings.houseInvalid", { place: PLACE_EXAMPLE }),
    wifi: t("settings.houseWifi"),
    noWifi: t("settings.houseNoWifi"),
  } as const;
}

/** The house's Wi-Fi names as one line, every name shown: "Home and Home IoT". */
export function houseWifiLine(names: string[], words: Words): string {
  return names.length ? namesList(names, names.length, words) : words.t("settings.houseNoWifi");
}

/** The sizes offered for a house area, in metres; the server takes 100 to 5,000. */
export const HOUSE_RADIUS_CHOICES = [100, 200, 300, 500, 1000, 2000, 5000] as const;

export { HOUSE_RADIUS_DEFAULT_METERS } from "./house-radius";

/** A house area's size in both units, so a family in either reads it: "200 m (about 660 ft)". */
export function houseRadiusLabel(meters: number, words: Words): string {
  const { t } = words;
  const shown = (value: number) => value.toLocaleString(dateLocale(words));
  const feet = Math.round((meters * 3.28084) / 10) * 10;
  return t("settings.houseSize", {
    metric: meters >= 1000 ? t("settings.houseKilometers", { value: shown(meters / 1000) }) : t("settings.houseMeters", { value: shown(meters) }),
    imperial: feet >= 5280 ? t("settings.houseMiles", { value: shown(Math.round((feet / 5280) * 10) / 10) }) : t("settings.houseFeet", { value: shown(feet) }),
  });
}

/** The size menu: the usual sizes, and a size set elsewhere kept on offer. */
export function houseRadiusChoices(current: number | null | undefined, words: Words): { value: number; label: string }[] {
  const sizes: number[] = [...HOUSE_RADIUS_CHOICES];
  if (current && !sizes.includes(current)) sizes.push(current);
  return sizes.sort((a, b) => a - b).map((value) => ({ value, label: houseRadiusLabel(value, words) }));
}

/** Each compass point by its English letter, and the entry with the reader's language's. */
const COMPASS = {
  N: "settings.houseNorth",
  S: "settings.houseSouth",
  E: "settings.houseEast",
  W: "settings.houseWest",
} as const;
type Compass = keyof typeof COMPASS;

/**
 * The compass point each letter names: the reader's language's (a German O is the east), and English's,
 * which map apps use too, unless the language gives that letter to another point.
 */
function compassLetters({ t }: Words): ReadonlyMap<string, Compass> {
  const points = Object.keys(COMPASS) as Compass[];
  return new Map([...points.map((point) => [point, point] as const), ...points.map((point) => [t(COMPASS[point]).toUpperCase(), point] as const)]);
}

// One coordinate: a hemisphere letter before or after the number, or a sign. A letter between two
// numbers belongs to either, so the place is read both ways: first as the letter after the first number
// ("38.8977 N 77.0365 W"), then as the letter before the second ("N 38.8977 W 77.0365").
function housePlaces(letter: string): RegExp[] {
  const coordinate = (lastLetter: string) => String.raw`(${letter})?\s*([-+]?\d+(?:\.\d+)?)\s*°?\s*${lastLetter}`;
  const place = (firstAfter: string) => new RegExp(String.raw`^\s*${coordinate(firstAfter)}\s*(?:,\s*|\s+)${coordinate(`(${letter})?`)}\s*$`, "i");
  return [place(`(${letter})?`), place(String.raw`(${letter}(?![\s°]*${letter}?\s*[-+]?\d))?`)];
}

/**
 * Latitude and longitude typed or pasted as a map app shares them ("38.8977, -77.0365", or
 * "38.8977° N, 77.0365° W" with the language's hemisphere letters), or null when they are not a place
 * on Earth. The hemisphere letter may come before or after its number, never both. A letter on the wrong
 * number, a letter and a sign together, or any text left over is refused rather than guessed.
 */
export function parseHousePlace(text: string, words: Words): { latitude: number; longitude: number } | null {
  const letters = compassLetters(words);
  const read = (before: string | undefined, number: string, after: string | undefined, positive: Compass, negative: Compass) => {
    const value = Number(number);
    if (before && after) return Number.NaN;
    const letter = before ?? after;
    if (!letter) return value;
    const hemisphere = letters.get(letter.toUpperCase());
    if (/^[-+]/.test(number) || (hemisphere !== positive && hemisphere !== negative)) return Number.NaN;
    return hemisphere === negative ? -value : value;
  };
  const normal = text.replace(/[\u2212\u2013]/g, "-");
  for (const pattern of housePlaces(`[${[...letters.keys()].join("")}]`)) {
    const match = pattern.exec(normal);
    if (!match) continue;
    const latitude = read(match[1], match[2]!, match[3], "N", "S"); // not shown: read from the place a parent types
    const longitude = read(match[4], match[5]!, match[6], "E", "W"); // not shown: read from the place a parent types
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
export function houseAreaChanged(area: HouseArea | null, place: string, radiusMeters: number, words: Words): boolean {
  const typed = parseHousePlace(place, words);
  if (!typed) return false;
  if (!area) return true;
  const saved = parseHousePlace(housePlaceText(area), words);
  return !saved || typed.latitude !== saved.latitude || typed.longitude !== saved.longitude || radiusMeters !== area.radiusMeters;
}

/** Settings › Household: whether devices find this home through FamilyFi's lookup service. */
export function routeLookupCopy({ t }: Words) {
  return {
    title: t("connect.lookupTitle"),
    switchLabel: t("settings.lookupSwitch"),
    description: t("settings.lookupBody"),
    disclosureTitle: t("settings.lookupDisclosure"),
    disclosure: [t("settings.lookupKeeps"), t("settings.lookupNever"), t("settings.lookupOff")],
  } as const;
}

/** FamilyFi's own requests to the gateway over the window, as three figures: how many, how often, and how many failed. */
export const REQUEST_FIGURES = ["total", "perMinute", "failed"] as const;

export function requestFigure(figure: (typeof REQUEST_FIGURES)[number], requests: GatewayHealth["requests"], words: Words): { value: string; label: string } {
  const { t } = words;
  if (figure === "total") return { value: String(requests.total), label: t("settings.gatewayRequestsTotal", { count: requests.total }) };
  if (figure === "failed") return { value: String(requests.errors), label: t("settings.gatewayRequestsFailed") };
  // One decimal, as the language writes it: "12.4".
  const perMinute = Number((requests.total / (requests.windowSec / 60)).toFixed(1));
  return { value: perMinute.toLocaleString(dateLocale(words), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }), label: t("settings.gatewayRequestsPerMinute") };
}

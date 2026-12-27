import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { tableFor } from "@/i18n/tables";
import { createWords } from "@/i18n/words";
import { houseAreaCopy, houseAreaChanged, houseRadiusChoices, houseRadiusLabel, houseWifiLine, housePlaceText, parseHousePlace, consoleTimezoneHint } from "@/lib/settings-copy";
import { createLoginLede, gatewayFacts, householdMemberNote, keyStatusLine, loginFormState, removeAdminConfirm, removeLoginConfirm, settingsTab, usernameFromName } from "@/lib/settings-copy";
import type { UnifiSettings } from "@/lib/types";

const unifi: UnifiSettings = {
  configured: true,
  mode: "local",
  baseUrl: "https://10.1.2.1/proxy/network/integration",
  consoleId: null,
  siteId: "default",
  apiKeyMasked: "••••4f2c",
  tlsInsecure: true,
  manageAllNetworks: false,
  managedNetworkIds: ["net-1"],
  networks: [
    { id: "net-1", name: "Family", vlanId: 1, zoneId: "z1" },
    { id: "net-2", name: "Guest", vlanId: 2, zoneId: "z1" },
  ],
  connectionStatus: "connected",
  connectionError: null,
};

describe("settings copy", () => {
  it("lists gateway facts from saved UniFi settings", () => {
    const facts = gatewayFacts(unifi, ENGLISH);
    expect(facts.find((row) => row.k === "Host")?.v).toBe("10.1.2.1");
    expect(facts.find((row) => row.k === "Networks")?.v).toBe("Family");
    expect(facts.find((row) => row.k === "Status")?.v).toBe("Connected");
    // Only machine values take the code font.
    expect(facts.filter((row) => row.mono).map((row) => row.k)).toEqual(["Host", "Site"]);
    expect(gatewayFacts(null, ENGLISH).some((row) => row.mono)).toBe(false);
  });

  it("names the site once FamilyFi has read its name, and shows its ID until then", () => {
    const named = gatewayFacts({ ...unifi, siteName: "Home" }, ENGLISH).find((row) => row.k === "Site");
    expect(named).toEqual({ k: "Site", v: "Home" });
    expect(gatewayFacts({ ...unifi, siteName: null }, ENGLISH).find((row) => row.k === "Site")).toEqual({ k: "Site", v: "default", mono: true });
  });

  it("describes family members without claiming kids can log in", () => {
    expect(householdMemberNote({ familyRole: "child", deviceCount: 2 }, undefined, ENGLISH)).toBe("Child · pause and bedtime · 2 devices");
    expect(
      householdMemberNote(
        { familyRole: "adult", deviceCount: 1 },
        {
          id: "a1",
          username: "melinda",
          displayName: "Melinda",
          kind: "personal",
          isAdmin: true,
          groupId: "g1",
          recovery: false,
        },
        ENGLISH,
      ),
    ).toContain("admin · login melinda");
    // Only administrators use FamilyFi: a login without it says it cannot sign in.
    expect(
      householdMemberNote(
        { familyRole: "adult", deviceCount: 0 },
        { id: "a2", username: "sam", displayName: "Sam", kind: "personal", isAdmin: false, groupId: "g2", recovery: false },
        ENGLISH,
      ),
    ).toBe("Adult · login sam · not an admin, can't sign in · 0 devices");
  });

  it("asks before turning admin off, since that signs the adult out and removes their devices", () => {
    const confirm = removeAdminConfirm({ username: "sam" }, { name: "Sam" }, ENGLISH);
    expect(confirm.confirmLabel).toBe("Turn off admin");
    expect(confirm.message).toContain("signed out");
    expect(confirm.message).toContain("phones, Watches and agents");
  });

  it("suggests a personal username from a given name", () => {
    expect(usernameFromName("Melinda")).toBe("melinda");
  });

  it("explains the key's state, worst news first", () => {
    expect(keyStatusLine({ connectionStatus: "error", connectionError: "401 from the console", apiKeyMasked: "••••abcd" }, ENGLISH)).toBe("401 from the console");
    expect(keyStatusLine({ connectionStatus: "connected", connectionError: null, apiKeyMasked: "••••abcd" }, ENGLISH)).toBe("FamilyFi is reaching your gateway.");
    // A saved key not yet in use: nothing that asks for a key already saved.
    expect(keyStatusLine({ connectionStatus: "unconfigured", connectionError: null, apiKeyMasked: "••••abcd" }, ENGLISH)).toBeNull();
    expect(keyStatusLine({ connectionStatus: "unconfigured", connectionError: null, apiKeyMasked: null }, ENGLISH)).toBe("Save a key to start discovery and quarantine.");
    expect(keyStatusLine(null, ENGLISH)).toBe("Save a key to start discovery and quarantine.");
  });

  it("checks a new login's passwords before it can be created", () => {
    expect(loginFormState("ab", "short", "short", ENGLISH)).toEqual({ hint: "At least 8 characters.", passwordsOk: false, canCreate: false });
    expect(loginFormState("ab", "longenough", "different", ENGLISH)).toMatchObject({ hint: "The two passwords must match.", canCreate: false });
    expect(loginFormState("a", "longenough", "longenough", ENGLISH)).toMatchObject({ passwordsOk: true, canCreate: false });
    expect(loginFormState("adult", "longenough", "longenough", ENGLISH)).toEqual({ hint: "Looks good — this login is only for FamilyFi.", passwordsOk: true, canCreate: true });
  });

  it("names the recovery admin, a new login and removing one", () => {
    expect(ENGLISH.t("settings.recovery", { username: "admin", setting: "FAMILYFI_DEFAULT_PASSWORD" })).toBe("Recovery admin · username admin · password is FAMILYFI_DEFAULT_PASSWORD on the server");
    expect(ENGLISH.t("settings.loginCreateTitle", { name: "An adult" })).toBe("Create login for An adult");
    expect(createLoginLede({ name: "An adult" }, ENGLISH)).toMatch(/^An adult becomes an administrator and can change every rule\. /);
    expect(removeLoginConfirm({ username: "adult" }, { name: "An adult" }, ENGLISH)).toEqual({
      title: "Remove login?",
      message: "adult is signed out and can no longer sign in, and the phones, Watches and agents acting as An adult are removed. An adult stays in the household.",
      confirmLabel: "Remove login",
    });
  });
});

describe("settingsTab", () => {
  it("opens the tab the address names", () => {
    expect(settingsTab("household")).toBe("household");
    expect(settingsTab("gateway")).toBe("gateway");
    expect(settingsTab("maintenance")).toBe("maintenance");
    expect(settingsTab(["maintenance", "gateway"])).toBe("maintenance");
  });

  it("opens Household for a missing or unknown tab", () => {
    expect(settingsTab(null)).toBe("household");
    expect(settingsTab(undefined)).toBe("household");
    expect(settingsTab("")).toBe("household");
    expect(settingsTab("Gateway")).toBe("household");
    expect(settingsTab("update")).toBe("household");
  });
});

describe("the house area card", () => {
  it("offers Save only for a change, never for digits the field doesn't show", () => {
    const area = { latitude: 38.8977123, longitude: -77.0365123, radiusMeters: 200 };
    expect(houseAreaChanged(area, housePlaceText(area), 200, ENGLISH)).toBe(false);
    expect(houseAreaChanged(area, housePlaceText(area), 500, ENGLISH)).toBe(true);
    expect(houseAreaChanged(area, "38.8978, -77.0365", 200, ENGLISH)).toBe(true);
    expect(houseAreaChanged(area, "38.8977", 200, ENGLISH)).toBe(false);
    expect(houseAreaChanged(null, "38.8977, -77.0365", 200, ENGLISH)).toBe(true);
    expect(houseAreaChanged(null, "", 200, ENGLISH)).toBe(false);
  });

  it("lists every Wi-Fi name as a sentence, or says when they will appear", () => {
    expect(houseWifiLine(["Home"], ENGLISH)).toBe("Home");
    expect(houseWifiLine(["Home", "Home IoT"], ENGLISH)).toBe("Home and Home IoT");
    expect(houseWifiLine(["A", "B", "C", "D", "E"], ENGLISH)).toBe("A, B, C, D and E");
    expect(houseWifiLine([], ENGLISH)).toBe(houseAreaCopy(ENGLISH).noWifi);
  });

  it("reads a place as a map app shares it, and refuses one that isn't on Earth", () => {
    expect(parseHousePlace("38.8977, -77.0365", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("38.8977° -77.0365°", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace(" 51.5,0 ", ENGLISH)).toEqual({ latitude: 51.5, longitude: 0 });
    expect(parseHousePlace("38.8977", ENGLISH)).toBeNull();
    expect(parseHousePlace("91, 10", ENGLISH)).toBeNull();
    expect(parseHousePlace("10, 181", ENGLISH)).toBeNull();
    expect(parseHousePlace("1, 2, 3", ENGLISH)).toBeNull();
    expect(parseHousePlace("", ENGLISH)).toBeNull();
    // A letter before its number counts as much as one after it; nothing typed is ever dropped.
    expect(parseHousePlace("N 38.8977, W 77.0365", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("S 33.8688, E 151.2093", ENGLISH)).toEqual({ latitude: -33.8688, longitude: 151.2093 });
    expect(parseHousePlace("N 38.8977 W 77.0365", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("38.8977 N 77.0365 W", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("38.8977°N 77.0365°W", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("+38.8977, -77.0365", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("N 38.8977 N, 77.0365", ENGLISH)).toBeNull();
    expect(parseHousePlace("-38.8977 S, 77.0365", ENGLISH)).toBeNull();
    expect(parseHousePlace("38.8977 E, 77.0365 N", ENGLISH)).toBeNull();
    expect(parseHousePlace(".5, 1", ENGLISH)).toBeNull();
    expect(parseHousePlace("38-77", ENGLISH)).toBeNull();
    expect(parseHousePlace("38.8977, -77.0365 home", ENGLISH)).toBeNull();
    expect(parseHousePlace("38.8977° N, 77.0365° W", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("33.8688° S, 151.2093° E", ENGLISH)).toEqual({ latitude: -33.8688, longitude: 151.2093 });
    expect(parseHousePlace("38.8977, \u221277.0365", ENGLISH)).toEqual({ latitude: 38.8977, longitude: -77.0365 });
    expect(parseHousePlace("38.8977 W, 77.0365 N", ENGLISH)).toBeNull();
    expect(parseHousePlace("-38.8977 N, 77.0365 W", ENGLISH)).toBeNull();
    expect(parseHousePlace("near 38.8977, -77.0365", ENGLISH)).toBeNull();
  });

  it("reads the compass letters of the language shown, and English's where they mean nothing else", () => {
    const wordsWith = (locale: string, entries: Record<string, string>) => {
      const table = tableFor("en");
      return createWords(locale, { ...table, settings: { ...table.settings, ...entries } });
    };
    const german = wordsWith("de", { houseEast: "O" });
    const sydney = { latitude: -33.8688, longitude: 151.2093 };
    for (const place of ["33.8688° S, 151.2093° O", "33.8688 s 151.2093 o", "S 33.8688 O 151.2093", "33.8688° S, 151.2093° E"]) expect(parseHousePlace(place, german), place).toEqual(sydney);
    expect(parseHousePlace("52.5200° N, 13.4050° W", german)).toEqual({ latitude: 52.52, longitude: -13.405 });
    expect(parseHousePlace("52.5200° O, 13.4050° N", german)).toBeNull();
    expect(parseHousePlace("33.8688° S, 151.2093° O", ENGLISH)).toBeNull();
    // In Spanish an O is the west.
    expect(parseHousePlace("40.4168° N, 3.7038° O", wordsWith("es", { houseWest: "O" }))).toEqual({ latitude: 40.4168, longitude: -3.7038 });
    expect(houseAreaChanged({ ...sydney, radiusMeters: 200 }, "33.8688° S, 151.2093° O", 200, german)).toBe(false);
  });

  it("shows a saved place to five decimals, and nothing when none is set", () => {
    expect(housePlaceText({ latitude: 38.897712345, longitude: -77.036512345 })).toBe("38.89771, -77.03651");
    expect(housePlaceText(null)).toBe("");
  });

  it("names each size in metres and feet, keeping a size set elsewhere on offer", () => {
    expect(houseRadiusLabel(200, ENGLISH)).toBe("200 m (about 660 ft)");
    expect(houseRadiusLabel(1000, ENGLISH)).toBe("1 km (about 3,280 ft)");
    expect(houseRadiusLabel(5000, ENGLISH)).toBe("5 km (about 3.1 mi)");
    expect(houseRadiusChoices(200, ENGLISH).map((choice) => choice.value)).toEqual([100, 200, 300, 500, 1000, 2000, 5000]);
    expect(houseRadiusChoices(250, ENGLISH).map((choice) => choice.value)).toEqual([100, 200, 250, 300, 500, 1000, 2000, 5000]);
  });
});

describe("the time zone's line from the UniFi console", () => {
  it("says it came from the console, saved or only filled in, and nothing once the parent types another", () => {
    expect(consoleTimezoneHint("America/Chicago", "America/Chicago", "America/Chicago", ENGLISH)).toBe("From your UniFi console.");
    expect(consoleTimezoneHint("America/New_York", "America/Chicago", "America/Chicago", ENGLISH)).toBe("Filled in from your UniFi console. FamilyFi uses America/New_York until you save.");
    expect(consoleTimezoneHint("America/New_York", "America/Chicago", "Europe/London", ENGLISH)).toBeNull();
    expect(consoleTimezoneHint("America/New_York", undefined, "America/New_York", ENGLISH)).toBeNull();
  });
});

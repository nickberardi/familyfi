import ExpoModulesCore
import Foundation
import Security
import UIKit
import UserNotifications

/// This device's side of alerts from the household's server: Apple's push token, and the key each
/// alert is locked with. The key is 32 random bytes made here, kept in the app's App Group Keychain
/// where the app's alerts extension reads it (apple-extension/AlertEnvelope.swift), and sent only to the
/// household's own server. tests/unit/alerts-contract.test.ts keeps the names here and there equal.
/// It also keeps the sound switch the extension reads (apple-extension/AlertSound.swift), and asks iOS
/// to show the app's own notification settings, which open its Alerts screen.
public class FamilyfiAlertsModule: Module {
    private static let service = "com.getfamilyfi.alerts"
    private static let keyItem = "key"
    /// The sound switch, in App Group UserDefaults (familyfi's `ALERT_SOUND_SETTING`, AlertSound.setting).
    private static let soundSetting = "alertSound"

    /// The app's App Group: `group.` and the app's bundle id.
    private static var appGroup: String { "group.\(Bundle.main.bundleIdentifier ?? "")" }

    public func definition() -> ModuleDefinition {
        Name("FamilyfiAlerts")

        /// Whether this device can get alerts: always on iPhone, iPad and a Mac.
        Constant("available") { true }

        /// Apple's sandbox for the development app, its production service for the release app.
        Constant("channel") { (Bundle.main.bundleIdentifier ?? "").hasSuffix(".dev") ? "development" : "release" }

        /// `granted`, `denied` or `undetermined`, without asking.
        AsyncFunction("permission") { () -> String in
            switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
            case .authorized, .provisional, .ephemeral: return "granted"
            case .denied: return "denied"
            default: return "undetermined"
            }
        }

        /// Asks to send notifications the first time, then Apple's push token for this app, in hex;
        /// nil when notifications are refused.
        AsyncFunction("token") { () async throws -> String? in
            let granted = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge, .providesAppNotificationSettings])
            guard granted else { return nil }
            return try await AlertsAppDelegate.token()
        }

        /// Whether an ask or an answer plays its sound on this device (on until turned off).
        AsyncFunction("soundOn") { () -> Bool in
            UserDefaults(suiteName: Self.appGroup)?.object(forKey: Self.soundSetting) as? Bool ?? true
        }

        /// Turns that sound on or off; the alerts extension reads it for the next alert.
        AsyncFunction("setSoundOn") { (on: Bool) -> Void in
            UserDefaults(suiteName: Self.appGroup)?.set(on, forKey: Self.soundSetting)
        }

        /// The device's alert key in base64, made the first time.
        AsyncFunction("key") { () throws -> String in
            if let stored = Self.read() { return stored }
            var bytes = [UInt8](repeating: 0, count: 32)
            guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
                throw Exception(name: "E_ALERT_KEY", description: "A key could not be made.")
            }
            let key = Data(bytes).base64EncodedString()
            guard Self.write(key) else { throw Exception(name: "E_ALERT_KEY", description: "The Keychain could not be written.") }
            return key
        }

        /// Whether this device has a key, so it signed up for alerts and has not turned them off.
        AsyncFunction("hasKey") { () -> Bool in Self.read() != nil }

        /// Turned off or unpaired: the key goes, so an alert still on its way can't be opened.
        AsyncFunction("forget") {
            SecItemDelete(Self.base() as CFDictionary)
        }
    }

    private static func base() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: keyItem,
            kSecAttrAccessGroup as String: appGroup,
        ]
    }

    private static func read() -> String? {
        var query = base()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func write(_ key: String) -> Bool {
        var query = base()
        SecItemDelete(query as CFDictionary)
        query[kSecValueData as String] = Data(key.utf8)
        // Readable after the first unlock, so an alert that comes while the device is locked opens.
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }
}

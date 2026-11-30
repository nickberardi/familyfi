import CryptoKit
import Foundation
import Security

/// The reading side of an alert from the household's server, for each app's notification service
/// extension, which links this file: the alert key the app's module keeps in its App Group Keychain
/// (ios/FamilyfiAlertsModule.swift), and the decryption of what the push relay passed on. A Swift port of
/// familyfi's `src/server/alerts/payload.ts`, checked against `tests/fixtures/alert-vectors.json`
/// by each app's own tests. Each app writes the words itself, from familyfi's `alertText`.
enum AlertEnvelope {
  /// The envelope versions this file reads.
  static let format = 1

  /// The Keychain service and item the module writes the key under.
  static let service = "com.getfamilyfi.alerts"
  static let keyItem = "key"

  private static let aad = Data("familyfi-alert-v1".utf8)

  /// The app's App Group, `group.` and the app's bundle id, from inside its extension, whose bundle
  /// id ends with one more part.
  static var appGroup: String {
    var id = Bundle.main.bundleIdentifier ?? ""
    if let dot = id.lastIndex(of: ".") { id = String(id[..<dot]) }
    return "group.\(id)"
  }

  /// The alert key the app made, or nil before it turned alerts on.
  static func key(appGroup: String = Self.appGroup) -> Data? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: keyItem,
      kSecAttrAccessGroup as String: appGroup,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return Data(base64Encoded: data)
  }

  /// The envelope in `ciphertext` (base64url of `0x01 || nonce || ciphertext || tag`), or nil when
  /// it is not for this key or was changed on the way.
  static func decrypt(_ ciphertext: String, key: Data) -> [String: Any]? {
    guard key.count == 32, let sealed = base64url(ciphertext), sealed.count > 1 + 12 + 16, sealed.first == 1 else { return nil }
    let bytes = sealed.dropFirst()
    guard let nonce = try? AES.GCM.Nonce(data: bytes.prefix(12)),
          let box = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: bytes.dropFirst(12).dropLast(16), tag: bytes.suffix(16)),
          let plain = try? AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad)
    else { return nil }
    return (try? JSONSerialization.jsonObject(with: plain)) as? [String: Any]
  }

  /// An envelope this build reads: its id, kind and data, or nil for a version it does not know.
  static func open(_ ciphertext: String, key: Data) -> (id: String, kind: String, data: [String: Any])? {
    guard let envelope = decrypt(ciphertext, key: key),
          let version = envelope["v"] as? Int, version >= 1, version <= format,
          let id = envelope["i"] as? String,
          let kind = envelope["k"] as? String
    else { return nil }
    return (id, kind, envelope["d"] as? [String: Any] ?? [:])
  }

  private static func base64url(_ text: String) -> Data? {
    var base64 = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
    return Data(base64Encoded: base64)
  }
}

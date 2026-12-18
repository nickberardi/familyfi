import Foundation
import UserNotifications

/// The sound of an alert a person waits on, as familyfi's `alertSound` (src/lib/alert-sounds.ts):
/// a child's ask on a parent's phone, and on the child's phone a parent's answer, happy for a yes and
/// soft for a no. The extension picks it after it opens the alert, so the push relay, Apple and Google
/// never learn the kind. Every other kind keeps the silence it had. The app's Alerts screen turns it
/// off through familyfi-alerts' `setSoundOn`, which writes `setting` into the same App Group.
enum AlertSound {
  /// The App Group UserDefaults key of the sound switch (familyfi's `ALERT_SOUND_SETTING`). Missing means on.
  static let setting = "alertSound"

  /// The sound's file name without `.caf` (familyfi's `ALERT_SOUND_FILES`), or nil for none.
  static func name(kind: String, data: [String: Any]) -> String? {
    switch kind {
    case "ask.new": return "familyfi_ask"
    case "ask.answered":
      switch data["a"] as? String {
      case "yes": return "familyfi_me_yes"
      case "no": return "familyfi_me_no"
      default: return nil
      }
    default: return nil
    }
  }

  /// Whether the person left the sound on in the app (on until they turn it off).
  static func isOn(appGroup: String = AlertEnvelope.appGroup) -> Bool {
    UserDefaults(suiteName: appGroup)?.object(forKey: setting) as? Bool ?? true
  }

  /// The notification's sound for the file `name` (from `name(kind:data:)`, which an app's opener
  /// keeps on the alert it opened), or nil while the person turned the sound off.
  static func sound(name: String) -> UNNotificationSound? {
    guard isOn() else { return nil }
    let file = "\(name).caf"
    placeInAppGroup(file)
    return UNNotificationSound(named: UNNotificationSoundName(file))
  }

  /// iOS looks for a notification's sound in the app's or an App Group's Library/Sounds, or the
  /// app's own bundle, and not reliably in this extension's bundle, where the file ships. So the
  /// extension copies it into the App Group's Library/Sounds once; if that fails, iOS plays its
  /// default sound, never another alert's.
  static func placeInAppGroup(_ file: String, appGroup: String = AlertEnvelope.appGroup) {
    let manager = FileManager.default
    guard
      let source = Bundle.main.url(forResource: file, withExtension: nil),
      let container = manager.containerURL(forSecurityApplicationGroupIdentifier: appGroup)
    else { return }
    let sounds = container.appendingPathComponent("Library/Sounds", isDirectory: true)
    let target = sounds.appendingPathComponent(file)
    if manager.fileExists(atPath: target.path) { return }
    try? manager.createDirectory(at: sounds, withIntermediateDirectories: true)
    try? manager.copyItem(at: source, to: target)
  }
}

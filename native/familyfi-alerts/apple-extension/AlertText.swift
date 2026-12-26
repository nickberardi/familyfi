import Foundation

/// The words of an alert from the household's server: a Swift port of `alertText` in familyfi's
/// `src/lib/alert-copy.ts`, shared by each app's notification service extension (linked beside its
/// AlertOpener, as AlertEnvelope.swift is), which picks the kinds it shows. Its text comes from
/// FFWords, linked beside it with a String Catalog of the `alerts` and `lengths` areas. Pure: no
/// UserNotifications. familyfi-mobile's `tests/watch` replays `tests/fixtures/alert-vectors.json` through it, and each app's
/// `alerts-contract` test holds it to `alertText`'s words.
enum AlertText {
  /// familyfi `alertText`: an alert's words, or nil for a kind this build does not know.
  static func text(kind: String, data: [String: Any]) -> (title: String, body: String)? {
    switch kind {
    case "device.new":
      let count = positive(data["n"]) ?? 1
      if count > 1 { return (FFWords.text("alerts.newDevices"), FFWords.text("alerts.newDevicesBody", count)) }
      let body = trimmed(data["h"]).map { FFWords.text("alerts.newDeviceNamed", $0) } ?? FFWords.text("alerts.newDeviceUnnamed")
      return (FFWords.text("alerts.newDevice"), body)
    case "ask.new":
      let name = trimmed(data["n"])
      // On a shared Thing: what the child asked to use.
      let thing = trimmed(data["t"])
      let length = positive(data["m"]).map { minutesText($0) }
      if data["a"] as? String == "pause" {
        return (unpauseTitle(name: name, thing: thing, length: length), FFWords.text("alerts.openToAnswer"))
      }
      return (moreTimeTitle(name: name, thing: thing), moreTimeBody(rule: trimmed(data["r"]), length: length))
    case "me.protection":
      let title = trimmed(data["p"]).map { FFWords.text("alerts.screenTimeOff", $0) } ?? FFWords.text("alerts.screenTimeOffUnnamed")
      return (title, FFWords.text("alerts.screenTimeOffBody"))
    case "me.quiet":
      let title = trimmed(data["p"]).map { FFWords.text("alerts.phoneQuiet", $0) } ?? FFWords.text("alerts.phoneQuietUnnamed")
      return (title, FFWords.text("alerts.phoneQuietBody"))
    case "gateway.changed":
      let body = trimmed(data["r"]).map { FFWords.text("alerts.ruleChangedBody", $0) } ?? FFWords.text("alerts.ruleChangedUnnamedBody")
      return (FFWords.text("alerts.ruleChanged"), body)
    case "checkup.problem":
      let count = positive(data["n"]) ?? 1
      if count > 1 { return (FFWords.text("alerts.checkupProblems", count), FFWords.text("alerts.checkupProblemsBody")) }
      return (FFWords.text("alerts.checkupProblem"), FFWords.text("alerts.checkupProblemBody"))
    case "update.ready":
      let body = trimmed(data["v"]).map { FFWords.text("alerts.updateReadyBody", $0) } ?? FFWords.text("alerts.updateReadyUnnamedBody")
      return (FFWords.text("alerts.updateReady"), body)
    case "update.installed":
      let body = trimmed(data["v"]).map { FFWords.text("alerts.updateInstalledBody", $0) } ?? FFWords.text("alerts.updateInstalledUnnamedBody")
      return (FFWords.text("alerts.updateInstalled"), body)
    case "ask.answered":
      // To the child who asked, in FamilyFi Me. Names no rule and no length: a yes may lift one rule
      // of several, for more or less than asked.
      let by = trimmed(data["b"])
      if data["a"] as? String == "no" {
        let title = by.map { FFWords.text("alerts.answeredNo", $0) } ?? FFWords.text("alerts.answeredNoUnnamed")
        return (title, FFWords.text("alerts.answeredNoBody"))
      }
      let title = by.map { FFWords.text("alerts.answeredYes", $0) } ?? FFWords.text("alerts.answeredYesUnnamed")
      return (title, FFWords.text("alerts.answeredYesBody"))
    case "sync.down":
      return (FFWords.text("alerts.gatewayDown"), FFWords.text("alerts.gatewayDownBody"))
    case "sync.up":
      return (FFWords.text("alerts.gatewayBack"), FFWords.text("alerts.gatewayBackBody"))
    default:
      return nil
    }
  }

  /// "Emma asked to unblock the TV for 1 hour", or to be unpaused with no Thing named.
  private static func unpauseTitle(name: String?, thing: String?, length: String?) -> String {
    switch (name, thing, length) {
    case let (name?, thing?, length?): return FFWords.text("alerts.askUnblockFor", name, thing, length)
    case let (name?, thing?, nil): return FFWords.text("alerts.askUnblock", name, thing)
    case let (nil, thing?, length?): return FFWords.text("alerts.askUnblockUnnamedFor", thing, length)
    case let (nil, thing?, nil): return FFWords.text("alerts.askUnblockUnnamed", thing)
    case let (name?, nil, length?): return FFWords.text("alerts.askUnpauseFor", name, length)
    case let (name?, nil, nil): return FFWords.text("alerts.askUnpause", name)
    case let (nil, nil, length?): return FFWords.text("alerts.askUnpauseUnnamedFor", length)
    case (nil, nil, nil): return FFWords.text("alerts.askUnpauseUnnamed")
    }
  }

  private static func moreTimeTitle(name: String?, thing: String?) -> String {
    switch (name, thing) {
    case let (name?, thing?): return FFWords.text("alerts.askMoreOn", name, thing)
    case let (name?, nil): return FFWords.text("alerts.askMore", name)
    case let (nil, thing?): return FFWords.text("alerts.askMoreUnnamedOn", thing)
    case (nil, nil): return FFWords.text("alerts.askMoreUnnamed")
    }
  }

  /// Time off the rule's block, never "of" it: the child wants out of Bedtime, not more of it.
  private static func moreTimeBody(rule: String?, length: String?) -> String {
    switch (length, rule) {
    case let (length?, rule?): return FFWords.text("alerts.askLengthOffRule", length, rule)
    case let (nil, rule?): return FFWords.text("alerts.askTimeOffRule", rule)
    case let (length?, nil): return FFWords.text("alerts.askLengthMore", length)
    case (nil, nil): return FFWords.text("alerts.openToAnswer")
    }
  }

  /// familyfi `minutesText`: "30 minutes", "1 hour", "1 hour 30 minutes".
  static func minutesText(_ minutes: Int) -> String {
    let hours = minutes / 60, rest = minutes % 60
    let h = hours > 0 ? FFWords.text("lengths.hours", hours) : ""
    let m = rest > 0 ? FFWords.text("lengths.minutes", rest) : ""
    return h.isEmpty || m.isEmpty ? h + m : FFWords.text("lengths.hoursAndMinutes", h, m)
  }

  private static func positive(_ value: Any?) -> Int? { (value as? Int).flatMap { $0 > 0 ? $0 : nil } }

  private static func trimmed(_ value: Any?) -> String? {
    guard let text = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
    return text
  }
}

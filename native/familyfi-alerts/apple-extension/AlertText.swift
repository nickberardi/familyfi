import Foundation

/// The words of an alert from the household's server: a Swift port of `alertText` in familyfi's
/// `src/lib/alert-copy.ts`, shared by each app's notification service extension (linked beside its
/// AlertOpener, as AlertEnvelope.swift is), which picks the kinds it shows. Its text comes from
/// FFWords, linked beside it with a String Catalog of the `alerts`, `lengths` and `time` areas. Pure: no
/// UserNotifications. familyfi-mobile's `tests/watch` replays `tests/fixtures/alert-vectors.json` through it, and each app's
/// `alerts-contract` test holds it to `alertText`'s words.
enum AlertText {
  /// familyfi `alertText`: an alert's words, or nil for a kind this build does not know. `blocksApps`:
  /// whether this phone blocks the child's apps itself (Screen Time, FamilyFi Me). `hour12`: its clock.
  static func text(kind: String, data: [String: Any], now: Date = Date(), timeZone: TimeZone = .current, blocksApps: Bool = false, hour12: Bool = deviceHour12) -> (title: String, body: String)? {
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
      let minutes = positive(data["m"])
      let length = minutes.map { minutesText($0) }
      // When the length asked would end, from the window's start for one still to come. A yes gives less
      // once the block ends sooner, so the alert then leaves what it gives to the app.
      let start = (data["w"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) } ?? now
      let back = minutes.map { max(start, now).addingTimeInterval(Double($0) * 60) }
      let end = (data["e"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) }
      let answer = FFWords.text("alerts.openToAnswer")
      if data["a"] as? String == "pause" {
        let title = askedToUnblock(name: name, thing: thing, length: length)
        guard let length, let back, end.map({ back < $0 }) ?? true else { return (title, answer) }
        return (title, yesUnblocks(name: name, thing: thing, length: length))
      }
      let title = askedForMore(name: name, thing: thing, length: minutes.map { lengthText($0) })
      guard let length, let back, let rule = trimmed(data["r"]), end.map({ back <= $0 }) ?? true else { return (title, answer) }
      return (title, yesLifts(name: name, thing: thing, rule: rule, length: length))
    case "me.protection":
      let title = trimmed(data["p"]).map { FFWords.text("alerts.screenTimeOff", $0) } ?? FFWords.text("alerts.screenTimeOffUnnamed")
      return (title, FFWords.text("alerts.screenTimeOffBody"))
    case "me.quiet":
      let title = trimmed(data["p"]).map { FFWords.text("alerts.phoneQuiet", $0) } ?? FFWords.text("alerts.phoneQuietUnnamed")
      return (title, FFWords.text("alerts.phoneQuietBody"))
    case "me.routine":
      // `r` names the first rule refused (older servers leave it out); the child's Screen Time card lists them all.
      let title = trimmed(data["p"]).map { FFWords.text("alerts.ruleNotStarted", $0) } ?? FFWords.text("alerts.ruleNotStartedUnnamed")
      return (title, ruleNotStartedBody(name: trimmed(data["n"]), rule: trimmed(data["r"])))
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
      // To the child who asked, in FamilyFi Me.
      let by = trimmed(data["b"])
      if data["a"] as? String == "no" {
        let title = by.map { FFWords.text("alerts.answeredNo", $0) } ?? FFWords.text("alerts.answeredNoUnnamed")
        return (title, FFWords.text("alerts.answeredNoBody"))
      }
      let title = by.map { FFWords.text("alerts.answeredYes", $0) } ?? FFWords.text("alerts.answeredYesUnnamed")
      return (title, yesText(data, now, timeZone, blocksApps, hour12: hour12) ?? FFWords.text("alerts.answeredYesBody"))
    case "routine.changed":
      // To the child, in FamilyFi Me, passive. Naming the change ("Homework is paused until 5:00 PM.")
      // needs the overrides the phone held before the push and its clock, which FamilyFi Me's own
      // extension has; here, the fallback alertText gives without them.
      return (FFWords.text("alerts.routineChanged"), FFWords.text("alerts.routineChangedBody"))
    case "sync.down":
      return (FFWords.text("alerts.gatewayDown"), FFWords.text("alerts.gatewayDownBody"))
    case "sync.up":
      return (FFWords.text("alerts.gatewayBack"), FFWords.text("alerts.gatewayBackBody"))
    default:
      return nil
    }
  }

  /// "Emma asked to unblock TV for 2 hours", or to be unblocked with no Thing named.
  private static func askedToUnblock(name: String?, thing: String?, length: String?) -> String {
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

  /// "Emma asked for 30 more minutes on TV", or for more time: `length` is `lengthText`'s.
  private static func askedForMore(name: String?, thing: String?, length: String?) -> String {
    switch (name, thing, length) {
    case let (name?, thing?, length?): return FFWords.text("alerts.askMoreOnFor", name, length, thing)
    case let (name?, thing?, nil): return FFWords.text("alerts.askMoreOn", name, thing)
    case let (nil, thing?, length?): return FFWords.text("alerts.askMoreUnnamedOnFor", length, thing)
    case let (nil, thing?, nil): return FFWords.text("alerts.askMoreUnnamedOn", thing)
    case let (name?, nil, length?): return FFWords.text("alerts.askMoreFor", name, length)
    case let (name?, nil, nil): return FFWords.text("alerts.askMore", name)
    case let (nil, nil, length?): return FFWords.text("alerts.askMoreUnnamedFor", length)
    case (nil, nil, nil): return FFWords.text("alerts.askMoreUnnamed")
    }
  }

  /// familyfi `yesUnblocks`: "Yes unblocks TV for 2 hours.", or the child's own internet.
  private static func yesUnblocks(name: String?, thing: String?, length: String) -> String {
    if let thing { return FFWords.text("alerts.cardYesUnblocks", thing, length) }
    if let name { return FFWords.text("alerts.cardYesUnpauses", name, length) }
    return FFWords.text("alerts.cardYesUnpausesUnnamed", length)
  }

  /// familyfi `yesLiftsFor`: "Yes lifts all of Bedtime for Emma for 30 minutes.", "… on Den TV for 30 minutes."
  private static func yesLifts(name: String?, thing: String?, rule: String, length: String) -> String {
    if let thing { return FFWords.text("alerts.askYesLifts", rule, thing, length) }
    if let name { return FFWords.text("alerts.askYesLiftsFor", rule, name, length) }
    return FFWords.text("alerts.askYesLiftsForUnnamed", rule, length)
  }

  /// Where to see why a rule didn't start, and which one when the push names it.
  private static func ruleNotStartedBody(name: String?, rule: String?) -> String {
    switch (rule, name) {
    case let (rule?, name?): return FFWords.text("alerts.ruleNotStartedRuleBody", rule, name)
    case let (rule?, nil): return FFWords.text("alerts.ruleNotStartedRuleUnnamedBody", rule)
    case let (nil, name?): return FFWords.text("alerts.ruleNotStartedBody", name)
    case (nil, nil): return FFWords.text("alerts.ruleNotStartedUnnamedBody")
    }
  }

  /// familyfi `yesText`: what a yes gave the child, or nil when the push doesn't say (`u` missing: an
  /// older server, or one that couldn't tell), or its end is past or a week or more away.
  static func yesText(_ data: [String: Any], _ now: Date, _ timeZone: TimeZone, _ blocksApps: Bool, hour12: Bool) -> String? {
    // JSON's null is NSNull here: a yes with no end, not a missing one.
    let until: String?
    if data["u"] is NSNull {
      until = nil
    } else {
      guard let seconds = data["u"] as? NSNumber,
            let text = untilText(Date(timeIntervalSince1970: seconds.doubleValue), now, timeZone, hour12: hour12)
      else { return nil }
      until = text
    }
    let thing = trimmed(data["t"])
    if blocksApps, thing == nil {
      return until.map { FFWords.text("alerts.answeredApps", $0) } ?? FFWords.text("alerts.answeredAppsNoEnd")
    }
    switch (trimmed(data["r"]), thing, until) {
    case let (rule?, thing?, until?): return FFWords.text("alerts.answeredOffOn", rule, thing, until)
    case let (rule?, thing?, nil): return FFWords.text("alerts.answeredOffOnNoEnd", rule, thing)
    case let (rule?, nil, until?): return FFWords.text("alerts.answeredOff", rule, until)
    case let (rule?, nil, nil): return FFWords.text("alerts.answeredOffNoEnd", rule)
    case let (nil, thing?, until?): return FFWords.text("alerts.answeredThingUnblocked", thing, until)
    case let (nil, thing?, nil): return FFWords.text("alerts.answeredThingUnblockedNoEnd", thing)
    case let (nil, nil, until?): return FFWords.text("alerts.answeredUnblocked", until)
    case (nil, nil, nil): return FFWords.text("alerts.answeredUnblockedNoEnd")
    }
  }

  /// familyfi `untilText`: "until 9:30 PM", "until tomorrow at 7:00 AM", "until Monday at 5:00 PM", or
  /// "bis Montag um 17:00": the weekday in the text's language, the time on the phone's clock.
  static func untilText(_ until: Date, _ now: Date, _ timeZone: TimeZone, hour12: Bool = deviceHour12) -> String? {
    guard until > now else { return nil }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    calendar.locale = FFWords.locale
    guard let ahead = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: until)).day, ahead <= 6 else { return nil }
    let parts = calendar.dateComponents([.weekday, .hour, .minute], from: until)
    let time = clockText(hour: parts.hour!, minute: parts.minute!, hour12: hour12)
    if ahead == 0 { return FFWords.text("alerts.untilToday", time) }
    if ahead == 1 { return FFWords.text("alerts.untilTomorrow", time) }
    return FFWords.text("alerts.untilWeekday", calendar.standaloneWeekdaySymbols[parts.weekday! - 1], time)
  }

  /// Whether the phone writes times as "9:00 PM": its own setting, whatever its language.
  static var deviceHour12: Bool { [.oneToTwelve, .zeroToEleven].contains(Locale.current.hourCycle) }

  /// familyfi `formatClock`: "9:30 PM", or "21:30" on a 24-hour clock.
  private static func clockText(hour: Int, minute: Int, hour12: Bool) -> String {
    let minutes = String(format: "%02d", minute)
    guard hour12 else { return "\(String(format: "%02d", hour)):\(minutes)" }
    return FFWords.text(hour >= 12 ? "time.pm" : "time.am", "\(hour % 12 == 0 ? 12 : hour % 12):\(minutes)")
  }

  /// familyfi `minutesText`: "30 minutes", "1 hour", "1 hour 30 minutes".
  static func minutesText(_ minutes: Int) -> String {
    let hours = minutes / 60, rest = minutes % 60
    let h = hours > 0 ? FFWords.text("lengths.hours", hours) : ""
    let m = rest > 0 ? FFWords.text("lengths.minutes", rest) : ""
    return h.isEmpty || m.isEmpty ? h + m : FFWords.text("lengths.hoursAndMinutes", h, m)
  }

  /// familyfi `lengthText`: "30 more minutes", "1 more hour", "1 hour 30 minutes more".
  static func lengthText(_ minutes: Int) -> String {
    let hours = minutes / 60, rest = minutes % 60
    if hours == 0 { return FFWords.text("lengths.moreMinutes", rest) }
    if rest == 0 { return FFWords.text("lengths.moreHours", hours) }
    return FFWords.text("lengths.moreHoursAndMinutes", FFWords.text("lengths.hours", hours), FFWords.text("lengths.minutes", rest))
  }

  private static func positive(_ value: Any?) -> Int? { (value as? Int).flatMap { $0 > 0 ? $0 : nil } }

  private static func trimmed(_ value: Any?) -> String? {
    guard let text = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
    return text
  }
}

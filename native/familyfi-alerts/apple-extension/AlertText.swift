import Foundation

/// The words of an alert from the household's server: a Swift port of `alertText` in familyfi's
/// `src/lib/alert-copy.ts`, shared by each app's notification service extension (linked beside its
/// AlertOpener, as AlertEnvelope.swift is), which picks the kinds it shows. Lengths of time come from
/// FFWords, linked beside it with its String Catalog. Pure: no UserNotifications. familyfi-mobile's
/// `tests/watch` replays `tests/fixtures/alert-vectors.json` through it, and each app's
/// `alerts-contract` test holds it to `alertText`'s words.
enum AlertText {
  /// familyfi `alertText`: an alert's words, or nil for a kind this build does not know. `blocksApps`:
  /// whether this phone blocks the child's apps itself (Screen Time, FamilyFi Me).
  static func text(kind: String, data: [String: Any], now: Date = Date(), timeZone: TimeZone = .current, blocksApps: Bool = false) -> (title: String, body: String)? {
    switch kind {
    case "device.new":
      let count = (data["n"] as? Int).flatMap { $0 > 0 ? $0 : nil } ?? 1
      if count > 1 { return ("New devices", "\(count) new devices are waiting in Unassigned.") }
      let name = (data["h"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      if let name, !name.isEmpty { return ("New device", "\(name) is waiting in Unassigned.") }
      return ("New device", "A new device is waiting in Unassigned.")
    case "ask.new":
      let who = trimmed(data["n"]) ?? "Your child"
      // On a shared Thing: what the child asked to use.
      let thing = trimmed(data["t"])
      let them = trimmed(data["n"]) ?? "your child"
      let minutes = (data["m"] as? Int).flatMap { $0 > 0 ? $0 : nil }
      // When the length asked would end, from the window's start for one still to come. A yes gives less
      // once the block ends sooner, so the alert then leaves what it gives to the app.
      let start = (data["w"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) } ?? now
      let back = minutes.map { max(start, now).addingTimeInterval(Double($0) * 60) }
      let end = (data["e"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) }
      let answer = "Open FamilyFi to answer."
      if data["a"] as? String == "pause" {
        let title: String
        if let thing { title = "\(who) asked to unblock \(thing)" } else { title = "\(who) asked to be unblocked" }
        guard let minutes, let back else { return (title, answer) }
        let length = minutesText(minutes)
        let fits = end.map { back < $0 } ?? true
        let whom = thing ?? them
        return ("\(title) for \(length)", fits ? "Yes unblocks \(whom) for \(length)." : answer)
      }
      let rule = trimmed(data["r"])
      let asked = minutes.map(lengthText) ?? "more time"
      var title = "\(who) asked for \(asked)"
      if let thing { title = "\(who) asked for \(asked) on \(thing)" }
      if let minutes, let back, let rule, end.map({ back <= $0 }) ?? true {
        let length = minutesText(minutes)
        if let thing { return (title, "Yes lifts all of \(rule) on \(thing) for \(length).") }
        return (title, "Yes lifts all of \(rule) for \(them) for \(length).")
      }
      return (title, answer)
    case "me.protection":
      let body = "Allow FamilyFi Me in Screen Time on that phone so it can block apps."
      if let phone = trimmed(data["p"]) { return ("Screen Time is off on \(phone)", body) }
      return ("Screen Time is off on a FamilyFi Me phone", body)
    case "me.quiet":
      let body = "It hasn't reached FamilyFi for a day. It may be off or offline."
      if let phone = trimmed(data["p"]) { return ("\(phone) isn't checking in", body) }
      return ("A FamilyFi Me phone isn't checking in", body)
    case "me.routine":
      // `r` names the first rule refused (older servers leave it out); the child's Screen Time card lists them all.
      let open: String
      if let child = trimmed(data["n"]) { open = "Open \(child)’s page to see why." } else { open = "Open FamilyFi to see why." }
      let body: String
      if let rule = trimmed(data["r"]) { body = "Screen Time didn’t start \(rule). \(open)" } else { body = open }
      if let phone = trimmed(data["p"]) { return ("A rule didn’t start on \(phone)", body) }
      return ("A rule didn’t start on a FamilyFi Me phone", body)
    case "gateway.changed":
      if let rule = trimmed(data["r"]) { return ("Rule changed in UniFi", "Checkup shows what someone changed in \(rule).") }
      return ("Rule changed in UniFi", "Checkup shows what someone changed in one of your rules.")
    case "checkup.problem":
      let count = (data["n"] as? Int).flatMap { $0 > 0 ? $0 : nil } ?? 1
      if count > 1 { return ("Checkup found \(count) problems", "Open Checkup to fix them.") }
      return ("Checkup found a problem", "Open Checkup to fix it.")
    case "update.ready":
      if let version = trimmed(data["v"]) { return ("FamilyFi update ready", "FamilyFi \(version) is ready to install.") }
      return ("FamilyFi update ready", "A FamilyFi update is ready to install.")
    case "update.installed":
      if let version = trimmed(data["v"]) { return ("FamilyFi updated", "FamilyFi is now on \(version).") }
      return ("FamilyFi updated", "FamilyFi installed its update.")
    case "ask.answered":
      // To the child who asked, in FamilyFi Me.
      let by = trimmed(data["b"])
      if data["a"] as? String == "no" {
        return (by.map { "\($0) said not this time" } ?? "Not this time", "Open FamilyFi Me to see when you can ask again.")
      }
      return (by.map { "\($0) said yes" } ?? "You got a yes", yesText(data, now, timeZone, blocksApps) ?? "Open FamilyFi Me to see how long.")
    case "routine.changed":
      // To the child, in FamilyFi Me, passive. Naming the change ("Homework is paused until 5:00 PM.")
      // needs the overrides the phone held before the push and its clock, which FamilyFi Me's own
      // extension has; here, the fallback alertText gives without them.
      return ("Your routine changed", "Open FamilyFi Me to see what changed.")
    case "sync.down":
      return ("Can't reach your gateway", "Your rules may not apply until FamilyFi reaches it again.")
    case "sync.up":
      return ("Gateway reached", "FamilyFi can reach your gateway again.")
    default:
      return nil
    }
  }

  /// familyfi `yesText`: what a yes gave the child, or nil when the push doesn't say (`u` missing: an
  /// older server, or one that couldn't tell), or its end is past or a week or more away.
  static func yesText(_ data: [String: Any], _ now: Date, _ timeZone: TimeZone, _ blocksApps: Bool) -> String? {
    // JSON's null is NSNull here: a yes with no end, not a missing one.
    let until: String?
    if data["u"] is NSNull {
      until = nil
    } else {
      guard let seconds = data["u"] as? NSNumber,
            let text = untilText(Date(timeIntervalSince1970: seconds.doubleValue), now, timeZone)
      else { return nil }
      until = text
    }
    let when = until.map { " \($0)" } ?? ""
    let thing = trimmed(data["t"])
    if blocksApps, thing == nil { return "Open FamilyFi Me to use your apps\(when)." }
    if let rule = trimmed(data["r"]) {
      let place = thing.map { " on \($0)" } ?? ""
      return "\(rule) is off\(place)\(until == nil ? " for now" : when)."
    }
    return "\(thing.map { "\($0) is" } ?? "You're") unblocked\(when)."
  }

  /// familyfi `untilText`: "until 9:30 PM", "until tomorrow at 7:00 AM", "until Monday at 5:00 PM".
  static func untilText(_ until: Date, _ now: Date, _ timeZone: TimeZone) -> String? {
    guard until > now else { return nil }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    guard let ahead = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: until)).day, ahead <= 6 else { return nil }
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.calendar = calendar
    formatter.timeZone = timeZone
    formatter.dateFormat = "h:mm a"
    let time = formatter.string(from: until)
    if ahead == 0 { return "until \(time)" }
    if ahead == 1 { return "until tomorrow at \(time)" }
    formatter.dateFormat = "EEEE"
    return "until \(formatter.string(from: until)) at \(time)"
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
    let restWord = rest == 1 ? "minute" : "minutes"
    if hours == 0 { return "\(rest) more \(restWord)" }
    if rest == 0 { return hours == 1 ? "1 more hour" : "\(hours) more hours" }
    return "\(hours) \(hours == 1 ? "hour" : "hours") \(rest) \(restWord) more"
  }

  private static func trimmed(_ value: Any?) -> String? {
    guard let text = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
    return text
  }
}

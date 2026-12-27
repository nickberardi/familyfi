import Foundation

/// familyfi's text (`src/i18n`) in the app's language, read from the String Catalog that familyfi's
/// `scripts/i18n/render.mjs` writes. Every target that links this file carries its own
/// `FamilyFiWords.xcstrings`.
enum FFWords {
  /// Where the text is read from; tests point it at one language's folder.
  nonisolated(unsafe) static var bundle: Bundle = .main

  /// The language whose plurals are used: the one the bundle chose, not the device's, unless set.
  static var locale: Locale {
    get { chosenLocale ?? Locale(identifier: bundle.preferredLocalizations.first ?? "en") }
    set { chosenLocale = newValue }
  }
  private nonisolated(unsafe) static var chosenLocale: Locale?

  /// The text of `key` ("lengths.hours") with its values in order, the count first. A key the catalog
  /// lacks is returned as it is.
  static func text(_ key: String, _ values: CVarArg...) -> String {
    let language = locale.language.languageCode?.identifier ?? ""
    if language == "en" {
      return ownerEndingInS(filled(key, values.map { value in
        (value as? String).map { $0.lowercased().hasSuffix("s") ? $0 + endsInS : $0 } ?? value
      }))
    }
    let text = filled(key, values)
    guard !values.isEmpty, let (pattern, article) = oneOClock[language] else { return text }
    return text.replacingOccurrences(of: pattern, with: article, options: .regularExpression)
  }

  /// "Games’ devices", not "Games’s devices", with the mark `src/i18n/words.ts` explains.
  private static let endsInS = "\u{E002}"
  private static func ownerEndingInS(_ text: String) -> String {
    text.replacingOccurrences(of: "\(endsInS)(?:(['’])s\\b)?", with: "$1", options: .regularExpression)
  }

  /// One o'clock's article in Spanish ("a la 1 PM") and Italian ("all’1 PM"), as `src/i18n/words.ts` explains.
  private static let oneOClock = [
    "es": (#"\blas (?=0?1(:[0-5][0-9]| [AP]M))"#, "la "),
    "it": (#"\b(al|dal|del)?le (?=1(:[0-5][0-9])? [AP]M)"#, "$1l’"),
  ]

  private static func filled(_ key: String, _ values: [CVarArg]) -> String {
    let text = bundle.localizedString(forKey: key, value: nil, table: "FamilyFiWords")
    if values.isEmpty { return text }
    // A count is written as 64 bits (`%lld`), and an Int on an Apple Watch can be 32.
    let sized = values.map { value in (value as? Int).map { Int64($0) as CVarArg } ?? value }
    func format(_ values: [CVarArg]) -> String { String(format: text, locale: locale, arguments: values) }
    // Foundation writes 1000 as "1,000" or "1.000", which familyfi doesn't. The plural needs the number
    // itself and the language, so the marks are taken out after, with the other values held out of the
    // way: a name can have the same digits.
    guard let count = sized.first as? Int64 else { return format(sized) }
    let marked = String(format: "%lld", locale: locale, count)
    guard marked != String(count) else { return format(sized) }
    let held = sized.enumerated().map { index, value in value is String ? "\u{E000}\(index)\u{E001}" as CVarArg : value }
    var shown = format(held).replacingOccurrences(of: marked, with: String(count))
    for case let (index, value as String) in sized.enumerated() {
      shown = shown.replacingOccurrences(of: "\u{E000}\(index)\u{E001}", with: value)
    }
    return shown
  }
}

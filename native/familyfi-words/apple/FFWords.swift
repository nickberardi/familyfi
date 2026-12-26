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
    let text = bundle.localizedString(forKey: key, value: nil, table: "FamilyFiWords")
    if values.isEmpty { return text }
    // A count is written as 64 bits (`%lld`), and an Int on an Apple Watch can be 32.
    let sized = values.map { value in (value as? Int).map { Int64($0) as CVarArg } ?? value }
    // Plain English would write 1000 as "1,000", which familyfi doesn't.
    let english = locale.language.languageCode == .english
    return String(format: text, locale: english ? Locale(identifier: "en_US_POSIX") : locale, arguments: sized)
  }
}

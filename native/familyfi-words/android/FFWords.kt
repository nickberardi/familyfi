package com.getfamilyfi.words

import android.content.Context
import android.content.res.Configuration
import java.util.Locale

/**
 * familyfi's text (`src/i18n`) in the language of a [Context], read from the string resources that
 * familyfi's `scripts/i18n/render.mjs` writes, as FFWords.swift reads them on Apple's devices. An app
 * or library that compiles this file carries its own `familyfi_words.xml`. Resources are found by
 * name, which a release build's shrinker can't see, so they need a `tools:keep`.
 */
object FFWords {
  /**
   * The text of [key] ("lengths.hours") with its values in order, the count first. A key the
   * resources lack is returned as it is.
   */
  fun text(context: Context, key: String, vararg values: Any): String {
    val name = "familyfi_" + key.replace('.', '_')
    val locale = Locale.forLanguageTag(language(context))
    val string = resource(context, name, "string")
    val text = if (string != 0) {
      context.getString(string)
    } else {
      val plurals = resource(context, name, "plurals")
      val count = values.firstOrNull() as? Number
      if (plurals == 0 || count == null) return key
      // Android picks a plural by the phone's language even when the text is English: a Japanese
      // phone would read "1 hours". So it is asked in the text's own language.
      val settings = Configuration(context.resources.configuration)
      settings.setLocale(locale)
      context.createConfigurationContext(settings).resources.getQuantityString(plurals, count.toInt())
    }
    // Text without values is no format: a "%" in it is a percent sign.
    if (values.isEmpty()) return text
    if (locale.language == "en") {
      val marked = values.map { if (it is String && it.endsWith("s", ignoreCase = true)) it + ENDS_IN_S else it }
      return ownerEndingInS.replace(String.format(locale, text, *marked.toTypedArray())) { it.groupValues[1] }
    }
    val filled = String.format(locale, text, *values)
    val (pattern, article) = oneOClock[locale.language] ?: return filled
    return pattern.replace(filled, article)
  }

  /** "Games’ devices", not "Games’s devices", with the mark `src/i18n/words.ts` explains. */
  private const val ENDS_IN_S = "\uE002"
  private val ownerEndingInS = Regex("$ENDS_IN_S(?:(['’])s\\b)?")

  /** One o'clock's article in Spanish ("a la 1 PM") and Italian ("all’1 PM"), as `src/i18n/words.ts` explains. */
  private val oneOClock = mapOf(
    "es" to (Regex("""\blas (?=0?1(:[0-5][0-9]| [AP]M))""") to "la "),
    "it" to (Regex("""\b(al|dal|del)?le (?=1(:[0-5][0-9])? [AP]M)""") to "$1l’"),
  )

  /** The language the text is in ("de"): English on a phone set to one familyfi doesn't have. */
  fun language(context: Context): String =
    resource(context, "familyfi_language", "string").let { if (it == 0) "en" else context.getString(it) }

  private fun resource(context: Context, name: String, type: String): Int =
    context.resources.getIdentifier(name, type, context.packageName)
}

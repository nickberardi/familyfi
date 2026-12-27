import { chooseLocale, parseAcceptLanguage } from "@/i18n/languages";
import { SOURCE_URL } from "./nav";

/** The steps an agent follows to correct a translation, on `main` so they can improve without a release. */
const TRANSLATION_GUIDE = `${SOURCE_URL}/blob/main/docs/languages/README.md`;

/** The GitHub issue form for a correction (`.github/ISSUE_TEMPLATE/translation.yml`). */
export const TRANSLATION_ISSUE = `${SOURCE_URL}/issues/new?template=translation.yml`;

/** Whether to ask for corrections: once a language besides English is offered. */
export function showTranslationHelp(offered: readonly string[]): boolean {
  return offered.some((tag) => tag !== "en");
}

/**
 * What a person pastes into their own agent to correct a translation. `asked` is the browser's
 * `Accept-Language`, which can hold anything, so only the names of a real language, script and region
 * are taken from it. It names the language they are reading; when FamilyFi shows them English, the
 * language they asked for first.
 */
export function translationPrompt(asked: string, offered: readonly string[]): string {
  const tags = parseAcceptLanguage(asked);
  const shown = chooseLocale(tags, offered);
  const language = languageName(/^en\b/.test(shown) ? (tags[0] ?? "") : shown);
  const text = language ? `FamilyFi's ${language} text` : "FamilyFi's text in a language I speak"; // not shown: an agent reads it, in English
  return `Help me correct ${text}. Read ${TRANSLATION_GUIDE} and follow it.`; // not shown: an agent reads it, in English
}

/** The codes that stand for no language, or for several. */
const NO_LANGUAGE = ["mis", "mul", "und", "zxx"];

/** "German (de-AT)" for `de-AT`; null for English and for a language that doesn't exist. */
function languageName(tag: string): string | null {
  const [, language, script, region] = /^([a-z]{2,3})(?:-([A-Z][a-z]{3}))?(?:-([A-Z]{2}|\d{3}))?(?=-|$)/.exec(tag) ?? [];
  const name = language && !NO_LANGUAGE.includes(language) && known("language", language);
  if (!name || name === "English") return null; // not shown: compared, for `en` and `eng`
  const parts = [language, script && known("script", script) && script, region && known("region", region) && region];
  return `${name} (${parts.filter(Boolean).join("-")})`;
}

function known(type: "language" | "script" | "region", code: string): string | undefined {
  return new Intl.DisplayNames(["en"], { type, fallback: "none" }).of(code);
}

import { headers } from "next/headers";
import { SettingsPage } from "@/components/SettingsPage";
import { showTranslationHelp, translationPrompt } from "@/lib/translation-help";
import { languagesOffered } from "@/server/language";

/** The corrections card's prompt is made here, since only the server knows what the browser asked for and which languages it offers. */
export default async function Page() {
  const offered = languagesOffered();
  const asked = (await headers()).get("accept-language") ?? "";
  return <SettingsPage translationPrompt={showTranslationHelp(offered) ? translationPrompt(asked, offered) : null} />;
}

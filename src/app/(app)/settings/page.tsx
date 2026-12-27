import { headers } from "next/headers";
import { SettingsPage } from "@/components/SettingsPage";
import { translationPrompt } from "@/lib/translation-help";

/** The corrections card's prompt is made here, since only the server knows what the browser asked for. */
export default async function Page() {
  const asked = (await headers()).get("accept-language") ?? "";
  return <SettingsPage translationPrompt={translationPrompt(asked)} />;
}

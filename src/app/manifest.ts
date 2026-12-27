import type { MetadataRoute } from "next";

import { serverWords } from "@/server/language";
import { LIGHT } from "@/ui/palette";

/**
 * What a browser installs FamilyFi from, described in the language it asks for. A manifest takes
 * colours, not CSS variables, so they come from the palette.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { t } = await serverWords();
  return {
    name: "FamilyFi", // not shown: the product's name
    short_name: "FamilyFi", // not shown: the product's name
    description: t("shell.description"),
    start_url: "/",
    display: "standalone",
    background_color: LIGHT["brand-deep"],
    theme_color: LIGHT.page,
    icons: [{ src: "/brand/app-icon.png", sizes: "512x512", type: "image/png", purpose: "any" }],
  };
}

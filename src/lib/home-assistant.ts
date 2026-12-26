import type { PlainKey, Words } from "@/i18n/words";
import type { AppStore } from "./pair-device";

/** My Home Assistant's link to add the FamilyFi integration, which opens the person's own Home Assistant. */
export const HOME_ASSISTANT_ADD_URL = "https://my.home-assistant.io/redirect/config_flow_start/?domain=familyfi";

/** My Home Assistant's link to the FamilyFi integration in the person's Home Assistant Marketplace. */
export const HOME_ASSISTANT_MARKETPLACE_URL = "https://my.home-assistant.io/redirect/marketplace_repository/?owner=nickberardi&repository=familyfi-home-assistant&category=integration";

/** The integration's own page, with the same steps at length. */
export const HOME_ASSISTANT_GUIDE_URL = "https://github.com/nickberardi/familyfi-home-assistant#readme";

/** The same page's steps for running FamilyFi inside Home Assistant. */
export const HOME_ASSISTANT_APP_GUIDE_URL = "https://github.com/nickberardi/familyfi-home-assistant#run-familyfi-in-home-assistant";

/**
 * Where to get the FamilyFi integration, as Pair Device's Get the FamilyFi app card shows a store:
 * FamilyFi's own badge in the store badges' style, drawn 40 points tall, which opens
 * `HOME_ASSISTANT_GUIDES`' steps rather than a link.
 */
export const HOME_ASSISTANT_STORES = [
  { id: "home-assistant", label: "connect.haStore", badge: "/stores/home-assistant.svg", badgeWidth: 171, url: HOME_ASSISTANT_GUIDE_URL, steps: true },
] as const satisfies readonly AppStore[];

/**
 * Home Assistant's own My Home Assistant buttons, as Home Assistant draws them (`public/stores/my-home-assistant/`,
 * unchanged), each opening that page in the person's own Home Assistant. `width` is the button drawn 32 points tall.
 */
export const MY_HOME_ASSISTANT_BUTTONS = {
  marketplace: { url: HOME_ASSISTANT_MARKETPLACE_URL, src: "/stores/my-home-assistant/marketplace-repository.svg", label: "connect.haButtonMarketplace", width: 283 },
  addIntegration: { url: HOME_ASSISTANT_ADD_URL, src: "/stores/my-home-assistant/config-flow-start.svg", label: "connect.haButtonAdd", width: 194 },
  addAppRepository: {
    url: "https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fnickberardi%2Ffamilyfi-home-assistant",
    src: "/stores/my-home-assistant/supervisor-add-addon-repository.svg",
    label: "connect.haButtonRepository",
    width: 213,
  },
  appStore: { url: "https://my.home-assistant.io/redirect/supervisor_store/", src: "/stores/my-home-assistant/supervisor-store.svg", label: "connect.haButtonAppStore", width: 186 },
  integrations: { url: "https://my.home-assistant.io/redirect/integrations/", src: "/stores/my-home-assistant/integrations.svg", label: "connect.haButtonIntegrations", width: 174 },
} as const satisfies Record<string, { url: string; src: string; label: PlainKey; width: number }>;

export type MyHomeAssistantButton = (typeof MY_HOME_ASSISTANT_BUTTONS)[keyof typeof MY_HOME_ASSISTANT_BUTTONS];

/** Where this FamilyFi runs, which decides how Home Assistant gets it: on its own computer, inside Home Assistant as its app, or the demo. */
export type HomeAssistantSetupKind = "server" | "app" | "demo";

type Guide = {
  title: PlainKey;
  sub: PlainKey;
  steps: readonly { text: PlainKey; button?: MyHomeAssistantButton }[];
  /** The full steps, in the integration's README. */
  guide: string;
  /** Whether the guide ends at Connect Home Assistant's code. */
  connects: boolean;
};

const RESTART = "connect.haStepRestart";
const DISCOVERED = "connect.haStepDiscovered";

/**
 * Get it for Home Assistant's guide, for each place FamilyFi runs. Home Assistant runs only the
 * integrations it has, so every guide downloads FamilyFi's from the Marketplace first; Add integration
 * finds it after a restart. FamilyFi on its own computer then takes Connect Home Assistant's code; the
 * FamilyFi app is found by Home Assistant on its own; the demo has no FamilyFi to connect, so it walks
 * a visitor through running FamilyFi inside Home Assistant.
 */
export const HOME_ASSISTANT_GUIDES: Record<HomeAssistantSetupKind, Guide> = {
  server: {
    title: "connect.haGuideTitle",
    sub: "connect.haGuideServer",
    steps: [
      { text: "connect.haStepDownload", button: MY_HOME_ASSISTANT_BUTTONS.marketplace },
      { text: RESTART },
      { text: "connect.haStepAdd", button: MY_HOME_ASSISTANT_BUTTONS.addIntegration },
      { text: "connect.haStepConnect" },
    ],
    guide: HOME_ASSISTANT_GUIDE_URL,
    connects: true,
  },
  app: {
    title: "connect.haGuideTitle",
    sub: "connect.haGuideApp",
    steps: [
      { text: "connect.haStepDownload", button: MY_HOME_ASSISTANT_BUTTONS.marketplace },
      { text: RESTART },
      { text: DISCOVERED, button: MY_HOME_ASSISTANT_BUTTONS.integrations },
    ],
    guide: HOME_ASSISTANT_APP_GUIDE_URL,
    connects: false,
  },
  demo: {
    title: "connect.haGuideDemoTitle",
    sub: "connect.haGuideDemo",
    steps: [
      { text: "connect.haStepRepository", button: MY_HOME_ASSISTANT_BUTTONS.addAppRepository },
      { text: "connect.haStepInstall", button: MY_HOME_ASSISTANT_BUTTONS.appStore },
      { text: "connect.haStepIntegration", button: MY_HOME_ASSISTANT_BUTTONS.marketplace },
      { text: DISCOVERED, button: MY_HOME_ASSISTANT_BUTTONS.integrations },
    ],
    guide: HOME_ASSISTANT_APP_GUIDE_URL,
    connects: false,
  },
};

export function homeAssistantGuideCopy({ t }: Words) {
  return { more: t("connect.fullInstructions"), connect: t("connect.connectHomeAssistant"), connected: t("connect.haConnected") } as const;
}

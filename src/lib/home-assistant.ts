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
  { id: "home-assistant", label: "Get it for Home Assistant", badge: "/stores/home-assistant.svg", badgeWidth: 171, url: HOME_ASSISTANT_GUIDE_URL, steps: true },
] as const;

/**
 * Home Assistant's own My Home Assistant buttons, as Home Assistant draws them (`public/stores/my-home-assistant/`,
 * unchanged), each opening that page in the person's own Home Assistant. `width` is the button drawn 32 points tall.
 */
export const MY_HOME_ASSISTANT_BUTTONS = {
  marketplace: { url: HOME_ASSISTANT_MARKETPLACE_URL, src: "/stores/my-home-assistant/marketplace-repository.svg", label: "Open FamilyFi in Home Assistant's Marketplace", width: 283 },
  addIntegration: { url: HOME_ASSISTANT_ADD_URL, src: "/stores/my-home-assistant/config-flow-start.svg", label: "Add the FamilyFi integration to Home Assistant", width: 194 },
  addAppRepository: {
    url: "https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fnickberardi%2Ffamilyfi-home-assistant",
    src: "/stores/my-home-assistant/supervisor-add-addon-repository.svg",
    label: "Add FamilyFi's app repository to Home Assistant",
    width: 213,
  },
  appStore: { url: "https://my.home-assistant.io/redirect/supervisor_store/", src: "/stores/my-home-assistant/supervisor-store.svg", label: "Open Home Assistant's app store", width: 186 },
  integrations: { url: "https://my.home-assistant.io/redirect/integrations/", src: "/stores/my-home-assistant/integrations.svg", label: "Open Home Assistant's integrations", width: 174 },
} as const;

export type MyHomeAssistantButton = (typeof MY_HOME_ASSISTANT_BUTTONS)[keyof typeof MY_HOME_ASSISTANT_BUTTONS];

/** Where this FamilyFi runs, which decides how Home Assistant gets it: on its own computer, inside Home Assistant as its app, or the demo. */
export type HomeAssistantSetupKind = "server" | "app" | "demo";

type Guide = {
  title: string;
  sub: string;
  steps: readonly { text: string; button?: MyHomeAssistantButton }[];
  /** The full steps, in the integration's README. */
  guide: string;
  /** Whether the guide ends at Connect Home Assistant's code. */
  connects: boolean;
};

const RESTART = "Restart Home Assistant. In Settings, open the menu at the top right and choose Restart Home Assistant.";
const DISCOVERED = "Home Assistant now shows FamilyFi under Discovered on its integrations page. Choose Add, and it connects as you, with no code to copy.";

/**
 * Get it for Home Assistant's guide, for each place FamilyFi runs. Home Assistant runs only the
 * integrations it has, so every guide downloads FamilyFi's from the Marketplace first; Add integration
 * finds it after a restart. FamilyFi on its own computer then takes Connect Home Assistant's code; the
 * FamilyFi app is found by Home Assistant on its own; the demo has no FamilyFi to connect, so it walks
 * a visitor through running FamilyFi inside Home Assistant.
 */
export const HOME_ASSISTANT_GUIDES: Record<HomeAssistantSetupKind, Guide> = {
  server: {
    title: "Add FamilyFi to Home Assistant",
    sub: "You do this once. Each button opens the right page in your own Home Assistant.",
    steps: [
      { text: "Download FamilyFi from Home Assistant's Marketplace.", button: MY_HOME_ASSISTANT_BUTTONS.marketplace },
      { text: RESTART },
      { text: "Add the FamilyFi integration.", button: MY_HOME_ASSISTANT_BUTTONS.addIntegration },
      { text: "Choose Connect Home Assistant below, and paste its code into Home Assistant." },
    ],
    guide: HOME_ASSISTANT_GUIDE_URL,
    connects: true,
  },
  app: {
    title: "Add FamilyFi to Home Assistant",
    sub: "FamilyFi is already running inside your Home Assistant. Home Assistant needs FamilyFi's integration to show your family's controls.",
    steps: [
      { text: "Download FamilyFi from Home Assistant's Marketplace.", button: MY_HOME_ASSISTANT_BUTTONS.marketplace },
      { text: RESTART },
      { text: DISCOVERED, button: MY_HOME_ASSISTANT_BUTTONS.integrations },
    ],
    guide: HOME_ASSISTANT_APP_GUIDE_URL,
    connects: false,
  },
  demo: {
    title: "Run FamilyFi in Home Assistant",
    sub: "FamilyFi can run inside Home Assistant OS, where Home Assistant backs it up and keeps it up to date.",
    steps: [
      { text: "Add FamilyFi's app repository to Home Assistant.", button: MY_HOME_ASSISTANT_BUTTONS.addAppRepository },
      { text: "Install the FamilyFi app and start it. Open its web UI to create your administrator and connect your UniFi gateway.", button: MY_HOME_ASSISTANT_BUTTONS.appStore },
      { text: "Download FamilyFi's integration from Home Assistant's Marketplace, then restart Home Assistant.", button: MY_HOME_ASSISTANT_BUTTONS.marketplace },
      { text: DISCOVERED, button: MY_HOME_ASSISTANT_BUTTONS.integrations },
    ],
    guide: HOME_ASSISTANT_APP_GUIDE_URL,
    connects: false,
  },
};

export const HOME_ASSISTANT_GUIDE_COPY = { more: "Full instructions", connect: "Connect Home Assistant", connected: "Home Assistant is connected. You'll find it under Paired devices below." } as const;

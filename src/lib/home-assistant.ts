/** My Home Assistant's link to add the FamilyFi integration, which opens the person's own Home Assistant. */
export const HOME_ASSISTANT_ADD_URL = "https://my.home-assistant.io/redirect/config_flow_start/?domain=familyfi";

/** My Home Assistant's link to the FamilyFi integration in the person's Home Assistant Marketplace. */
export const HOME_ASSISTANT_MARKETPLACE_URL = "https://my.home-assistant.io/redirect/marketplace_repository/?owner=nickberardi&repository=familyfi-home-assistant&category=integration";

/** My Home Assistant's link to restart Home Assistant, which a newly downloaded integration needs. */
export const HOME_ASSISTANT_RESTART_URL = "https://my.home-assistant.io/redirect/server_controls/";

/** The integration's own page, with the same steps at length. */
export const HOME_ASSISTANT_GUIDE_URL = "https://github.com/nickberardi/familyfi-home-assistant#readme";

/**
 * Where to get the FamilyFi integration, as Pair Device's Get the FamilyFi app card shows a store:
 * FamilyFi's own badge in the store badges' style, drawn 40 points tall, which opens
 * `HOME_ASSISTANT_SETUP`'s steps rather than a link.
 */
export const HOME_ASSISTANT_STORES = [
  { id: "home-assistant", label: "Get it for Home Assistant", badge: "/stores/home-assistant.svg", badgeWidth: 171, url: HOME_ASSISTANT_GUIDE_URL, steps: true },
] as const;

/**
 * Adding FamilyFi to Home Assistant, once: Home Assistant runs only integrations it has, so the
 * integration comes from its Marketplace first, and Add integration finds it after a restart.
 */
export const HOME_ASSISTANT_SETUP = {
  title: "Add FamilyFi to Home Assistant",
  sub: "FamilyFi comes from Home Assistant's Marketplace. You do this once, in your own Home Assistant.",
  steps: [
    { text: "Open FamilyFi in the Marketplace and choose Download", url: HOME_ASSISTANT_MARKETPLACE_URL },
    { text: "Restart Home Assistant", url: HOME_ASSISTANT_RESTART_URL },
    { text: "Add the FamilyFi integration", url: HOME_ASSISTANT_ADD_URL },
  ],
  last: "Paste a code from Connect Home Assistant.",
  app: "With the FamilyFi app in Home Assistant, Home Assistant finds FamilyFi on its own instead.",
  more: "Full instructions",
  connect: "Connect Home Assistant",
} as const;

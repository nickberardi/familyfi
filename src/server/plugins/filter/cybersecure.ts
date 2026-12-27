/**
 * The CyberSecure content filtering plugin: the gateway engine (`unifi-content.ts`) with UniFi
 * Network's items and CyberSecure's 114 categories. Its own plugin, chosen by a household in
 * Settings; it is not a mode of the UniFi Network plugin. Every console lists these categories,
 * subscribed or not, so a gateway without CyberSecure may refuse them; a refusal is that rule's
 * sync error.
 */

import { say, type Message } from "@/i18n/message";
import type { ContentFilterWrite } from "../../unifi/types";
import type { FilterItem, FilterPluginOffer, FilterSection, Rule, RulePolicyProblem } from "./plugin";
import { ADVERTISEMENT, FAMILY, gatewayFilterBody, GatewayFilterPlugin, gatewayItem, gatewayProblems, type GatewayPluginDeps, type GatewaySpec } from "./unifi-content";
import { UNIFI_FILTER_OFFER } from "./unifi";

export const CYBERSECURE_PLUGIN = "cybersecure";

/**
 * CyberSecure's categories: the gateway's key, FamilyFi's name, and the editor section. Adult and
 * sensitive content is parental; threats, risky domains and the rest are found by search, as the
 * editor draws no security section. The keys are the console's (unifi-content-filtering-api.md), without basic filtering and
 * ads, which UniFi Network's items already hold. The console's own list
 * (`GET /content-filtering/categories`) gives bare keys, with no names or sections, and lists them
 * whether or not the gateway has CyberSecure, so FamilyFi keeps its own names and sections here.
 */
const CATEGORIES: Record<string, [Message, FilterSection]> = {
  ADULT: [say("errors.filterCategoryAdult"), "parental"],
  ALCOHOL: [say("errors.filterCategoryAlcohol"), "parental"],
  ANONYMIZERS: [say("errors.filterCategoryAnonymizers"), "more"],
  APIS: [say("errors.filterCategoryApis"), "more"],
  ART: [say("errors.filterCategoryArt"), "more"],
  ARTIFICIAL_INTELLIGENCE: [say("errors.filterCategoryArtificialIntelligence"), "more"],
  ARTS_AND_CRAFTS: [say("errors.filterCategoryArtsAndCrafts"), "more"],
  ASTROLOGY: [say("errors.filterCategoryAstrology"), "more"],
  AUCTIONS_AND_MARKETPLACES: [say("errors.filterCategoryAuctionsAndMarketplaces"), "more"],
  AUDIO_STREAMING: [say("errors.filterCategoryAudioStreaming"), "more"],
  BODY_ART: [say("errors.filterCategoryBodyArt"), "more"],
  BOTNETS: [say("errors.filterCategoryBotnets"), "more"],
  BUSINESS: [say("errors.filterCategoryBusiness"), "more"],
  CARTOONS_AND_ANIME: [say("errors.filterCategoryCartoonsAndAnime"), "more"],
  CHAT: [say("errors.filterCategoryChat"), "more"],
  CHILD_ABUSE: [say("errors.filterCategoryChildAbuse"), "parental"],
  CIPA: [say("errors.filterCategoryCipa"), "parental"],
  CLOTHING: [say("errors.filterCategoryClothing"), "more"],
  COMIC_BOOKS: [say("errors.filterCategoryComicBooks"), "more"],
  COUNTERFEIT_BRANDS: [say("errors.filterCategoryCounterfeitBrands"), "more"],
  COUPONS: [say("errors.filterCategoryCoupons"), "more"],
  CRYPTOCURRENCY: [say("errors.filterCategoryCryptocurrency"), "more"],
  CRYPTOMINING: [say("errors.filterCategoryCryptomining"), "more"],
  DATING_AND_RELATIONSHIPS: [say("errors.filterCategoryDatingAndRelationships"), "more"],
  DECEPTIVE_ADS: [say("errors.filterCategoryDeceptiveAds"), "more"],
  DGA_DOMAINS: [say("errors.filterCategoryDgaDomains"), "more"],
  DIGITAL_POSTCARDS: [say("errors.filterCategoryDigitalPostcards"), "more"],
  DIGITAL_SAFETY: [say("errors.filterCategoryDigitalSafety"), "more"],
  DNS_TUNNELING: [say("errors.filterCategoryDnsTunneling"), "more"],
  DRUGS: [say("errors.filterCategoryDrugs"), "parental"],
  ECOMMERCE: [say("errors.filterCategoryEcommerce"), "more"],
  ECONOMY_AND_FINANCE: [say("errors.filterCategoryEconomyAndFinance"), "more"],
  EDUCATION: [say("errors.filterCategoryEducation"), "more"],
  EDUCATIONAL_INSTITUTIONS: [say("errors.filterCategoryEducationalInstitutions"), "more"],
  EMPTY_DOMAINS: [say("errors.filterCategoryEmptyDomains"), "more"],
  ENTERTAINMENT: [say("errors.filterCategoryEntertainment"), "more"],
  FASHION: [say("errors.filterCategoryFashion"), "more"],
  FILE_SHARING: [say("errors.filterCategoryFileSharing"), "more"],
  FINE_ARTS: [say("errors.filterCategoryFineArts"), "more"],
  FOOD_AND_DRINK: [say("errors.filterCategoryFoodAndDrink"), "more"],
  FORUMS: [say("errors.filterCategoryForums"), "more"],
  GAMBLING: [say("errors.filterCategoryGambling"), "parental"],
  GAMING: [say("errors.filterCategoryGaming"), "more"],
  GOVERNMENT: [say("errors.filterCategoryGovernment"), "more"],
  HACKING: [say("errors.filterCategoryHacking"), "more"],
  HATE_SPEECH_AND_EXTREMISM: [say("errors.filterCategoryHateSpeechAndExtremism"), "parental"],
  HEALTH_AND_FITNESS: [say("errors.filterCategoryHealthAndFitness"), "more"],
  HOBBIES_AND_INTERESTS: [say("errors.filterCategoryHobbiesAndInterests"), "more"],
  HOME_AND_GARDEN: [say("errors.filterCategoryHomeAndGarden"), "more"],
  HOME_VIDEO: [say("errors.filterCategoryHomeVideo"), "more"],
  HUMOR: [say("errors.filterCategoryHumor"), "more"],
  INSTANT_MESSENGERS: [say("errors.filterCategoryInstantMessengers"), "more"],
  INTERNET_CALLING_AND_VOIP: [say("errors.filterCategoryInternetCallingAndVoip"), "more"],
  IT_SERVICES: [say("errors.filterCategoryItServices"), "more"],
  JOB_SEARCH_AND_CAREERS: [say("errors.filterCategoryJobSearchAndCareers"), "more"],
  LIFESTYLE: [say("errors.filterCategoryLifestyle"), "more"],
  LINGERIE_AND_BIKINI: [say("errors.filterCategoryLingerieAndBikini"), "parental"],
  LOGIN_SCREENS: [say("errors.filterCategoryLoginScreens"), "more"],
  MAGAZINES: [say("errors.filterCategoryMagazines"), "more"],
  MALWARE: [say("errors.filterCategoryMalware"), "more"],
  MEDIA_AND_FILE_HOSTING: [say("errors.filterCategoryMediaAndFileHosting"), "more"],
  MESSAGING: [say("errors.filterCategoryMessaging"), "more"],
  MISCELLANEOUS: [say("errors.filterCategoryMiscellaneous"), "more"],
  MOVIES: [say("errors.filterCategoryMovies"), "more"],
  MUSIC: [say("errors.filterCategoryMusic"), "more"],
  NEWLY_DISCOVERED_DOMAINS: [say("errors.filterCategoryNewlyDiscoveredDomains"), "more"],
  NEWLY_REGISTERED_DOMAINS: [say("errors.filterCategoryNewlyRegisteredDomains"), "more"],
  NEWS_AND_MEDIA: [say("errors.filterCategoryNewsAndMedia"), "more"],
  NUDITY: [say("errors.filterCategoryNudity"), "parental"],
  PARANORMAL: [say("errors.filterCategoryParanormal"), "more"],
  PARENTING: [say("errors.filterCategoryParenting"), "more"],
  PARKED_DOMAINS: [say("errors.filterCategoryParkedDomains"), "more"],
  PEER_TO_PEER: [say("errors.filterCategoryPeerToPeer"), "more"],
  BLOGS: [say("errors.filterCategoryBlogs"), "more"],
  PETS: [say("errors.filterCategoryPets"), "more"],
  PHISHING: [say("errors.filterCategoryPhishing"), "more"],
  PHOTO_SHARING: [say("errors.filterCategoryPhotoSharing"), "more"],
  PHOTOGRAPHY: [say("errors.filterCategoryPhotography"), "more"],
  POLITICS: [say("errors.filterCategoryPolitics"), "more"],
  PORNOGRAPHY: [say("errors.filterCategoryPornography"), "parental"],
  PORTALS: [say("errors.filterCategoryPortals"), "more"],
  PRIVATE_IP_ADDRESSES: [say("errors.filterCategoryPrivateIpAddresses"), "more"],
  PROFANITY: [say("errors.filterCategoryProfanity"), "parental"],
  PROFESSIONAL_NETWORKING: [say("errors.filterCategoryProfessionalNetworking"), "more"],
  QUESTIONABLE_ACTIVITIES: [say("errors.filterCategoryQuestionableActivities"), "more"],
  RADIO: [say("errors.filterCategoryRadio"), "more"],
  REAL_ESTATE: [say("errors.filterCategoryRealEstate"), "more"],
  REDIRECTORS: [say("errors.filterCategoryRedirectors"), "more"],
  RELIGION: [say("errors.filterCategoryReligion"), "more"],
  SAFE_FOR_KIDS: [say("errors.filterCategorySafeForKids"), "more"],
  SCIENCE: [say("errors.filterCategoryScience"), "more"],
  SEARCH_ENGINES: [say("errors.filterCategorySearchEngines"), "more"],
  SEX_EDUCATION: [say("errors.filterCategorySexEducation"), "parental"],
  SEXUALITY: [say("errors.filterCategorySexuality"), "parental"],
  SHOPPING: [say("errors.filterCategoryShopping"), "more"],
  SOCIAL_NETWORKS: [say("errors.filterCategorySocialNetworks"), "more"],
  SPACE_AND_ASTRONOMY: [say("errors.filterCategorySpaceAndAstronomy"), "more"],
  SPAM: [say("errors.filterCategorySpam"), "more"],
  SPORTS: [say("errors.filterCategorySports"), "more"],
  SPYWARE: [say("errors.filterCategorySpyware"), "more"],
  SWIMSUITS: [say("errors.filterCategorySwimsuits"), "parental"],
  TECHNOLOGY: [say("errors.filterCategoryTechnology"), "more"],
  TELEVISION: [say("errors.filterCategoryTelevision"), "more"],
  TOBACCO: [say("errors.filterCategoryTobacco"), "parental"],
  TRANSLATORS: [say("errors.filterCategoryTranslators"), "more"],
  TRAVEL: [say("errors.filterCategoryTravel"), "more"],
  UNREACHABLE_DOMAINS: [say("errors.filterCategoryUnreachableDomains"), "more"],
  UNRELIABLE_INFORMATION: [say("errors.filterCategoryUnreliableInformation"), "parental"],
  VEHICLES: [say("errors.filterCategoryVehicles"), "more"],
  VIDEO_STREAMING: [say("errors.filterCategoryVideoStreaming"), "more"],
  VIOLENCE: [say("errors.filterCategoryViolence"), "parental"],
  WEAPONS: [say("errors.filterCategoryWeapons"), "parental"],
  WEATHER: [say("errors.filterCategoryWeather"), "more"],
  WEBMAIL: [say("errors.filterCategoryWebmail"), "more"],
};

/** Each CyberSecure category's key. */
export const CYBERSECURE_CATEGORY_IDS: readonly string[] = Object.keys(CATEGORIES);

export const CYBERSECURE_FILTER_OFFER: FilterPluginOffer = {
  ...UNIFI_FILTER_OFFER,
  name: "CyberSecure", // not shown: a product name, the same in every language
  items: [
    ...UNIFI_FILTER_OFFER.items,
    ...Object.entries(CATEGORIES).map(([id, [name, section]]): FilterItem => ({ id, name, section, type: "pick", defaultValue: false, value: false, pluginValue: null })),
  ],
};

export const CYBERSECURE_SPEC: GatewaySpec = {
  name: CYBERSECURE_PLUGIN,
  offer: CYBERSECURE_FILTER_OFFER,
  categoryIds: [FAMILY, ADVERTISEMENT, ...CYBERSECURE_CATEGORY_IDS],
};

/** One of the offer's items, or the item a gateway category or app id stands for. Null for any other id. */
export function cybersecureItem(id: string, name?: string): FilterItem | null {
  return gatewayItem(CYBERSECURE_SPEC, id, name);
}

/** The problems the offer and CyberSecure have with a rule. */
export function cybersecureProblems(rule: Rule): RulePolicyProblem[] {
  return gatewayProblems(CYBERSECURE_SPEC, rule);
}

/** The policy CyberSecure gets for one schedule entry of a rule. */
export function cybersecureFilterBody(rule: Rule, index: number, devices: string[]): ContentFilterWrite {
  return gatewayFilterBody(CYBERSECURE_SPEC, rule, index, devices);
}

export class CyberSecureFilterPlugin extends GatewayFilterPlugin {
  constructor(deps: GatewayPluginDeps) {
    super(CYBERSECURE_SPEC, deps);
  }
}

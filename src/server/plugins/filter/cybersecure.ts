/**
 * The CyberSecure content filtering plugin: the gateway engine (`unifi-content.ts`) with UniFi
 * Network's items and CyberSecure's 114 categories. Its own plugin, chosen by a household in
 * Settings; it is not a mode of the UniFi Network plugin. Every console lists these categories,
 * subscribed or not, so a gateway without CyberSecure may refuse them; a refusal is that rule's
 * sync error.
 */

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
const CATEGORIES: [string, string, FilterSection][] = [
  ["ADULT", "Adult", "parental"],
  ["ALCOHOL", "Alcohol", "parental"],
  ["ANONYMIZERS", "Anonymizers", "more"],
  ["APIS", "APIs", "more"],
  ["ART", "Art", "more"],
  ["ARTIFICIAL_INTELLIGENCE", "AI", "more"],
  ["ARTS_AND_CRAFTS", "Arts and crafts", "more"],
  ["ASTROLOGY", "Astrology", "more"],
  ["AUCTIONS_AND_MARKETPLACES", "Auctions and marketplaces", "more"],
  ["AUDIO_STREAMING", "Audio streaming", "more"],
  ["BODY_ART", "Body art", "more"],
  ["BOTNETS", "Botnets", "more"],
  ["BUSINESS", "Business", "more"],
  ["CARTOONS_AND_ANIME", "Cartoons and anime", "more"],
  ["CHAT", "Chat", "more"],
  ["CHILD_ABUSE", "Child abuse", "parental"],
  ["CIPA", "Blocked under CIPA (US schools)", "parental"],
  ["CLOTHING", "Clothing", "more"],
  ["COMIC_BOOKS", "Comic books", "more"],
  ["COUNTERFEIT_BRANDS", "Counterfeit brands", "more"],
  ["COUPONS", "Coupons", "more"],
  ["CRYPTOCURRENCY", "Cryptocurrency", "more"],
  ["CRYPTOMINING", "Cryptomining", "more"],
  ["DATING_AND_RELATIONSHIPS", "Dating and relationships", "more"],
  ["DECEPTIVE_ADS", "Deceptive ads", "more"],
  ["DGA_DOMAINS", "Machine-generated domains", "more"],
  ["DIGITAL_POSTCARDS", "Digital postcards", "more"],
  ["DIGITAL_SAFETY", "Digital safety", "more"],
  ["DNS_TUNNELING", "DNS tunneling", "more"],
  ["DRUGS", "Drugs", "parental"],
  ["ECOMMERCE", "Online stores", "more"],
  ["ECONOMY_AND_FINANCE", "Economy and finance", "more"],
  ["EDUCATION", "Education", "more"],
  ["EDUCATIONAL_INSTITUTIONS", "Educational institutions", "more"],
  ["EMPTY_DOMAINS", "Empty domains", "more"],
  ["ENTERTAINMENT", "Entertainment", "more"],
  ["FASHION", "Fashion", "more"],
  ["FILE_SHARING", "File sharing", "more"],
  ["FINE_ARTS", "Fine arts", "more"],
  ["FOOD_AND_DRINK", "Food and drink", "more"],
  ["FORUMS", "Forums", "more"],
  ["GAMBLING", "Gambling", "parental"],
  ["GAMING", "Gaming", "more"],
  ["GOVERNMENT", "Government", "more"],
  ["HACKING", "Hacking", "more"],
  ["HATE_SPEECH_AND_EXTREMISM", "Hate speech and extremism", "parental"],
  ["HEALTH_AND_FITNESS", "Health and fitness", "more"],
  ["HOBBIES_AND_INTERESTS", "Hobbies and interests", "more"],
  ["HOME_AND_GARDEN", "Home and garden", "more"],
  ["HOME_VIDEO", "Home video", "more"],
  ["HUMOR", "Humor", "more"],
  ["INSTANT_MESSENGERS", "Instant messengers", "more"],
  ["INTERNET_CALLING_AND_VOIP", "Internet calling", "more"],
  ["IT_SERVICES", "IT services", "more"],
  ["JOB_SEARCH_AND_CAREERS", "Job search and careers", "more"],
  ["LIFESTYLE", "Lifestyle", "more"],
  ["LINGERIE_AND_BIKINI", "Lingerie and bikini", "parental"],
  ["LOGIN_SCREENS", "Login screens", "more"],
  ["MAGAZINES", "Magazines", "more"],
  ["MALWARE", "Malware", "more"],
  ["MEDIA_AND_FILE_HOSTING", "Media and file hosting", "more"],
  ["MESSAGING", "Messaging", "more"],
  ["MISCELLANEOUS", "Miscellaneous", "more"],
  ["MOVIES", "Movies", "more"],
  ["MUSIC", "Music", "more"],
  ["NEWLY_DISCOVERED_DOMAINS", "Newly discovered domains", "more"],
  ["NEWLY_REGISTERED_DOMAINS", "Newly registered domains", "more"],
  ["NEWS_AND_MEDIA", "News and media", "more"],
  ["NUDITY", "Nudity", "parental"],
  ["PARANORMAL", "Paranormal", "more"],
  ["PARENTING", "Parenting", "more"],
  ["PARKED_DOMAINS", "Parked domains", "more"],
  ["PEER_TO_PEER", "Peer-to-peer", "more"],
  ["BLOGS", "Blogs", "more"],
  ["PETS", "Pets", "more"],
  ["PHISHING", "Phishing", "more"],
  ["PHOTO_SHARING", "Photo sharing", "more"],
  ["PHOTOGRAPHY", "Photography", "more"],
  ["POLITICS", "Politics", "more"],
  ["PORNOGRAPHY", "Pornography", "parental"],
  ["PORTALS", "Portals", "more"],
  ["PRIVATE_IP_ADDRESSES", "Private IP addresses", "more"],
  ["PROFANITY", "Profanity", "parental"],
  ["PROFESSIONAL_NETWORKING", "Professional networking", "more"],
  ["QUESTIONABLE_ACTIVITIES", "Questionable activities", "more"],
  ["RADIO", "Radio", "more"],
  ["REAL_ESTATE", "Real estate", "more"],
  ["REDIRECTORS", "Redirectors", "more"],
  ["RELIGION", "Religion", "more"],
  ["SAFE_FOR_KIDS", "Safe for kids", "more"],
  ["SCIENCE", "Science", "more"],
  ["SEARCH_ENGINES", "Search engines", "more"],
  ["SEX_EDUCATION", "Sex education", "parental"],
  ["SEXUALITY", "Sexuality", "parental"],
  ["SHOPPING", "Shopping", "more"],
  ["SOCIAL_NETWORKS", "Social networks", "more"],
  ["SPACE_AND_ASTRONOMY", "Space and astronomy", "more"],
  ["SPAM", "Spam", "more"],
  ["SPORTS", "Sports", "more"],
  ["SPYWARE", "Spyware", "more"],
  ["SWIMSUITS", "Swimsuits", "parental"],
  ["TECHNOLOGY", "Technology", "more"],
  ["TELEVISION", "Television", "more"],
  ["TOBACCO", "Tobacco", "parental"],
  ["TRANSLATORS", "Translators", "more"],
  ["TRAVEL", "Travel", "more"],
  ["UNREACHABLE_DOMAINS", "Unreachable domains", "more"],
  ["UNRELIABLE_INFORMATION", "Unreliable information", "parental"],
  ["VEHICLES", "Vehicles", "more"],
  ["VIDEO_STREAMING", "Video streaming", "more"],
  ["VIOLENCE", "Violence", "parental"],
  ["WEAPONS", "Weapons", "parental"],
  ["WEATHER", "Weather", "more"],
  ["WEBMAIL", "Webmail", "more"],
];

/** Each CyberSecure category's key. */
export const CYBERSECURE_CATEGORY_IDS: readonly string[] = CATEGORIES.map(([id]) => id);

export const CYBERSECURE_FILTER_OFFER: FilterPluginOffer = {
  ...UNIFI_FILTER_OFFER,
  name: "CyberSecure",
  items: [
    ...UNIFI_FILTER_OFFER.items,
    ...CATEGORIES.map(([id, name, section]): FilterItem => ({ id, name, section, type: "pick", defaultValue: false, value: false, pluginValue: null })),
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

import { ENGLISH } from "@/i18n/english";
import { asMessage, messageText } from "@/i18n/message";

/** What the server keeps as messages, however deep, as its English: a filter plugin's names, problems and changes. */
export function inEnglish(value: unknown): unknown {
  const message = asMessage(value);
  if (message) return messageText(message, ENGLISH);
  if (Array.isArray(value)) return value.map(inEnglish);
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, inEnglish(each)]));
}

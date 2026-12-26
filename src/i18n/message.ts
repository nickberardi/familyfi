/**
 * Text the server keeps as a key and its values, and writes in the language of whoever reads it.
 *
 * For server code: it knows every English key, so the browser may import only its types.
 */
import { ENGLISH_TABLE } from "./english";
import type { EntryValues } from "./values";
import type { Table, WordKey, Words } from "./words";

/** A name a family typed, or UniFi's own words, are a value and never read as a template. */
export type MessageValue = string | number | Message;
export type Message = { key: WordKey; values?: Record<string, MessageValue> };

/** What an entry's message takes: a count stays a number, and any other value may be a message itself. */
type MessageValuesOf<Key extends WordKey> = keyof EntryValues[Key] extends never ? [] : [values: { [Name in keyof EntryValues[Key]]: EntryValues[Key][Name] extends number ? number : MessageValue }];

/** A message for an entry, with the values it takes checked by type: `say("errors.groupNotFound")`. */
export function say<Key extends WordKey>(key: Key, ...[values]: MessageValuesOf<Key>): Message {
  return values ? { key, values: values as Record<string, MessageValue> } : { key };
}

/** How many messages deep a message may be, itself included. */
const MAX_DEPTH = 4;

/** Text in the reader's language. A string is text already, and is returned as it is. */
export function messageText(message: Message | string, words: Words): string {
  if (typeof message === "string") return message;
  const values = Object.entries(message.values ?? {}).map(([name, value]) => [name, typeof value === "object" ? messageText(value, words) : value]);
  // The key is known only while running, so its values can't be checked by type.
  return (words.t as (key: string, values: Record<string, string | number>) => string)(message.key, Object.fromEntries(values));
}

/** What to put in a text column. */
export function saveMessage(message: Message | string): string {
  return typeof message === "string" ? message : JSON.stringify(message);
}

/** What a text column holds: a message, or any other text as it is. */
export function readMessage(saved: string | null): Message | string | null {
  if (saved === null) return null;
  try {
    return asMessage(JSON.parse(saved)) ?? saved;
  } catch {
    return saved;
  }
}

/** A value from a Json column as a message, or null when it isn't one. */
export function asMessage(value: unknown): Message | null {
  return isMessage(value, MAX_DEPTH) ? value : null;
}

function isMessage(value: unknown, depth: number): value is Message {
  if (depth === 0 || !isRecord(value) || !isWordKey(value.key)) return false;
  if (value.values === undefined) return true;
  return isRecord(value.values) && Object.values(value.values).every((each) => typeof each === "string" || typeof each === "number" || isMessage(each, depth - 1));
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether English has the entry. A count's forms (`hours_other`) are one key, `hours`. */
function isWordKey(key: unknown): key is WordKey {
  if (typeof key !== "string" || /_(zero|one|two|few|many|other)$/.test(key)) return false;
  const [area = "", ...rest] = key.split(".");
  const name = rest.join(".");
  const table: Table = ENGLISH_TABLE;
  return Object.hasOwn(table, area) && (Object.hasOwn(table[area]!, name) || Object.hasOwn(table[area]!, `${name}_other`));
}

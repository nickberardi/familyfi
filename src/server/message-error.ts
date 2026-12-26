import { ENGLISH } from "@/i18n/english";
import { messageText, type Message } from "@/i18n/message";

/**
 * An error that says why in text written when it is answered. `text` is that text, for an answer in
 * the reader's language; `message` is its English, for logs, for agents and for what is saved. UniFi's
 * or the system's own words are a string, or a value of the message.
 */
export class MessageError extends Error {
  constructor(
    readonly text: Message | string,
    options?: ErrorOptions,
  ) {
    super(messageText(text, ENGLISH), options);
  }
}

/** What a caught error says, to pass on in another error: its message to translate, or its own words. */
export function errorText(error: unknown): Message | string {
  if (error instanceof MessageError) return error.text;
  return error instanceof Error ? error.message : String(error);
}

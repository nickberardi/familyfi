import { say } from "@/i18n/message";
import { MessageError } from "./message-error";

export function normalizeMac(input: string): string {
  const hex = input.toLowerCase().replace(/[^0-9a-f]/g, "");
  if (hex.length !== 12) {
    throw new MessageError(say("errors.macInvalid"));
  }
  return hex.match(/.{2}/g)!.join(":");
}

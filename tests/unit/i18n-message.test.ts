import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { asMessage, messageText, readMessage, saveMessage, type Message, type MessageValue } from "@/i18n/message";
import { createWords } from "@/i18n/words";

const unreachable: Message = { key: "errors.gatewayUnreachable" };
const notDomain = (value: string): Message => ({ key: "errors.notWebsiteDomain", values: { value } });
const notImported = (name: string, reason: MessageValue): Message => ({ key: "errors.ruleNotImported", values: { name, reason } });

/** `depth` messages, each a value of the one around it. */
const nested = (depth: number): Message => (depth === 1 ? unreachable : notImported("Homework", nested(depth - 1)));

describe("writing a message", () => {
  it("says today's sentences, with a message inside another", () => {
    expect(messageText(unreachable, ENGLISH)).toBe("FamilyFi can’t reach your gateway. Check that it’s on, and that the computer running FamilyFi is on your home network.");
    expect(messageText(notImported("Homework", notDomain("a b")), ENGLISH)).toBe("The rule “Homework” cannot be imported: “a b” is not a website domain.");
  });

  it("writes the message inside in the reader's language too", () => {
    const words = createWords("de", { errors: { ruleNotImported: "[{{name}}|{{reason}}]", notWebsiteDomain: "<{{value}}>" } });
    expect(messageText(notImported("Homework", notDomain("a b")), words)).toBe("[Homework|<a b>]");
  });

  it("chooses a count's form", () => {
    expect(messageText({ key: "lengths.hours", values: { count: 1 } }, ENGLISH)).toBe("1 hour");
    expect(messageText({ key: "lengths.hours", values: { count: 2 } }, ENGLISH)).toBe("2 hours");
  });

  it("returns a sentence as it is", () => {
    for (const sentence of ["Can't reach {{name}}.", "errors.gatewayUnreachable", ""]) expect(messageText(sentence, ENGLISH)).toBe(sentence);
  });

  it("never reads what a family typed as a template, a key or a message", () => {
    for (const typed of ["{{value}} & Co", "{{name}}", "{{reason}}", "$t(waits.off)", "errors.gatewayUnreachable", '{"key":"errors.gatewayUnreachable"}']) {
      const saved = readMessage(saveMessage(notImported(typed, notDomain(typed))))!;
      expect(messageText(saved, ENGLISH)).toBe(`The rule “${typed}” cannot be imported: “${typed}” is not a website domain.`);
    }
  });
});

describe("saving a message", () => {
  it("reads back what it saved", () => {
    for (const message of [unreachable, notDomain("a b"), notImported("Homework", notDomain("a b")), { key: "lengths.hours", values: { count: 2 } } satisfies Message])
      expect(readMessage(saveMessage(message))).toEqual(message);
  });

  it("saves a sentence as it is", () => {
    expect(saveMessage("Can't reach the gateway.")).toBe("Can't reach the gateway.");
  });

  it("reads text that is no message as it is", () => {
    for (const old of ["Can't reach the gateway.", "{not json", '{"key":"errors.gone"}', '{"a":1}', "", "null", "12", '"errors.gatewayUnreachable"', '[{"key":"errors.gatewayUnreachable"}]'])
      expect(readMessage(old)).toBe(old);
    expect(readMessage(null)).toBeNull();
  });
});

describe("a parsed value", () => {
  it("is a message when it has a key and values", () => {
    for (const message of [unreachable, notDomain("a b"), notImported("Homework", notDomain("a b"))]) expect(asMessage(message)).toEqual(message);
  });

  it("is none without an entry of its own in English", () => {
    const keys = ["errors.gone", "errors", "errors.", "", "gone.gatewayUnreachable", "errors.toString", "errors.constructor", "errors.__proto__", "constructor.name", "__proto__.toString", "lengths.hours_one", 7, null, undefined, ["errors.gatewayUnreachable"]];
    for (const key of keys) expect([key, asMessage({ key })]).toEqual([key, null]);
  });

  it("is none with a value of another shape, at any depth", () => {
    for (const value of [null, true, ["a"], {}, { a: 1 }, { key: "errors.gone" }]) {
      expect([value, asMessage({ key: "errors.notWebsiteDomain", values: { value } })]).toEqual([value, null]);
      expect([value, asMessage({ ...notImported("Homework", ""), values: { name: "Homework", reason: { key: "errors.notWebsiteDomain", values: { value } } } })]).toEqual([value, null]);
    }
    for (const values of [null, "a", 1, ["a"]]) expect([values, asMessage({ key: "errors.gatewayUnreachable", values })]).toEqual([values, null]);
  });

  it("is none when it isn't an object", () => {
    for (const value of [null, undefined, "errors.gatewayUnreachable", 1, true, [unreachable]]) expect(asMessage(value)).toBeNull();
  });

  it("holds messages four deep and no deeper", () => {
    expect(asMessage(nested(4))).toEqual(nested(4));
    expect(asMessage(nested(5))).toBeNull();
    expect(asMessage(nested(5_000))).toBeNull();
  });
});

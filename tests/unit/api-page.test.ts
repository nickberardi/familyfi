import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ENGLISH_TABLE } from "@/i18n/english";
import { WordsProvider } from "@/i18n/WordsProvider";

// The header needs the shell's navigation drawer; the note under it is what these tests read.
vi.mock("@/components/PageHeader", () => ({ PageHeader: () => null }));
// The agent sheet draws shared React Native notices, which this server render has no renderer for.
vi.mock("@/components/agents/ConnectAgentSheet", () => ({ ConnectAgentSheet: () => null }));

const { ApiPage } = await import("@/components/ApiPage");

function draw(demo: boolean) {
  const props = { locale: "en", table: ENGLISH_TABLE, children: createElement(ApiPage, { demo }) };
  return renderToStaticMarkup(createElement(WordsProvider, props));
}

describe("System → API", () => {
  it("explains demo_locked in demo mode", () => {
    const html = draw(true);
    expect(html).toContain('data-testid="api-demo-note"');
    expect(html).toContain("demo_locked");
  });

  it("says nothing about the demo otherwise", () => {
    const html = draw(false);
    expect(html).not.toContain("api-demo-note");
    expect(html).not.toContain("demo_locked");
  });
});

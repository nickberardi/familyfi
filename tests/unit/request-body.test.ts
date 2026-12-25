import { describe, expect, it, vi } from "vitest";
import { readJson } from "@/server/guard";
import { MAX_BODY_BYTES, readText } from "@/server/http";
import { readOptionalJson } from "@/server/lift-bodies";

const post = (body: BodyInit, headers?: HeadersInit) => new Request("http://familyfi.test/api/v1/x", { method: "POST", body, headers, duplex: "half" } as RequestInit);

/** A body with no Content-Length that never ends by itself. */
function endless() {
  const cancel = vi.fn();
  const chunk = new Uint8Array(64 * 1024);
  return { cancel, stream: new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(chunk), cancel }) };
}

describe("reading a request's body", () => {
  it("reads one up to the limit whole, a character split between chunks included", async () => {
    const text = JSON.stringify({ name: "é".repeat(1000) });
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 10));
        controller.enqueue(bytes.slice(10));
        controller.close();
      },
    });
    expect(await readText(post(stream))).toBe(text);
    expect(await readText(post("x".repeat(MAX_BODY_BYTES)))).toHaveLength(MAX_BODY_BYTES);
    expect(await readText(new Request("http://familyfi.test/"))).toBe("");
  });

  it("stops reading one that passes the limit", async () => {
    const { stream, cancel } = endless();
    expect(await readText(post(stream))).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("reads none of one that says it passes the limit", async () => {
    const { stream } = endless();
    const large = post(stream, { "content-length": String(MAX_BODY_BYTES + 1) });
    expect(await readText(large)).toBeNull();
    expect(large.bodyUsed).toBe(false);
  });

  it("answers a route's too-large body as an invalid request", async () => {
    for (const read of [readJson, readOptionalJson]) {
      const result = await read(post(JSON.stringify({ name: "x".repeat(MAX_BODY_BYTES) })));
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.response.status).toBe(400);
      expect(await result.response.json()).toMatchObject({ error: { code: "invalid_request", message: "Request body is too large." } });
    }
  });
});

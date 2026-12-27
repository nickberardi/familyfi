import { say } from "@/i18n/message";
import { demoLocked } from "@/server/demo";
import { withAdmin } from "@/server/guard";
import { browserOnly, IMPORT_MAX_BYTES, importHousehold } from "@/server/household-export";
import { jsonError, jsonText } from "@/server/http";

/** The upload, refused as soon as it passes the cap rather than after it is all in memory. */
async function readUpload(request: Request): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length") ?? 0) > IMPORT_MAX_BYTES) return null;
  if (!request.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > IMPORT_MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function POST(request: Request) {
  return withAdmin(request, async (session) => {
    browserOnly(session);
    const locked = demoLocked();
    if (locked) throw locked;
    const mode = new URL(request.url).searchParams.get("mode");
    if (mode !== "preview" && mode !== "apply") return jsonError(request, 400, "invalid_request", say("errors.importMode"));
    const upload = await readUpload(request);
    if (!upload) return jsonError(request, 413, "export_too_large", say("errors.importTooLarge"));
    return jsonText(request, await importHousehold(mode, upload, { accountId: session.accountId }));
  });
}

import { withAdmin } from "@/server/guard";
import { cancelTvCodeAfterNo, tvCodeCheck } from "@/server/pairing";

type Ctx = { params: Promise<{ code: string }> };

/**
 * The check number of the TV showing a code (Pair a TV's check step): the parent compares it with the
 * TV's before Yes makes the invite. Never cached: a code a parent cancelled must not answer again.
 */
export async function GET(request: Request, context: Ctx) {
  return withAdmin(request, async () => {
    const { code } = await context.params;
    return Response.json(await tvCodeCheck(code), { headers: { "cache-control": "no-store" } });
  });
}

/** A parent's No: the lookup service forgets the code, nothing is sealed, and the TV shows a new one. */
export async function DELETE(request: Request, context: Ctx) {
  return withAdmin(request, async () => {
    const { code } = await context.params;
    await cancelTvCodeAfterNo(code);
    return new Response(null, { status: 204 });
  });
}

import { withSession } from "@/server/guard";
import { CURATED_CATEGORY_CANDIDATES, CURATED_MAP_STATUS } from "@/server/unifi/curated-categories";
import { listDpi } from "@/server/unifi/dpi-catalog";

export async function GET(request: Request) {
  return withSession(request, async () => {
    const filter = new URL(request.url).searchParams.get("filter") ?? undefined;
    return Response.json({
      categories: await listDpi("categories", filter),
      curated: {
        status: CURATED_MAP_STATUS,
        // The API names each slot's category; the websites a slot adds stay server-side.
        candidates: CURATED_CATEGORY_CANDIDATES.map(({ slot, label, categoryId, catalogName }) => ({ slot, label, categoryId, catalogName })),
      },
    });
  });
}

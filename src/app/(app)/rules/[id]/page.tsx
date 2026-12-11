import { connection } from "next/server";

import { RuleEditorPage } from "@/components/rules/RuleEditor";
import { flagEnabled } from "@/server/env";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ group?: string | string[] }>;
}) {
  await connection();
  return <RuleEditorPage params={params} searchParams={searchParams} filterRules={flagEnabled("filter-rules")} />;
}

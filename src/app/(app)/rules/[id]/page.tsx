import { connection } from "next/server";

import { RuleEditorPage } from "@/components/rules/RuleEditor";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ group?: string | string[] }>;
}) {
  await connection();
  return <RuleEditorPage params={params} searchParams={searchParams} />;
}

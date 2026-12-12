import { connection } from "next/server";

import { RuleEditorPage } from "@/components/rules/RuleEditor";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ group?: string | string[]; kind?: string | string[]; target?: string | string[] }>;
}) {
  await connection();
  return <RuleEditorPage searchParams={searchParams} />;
}

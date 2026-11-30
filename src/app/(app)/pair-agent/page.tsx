import { PairAgentPage } from "@/components/agents/PairAgentPage";

/** `?connect=agent` opens Connect an agent on arrival (`pairConnectLink`). */
export default async function Page({ searchParams }: { searchParams: Promise<{ connect?: string | string[] }> }) {
  const { connect } = await searchParams;
  return <PairAgentPage connect={(Array.isArray(connect) ? connect[0] : connect) === "agent"} />;
}

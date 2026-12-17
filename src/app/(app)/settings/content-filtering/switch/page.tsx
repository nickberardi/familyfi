import { ContentFilteringSwitch } from "@/components/ContentFiltering";

export default async function ContentFilteringSwitchPage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  const { to } = await searchParams;
  return <ContentFilteringSwitch to={to === "unifi" ? "unifi" : "cybersecure"} />;
}

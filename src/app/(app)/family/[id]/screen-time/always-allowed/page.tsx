import { ScreenTimeAlwaysAllowedPage } from "@/components/ScreenTimePages";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ScreenTimeAlwaysAllowedPage params={params} />;
}

import { ScreenTimeProfilePage } from "@/components/ScreenTimePages";

export default function Page({ params }: { params: Promise<{ id: string; profileId: string }> }) {
  return <ScreenTimeProfilePage params={params} />;
}

import { ScreenTimeProfilePage } from "@/components/ScreenTimePages";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ScreenTimeProfilePage params={params} />;
}

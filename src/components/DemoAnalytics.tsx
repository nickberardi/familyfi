import { connection } from "next/server";
import { demoAnalyticsToken } from "@/server/env";

/**
 * Cloudflare Web Analytics on the hosted demo: cookieless page counts for demo.getfamilyfi.com,
 * which Cloudflare does not proxy. Renders nothing outside demo mode. Read per request, like
 * `DemoBanner`: the image is the same with or without the setting.
 */
export async function DemoAnalytics() {
  await connection();
  const token = demoAnalyticsToken();
  if (!token) return null;
  return <script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon={JSON.stringify({ token })} />;
}

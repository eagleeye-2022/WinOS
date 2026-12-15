import { Metadata } from "next";
import { InsightsView } from "@/features/setu/components/bni/insights-view";

export const metadata: Metadata = {
  title: "Insights | Setu | WinOS",
  description: "Chapter performance: 121 meetings, referrals, conversions and closed business.",
};

export default function SetuInsightsPage() {
  return <InsightsView />;
}

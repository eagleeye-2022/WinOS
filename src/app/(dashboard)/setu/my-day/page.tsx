import { Metadata } from "next";
import { MyDayView } from "@/features/setu/components/bni/my-day-view";

export const metadata: Metadata = {
  title: "My Day | Setu | WinOS",
  description: "Today's meetings, due to-dos and follow-ups, quiet deals, referrals to convert and members due a 121.",
};

export default function SetuMyDayPage() {
  return <MyDayView />;
}

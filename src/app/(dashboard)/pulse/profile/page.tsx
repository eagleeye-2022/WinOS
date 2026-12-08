import { Metadata } from "next";
import { ProfileView } from "@/features/attendance/components/my-profile-view";
import { attendanceFlags, currentPulseViewer } from "@/features/attendance/page-guards";
import { PULSE_PAGE_BG } from "@/components/pulse/pulse-ui";

export const metadata: Metadata = {
  title: "My Profile | WinOS",
  description: "View and manage your team member profile, contact details, and account settings.",
};

export default async function PulseProfilePage() {
  const viewer = await currentPulseViewer();
  return (
    <div className={`flex flex-col h-full w-full overflow-y-auto p-4 sm:p-6 select-none ${PULSE_PAGE_BG}`}>
      <ProfileView mode="self" attendance={await attendanceFlags(viewer)} currentUserId={viewer?.id} />
    </div>
  );
}

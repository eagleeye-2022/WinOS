// Who may open Pulse → Team Onboarding. For now: Pulse admins (the people who see Users / Profile
// Access). With the backend this becomes its own row in the Pulse permission matrix.

import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ROUTES } from "@/constants/routes";
import { canAccessPulseAdmin, loadPulseViewer } from "@/features/pulse-permissions/server";

/** Sends anyone else to Pulse Home; returns the viewer's name (the "by" on dummy actions). */
export async function requireOnboardingAccess(): Promise<{ viewerName: string }> {
  const session = await auth();
  if (!session?.user?.id) redirect(ROUTES.login);
  const viewer = await loadPulseViewer(session.user.id);
  if (!(await canAccessPulseAdmin(viewer))) redirect(ROUTES.pulseHome);
  return { viewerName: session.user.name || session.user.email || "HR" };
}
